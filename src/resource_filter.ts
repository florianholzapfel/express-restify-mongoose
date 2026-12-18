import mongoose from "mongoose";
import { hasAliases, resolveAliases, withDiscriminators } from "./aliases.js";
import { detective } from "./detective.js";
import {
  filterReferencesExcluded,
  IsExcluded,
  sortReferencesExcluded,
} from "./excludedPaths.js";
import { QueryOptions } from "./getQuerySchema.js";
import { Access, ExcludedMap, FilteredKeys, Options } from "./types";

type ContextFilter = Options["contextFilter"];
import isPlainObject from "lodash.isplainobject";
import { getSchemaAccess } from "./schemaAccess.js";
import { ANY_KEY, isPosition } from "./schemaTypes.js";
import { getTextIndexPaths } from "./textIndexes.js";
import { weedout } from "./weedout.js";

/**
 * What a check or a filter applies to. `filteredKeys` are the keys of the
 * route the request came in on, they stand in for the registered keys of the
 * model: a model served twice has a list per route.
 *
 * `model` is the model the documents are read from or written to. It is not
 * the served model when `modelFactory` picks another one for the request, or
 * when a model of the same name exists on several connections. The keys its
 * schema declares are excluded as well.
 */
export type Scope = {
  access: Access;
  modelName: string;
  filteredKeys?: FilteredKeys | undefined;
  model?: mongoose.Model<unknown> | undefined;
};

/**
 * A model by its name, with the model itself where it is known, see Scope.
 *
 * `within` is set for a populated path that is no reference: a populate below
 * `lines` with the path `product` populates `lines.product`, so the model of
 * the parent and the path in it are kept to look that up.
 */
export type ModelReference = {
  modelName?: string | undefined;
  model?: mongoose.Model<unknown> | undefined;
  within?: { model: mongoose.Model<unknown>; path: string } | undefined;
};

type PopulatedPath = {
  path: string;
  model?: string | undefined;
  populate?: unknown;
};

/**
 * Lists the paths of a populate, which mongoose takes as `"a b"`, as
 * `{ path: "a b", populate }` or as an array of those.
 */
function normalizePopulate(populate: unknown): PopulatedPath[] {
  if (typeof populate === "string") {
    return populate
      .split(/\s+/)
      .filter(Boolean)
      .map((path) => ({ path }));
  }

  if (Array.isArray(populate)) {
    return populate.flatMap(normalizePopulate);
  }

  if (typeof populate !== "object" || populate === null) {
    return [];
  }

  const item = populate as Record<string, unknown>;

  return normalizePopulate(item.path).map(({ path }) => ({
    path,
    model: typeof item.model === "string" ? item.model : undefined,
    populate: item.populate,
  }));
}

/**
 * Gets the values at a path, looking into the elements of arrays on the way:
 * `purchases.item` yields the item of every purchase. So does
 * `purchases.0.item`: the position is not looked at, it may as well be the key
 * of a map in the array.
 */
function getValues(item: unknown, path: string): unknown[] {
  const values = new Set<unknown>();

  const collect = (value: unknown, keys: string[]) => {
    if (value === undefined || value === null) {
      return;
    }

    if (keys.length === 0) {
      values.add(value);
      return;
    }

    if (typeof value !== "object") {
      return;
    }

    const [key, ...rest] = keys;

    if (Array.isArray(value)) {
      for (const element of value) {
        collect(element, keys);

        if (isPosition(key)) {
          collect(element, rest);
        }
      }

      return;
    }

    const entries =
      value instanceof Map
        ? Object.fromEntries(value)
        : (value as Record<string, unknown>);

    if (key === ANY_KEY) {
      Object.values(entries).forEach((entry) => collect(entry, rest));
    } else {
      collect(entries[key], rest);
    }
  };

  collect(item, path.split("."));

  return Array.from(values);
}

/**
 * Replaces the documents inside of a value with plain objects. A lean document
 * can hold some: mongoose does not apply `lean` to what is populated below a
 * subdocument. Keys can only be removed from a plain object, a document
 * converts itself once more when it is sent.
 */
function toPlain(value: unknown): unknown {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      value[i] = toPlain(value[i]);
    }

    return value;
  }

  if (value instanceof mongoose.Document) {
    return value.toObject();
  }

  if (isPlainObject(value)) {
    const item = value as Record<string, unknown>;

    for (const key of Object.keys(item)) {
      item[key] = toPlain(item[key]);
    }
  }

  return value;
}

/**
 * Tells whether reading a path reads an excluded key, see
 * Filter.isPathExcluded. Both are split into their keys.
 */
function matchesExcluded(
  excluded: string[],
  path: string[],
  parents: boolean
): boolean {
  if (path.length === 0) {
    // The key itself, or a parent of it
    return excluded.length === 0 || parents;
  }

  if (excluded.length === 0) {
    // A child of the key
    return true;
  }

  return (
    ((excluded[0] === ANY_KEY || excluded[0] === path[0]) &&
      matchesExcluded(excluded.slice(1), path.slice(1), parents)) ||
    (isPosition(path[0]) && matchesExcluded(excluded, path.slice(1), parents))
  );
}

export class Filter {
  excludedMap: ExcludedMap = new Map();

  // The keys of every route a model is served on, by the key of the route
  private registrations = new Map<
    string,
    Map<
      string,
      { filteredKeys: FilteredKeys; contextFilter?: ContextFilter | undefined }
    >
  >();

  // The keys a model that is not served declares in its schema
  private schemaKeys = new WeakMap<object, FilteredKeys>();

  /**
   * Registers the excluded keys of a served model. A model can be served on
   * several routes with different keys: `key` names the route, registering it
   * again replaces its keys. Where the route is not known, for a populated
   * document, the keys of all routes of the model are excluded and the
   * `contextFilter` of each of them applies.
   */
  add(
    model: mongoose.Model<unknown>,
    options: {
      filteredKeys: FilteredKeys;
      key?: string;
      contextFilter?: ContextFilter | undefined;
    }
  ) {
    const routes = this.registrations.get(model.modelName) ?? new Map();

    routes.set(options.key ?? model.modelName, {
      filteredKeys: options.filteredKeys,
      contextFilter: options.contextFilter,
    });

    this.registrations.set(model.modelName, routes);

    const all = Array.from(routes.values()).map(
      ({ filteredKeys }) => filteredKeys
    );

    this.excludedMap.set(model.modelName, {
      filteredKeys: {
        private: Array.from(new Set(all.flatMap((keys) => keys.private))),
        protected: Array.from(new Set(all.flatMap((keys) => keys.protected))),
      },
      model,
    });
  }

  /**
   * Gets the `contextFilter` of every route a model is served on.
   */
  getContextFilters(modelName: string): ContextFilter[] {
    return Array.from(this.registrations.get(modelName)?.values() ?? [])
      .map(({ contextFilter }) => contextFilter)
      .filter(
        (contextFilter): contextFilter is ContextFilter =>
          typeof contextFilter === "function"
      );
  }

  /**
   * Gets the models the documents at a populated path can be of, see
   * detective. `modelName` names the model instead of the schema, if given.
   * An element without a model stands for documents of a model that is not
   * known.
   *
   * Mongoose looks the name up on the connection of the parent, where it can
   * be another model than the served one of that name.
   */
  getPopulated(
    parent: ModelReference,
    path: unknown,
    modelName?: string | undefined
  ): ModelReference[] {
    const parentModel =
      parent.within?.model ??
      parent.model ??
      (parent.modelName ? this.getModel(parent.modelName) : undefined);

    const fullPath = parent.within ? `${parent.within.path}.${path}` : path;

    let modelNames = modelName ? [modelName] : [];
    let isDynamic = false;

    if (!modelName && parentModel && typeof fullPath === "string") {
      ({ modelNames, isDynamic } = detective(parentModel, fullPath));

      if (modelNames.length === 0 && !isDynamic) {
        return [{ within: { model: parentModel, path: fullPath } }];
      }
    }

    const references = modelNames.map((name): ModelReference => {
      const model =
        (parentModel?.db?.models?.[name] as
          | mongoose.Model<unknown>
          | undefined) ?? this.getModel(name);

      return model ? { modelName: name, model } : {};
    });

    return isDynamic || references.length === 0
      ? [...references, {}]
      : references;
  }

  /**
   * Finds a model by its name: a served model, or a model of the connection
   * of a served model. A populated path can refer to a model that is not
   * served.
   */
  getModel(modelName: string): mongoose.Model<unknown> | undefined {
    const served = this.excludedMap.get(modelName)?.model;

    if (served) {
      return served;
    }

    for (const { model } of Array.from(this.excludedMap.values())) {
      const found = model.db?.models?.[modelName];

      if (found) {
        return found as mongoose.Model<unknown>;
      }
    }

    return undefined;
  }

  /**
   * Gets the schemas the documents of a model can be of: its own, which for
   * a discriminator has the paths of its base model, and those of its
   * discriminators. With the model of the request, see Scope, those of both
   * that model and the served one: the excluded keys are those of both.
   */
  private getSchemas(options: ModelReference): mongoose.Schema[] {
    const models = [
      options.modelName ? this.getModel(options.modelName) : undefined,
      options.model,
    ];

    return Array.from(
      new Set(
        models.flatMap((model) =>
          model
            ? [model, ...Object.values(model.discriminators ?? {})].flatMap(
                ({ schema }) => withDiscriminators(schema)
              )
            : []
        )
      )
    );
  }

  /**
   * Gets the keys of a model on its own: those it was served with or, for a
   * model that is not served, those its schema declares with `access`.
   */
  private getOwnKeys(modelName: string): FilteredKeys | undefined {
    const served = this.excludedMap.get(modelName);

    if (served) {
      return served.filteredKeys;
    }

    const model = this.getModel(modelName);

    return model && this.getSchemaKeys(model);
  }

  /**
   * Gets the keys the schema of a model declares with `access`.
   */
  private getSchemaKeys(model: mongoose.Model<unknown>): FilteredKeys {
    let keys = this.schemaKeys.get(model);

    if (!keys) {
      keys = getSchemaAccess(model.schema);
      this.schemaKeys.set(model, keys);
    }

    return keys;
  }

  /**
   * Gets the private and protected keys of a model, with those of the models
   * its documents can be of: a base model returns the documents of its
   * discriminators, and a discriminator has the keys of its base model. This
   * does not depend on the order the models were served in, or on whether the
   * related models are served at all.
   */
  private getFilteredKeys(options: Omit<Scope, "access">): FilteredKeys {
    const lists = [options.filteredKeys ?? this.getOwnKeys(options.modelName)];
    const model = this.getModel(options.modelName);

    if (model?.discriminators) {
      for (const modelName of Object.keys(model.discriminators)) {
        lists.push(
          this.getOwnKeys(modelName) ??
            getSchemaAccess(model.discriminators[modelName].schema)
        );
      }
    }

    if (model?.baseModelName) {
      lists.push(this.getOwnKeys(model.baseModelName));
    }

    if (options.model && options.model !== model) {
      lists.push(this.getSchemaKeys(options.model));

      for (const discriminator of Object.values(
        options.model.discriminators ?? {}
      )) {
        lists.push(this.getSchemaKeys(discriminator));
      }

      // The schema of a discriminator has the paths of its base model, the
      // keys in the options of the base model are only known by its name
      if (options.model.baseModelName) {
        lists.push(this.getOwnKeys(options.model.baseModelName));
      }
    }

    return {
      private: lists.flatMap((keys) => keys?.private ?? []),
      protected: lists.flatMap((keys) => keys?.protected ?? []),
    };
  }

  /**
   * Gets excluded keys for a given model and access.
   */
  getExcluded(options: Scope) {
    if (options.access === "private") {
      return [];
    }

    const filteredKeys = this.getFilteredKeys(options);

    return options.access === "protected"
      ? filteredKeys.private
      : filteredKeys.private.concat(filteredKeys.protected);
  }

  /**
   * Tells whether reading a path would disclose an excluded key.
   *
   * A path is excluded when it is an excluded key, a parent of one (the value
   * would embed the excluded key) or a child of one (the value is part of the
   * excluded key). Array positions are ignored, `purchases.0.number` is the
   * same key as `purchases.number`, and so are the positional operators of an
   * update (`purchases.$.number`, `purchases.$[].number`). An excluded key in
   * the values of a map, `prices.$*.cost`, is excluded under every key of it.
   *
   * A path is also judged by what it stands for once mongoose has applied
   * the aliases of the schema, see resolveAliases: with
   * `ssn: { alias: "social" }`, `social` is excluded when `ssn` is.
   *
   * With `parents: false` a parent of an excluded key is not excluded, for
   * callers that check what is read below the path on their own.
   */
  isPathExcluded(path: string, options: Scope & { parents?: boolean }) {
    const excluded = this.getExcluded(options);

    if (excluded.length === 0) {
      return false;
    }

    const paths = [path, ...resolveAliases(this.getSchemas(options), path)].map(
      (value) => value.split(".")
    );

    return excluded.some((key) => {
      const keys = key.split(".").filter((part) => !isPosition(part));

      return paths.some((value) =>
        matchesExcluded(keys, value, options.parents !== false)
      );
    });
  }

  /**
   * Gets the scopes a document can be in: that of its model or, when the
   * model is not known (`refPath`, a `ref` function, anything populated below
   * such a path, a name no model is registered under), those of every served
   * model and of every other model on their connections and on the one of
   * `root`, the model of the request. The document may be of any of them, and
   * excluding too much is the safe side. See GHSA-x728-x9xq-c96g and
   * GHSA-f6jq-cpcv-c372.
   */
  private getScopes(
    options: ModelReference & {
      access: Access;
      filteredKeys?: FilteredKeys | undefined;
      root?: mongoose.Model<unknown> | undefined;
    }
  ): Scope[] {
    const { access, modelName, filteredKeys, model, root } = options;

    if (modelName && (model || this.getModel(modelName))) {
      return [{ access, modelName, filteredKeys, model }];
    }

    const served = Array.from(this.excludedMap.entries());
    const models = new Set<mongoose.Model<unknown>>();

    const connections = new Set(
      [...served.map(([, { model }]) => model), root].map((model) => model?.db)
    );

    connections.forEach((connection) => {
      for (const model of Object.values(connection?.models ?? {})) {
        models.add(model as mongoose.Model<unknown>);
      }
    });

    return [
      ...served.map(([modelName]) => ({ access, modelName })),
      ...Array.from(models)
        .filter(
          (model) => this.excludedMap.get(model.modelName)?.model !== model
        )
        .map((model) => ({ access, modelName: model.modelName, model })),
    ];
  }

  /**
   * Gets the check for the excluded keys of a model, or of every model it can
   * be when it is not known, see getScopes. Returns undefined when nothing is
   * excluded.
   */
  private getExcludedCheck(
    options: Parameters<Filter["getScopes"]>[0]
  ): IsExcluded | undefined {
    const candidates = this.getScopes(options).filter(
      (scope) => this.getExcluded(scope).length > 0
    );

    if (candidates.length === 0) {
      return undefined;
    }

    return (path, { parents = true } = {}) =>
      candidates.some((scope) =>
        this.isPathExcluded(path, { ...scope, parents })
      );
  }

  /**
   * Tells whether a `$text` condition would search an excluded key of a
   * model, or of any model it can be when it is not known, see getScopes.
   *
   * The documents that match tell which words the key holds. `$text` does
   * not name the keys it searches, they are those of the text index of the
   * collection. Without one in a schema the condition is refused as well: it
   * only works with an index that was created in the database, and which keys
   * that one covers is not known.
   */
  private isTextExcluded(options: Parameters<Filter["getScopes"]>[0]): boolean {
    return this.getScopes(options).some((scope) => {
      if (this.getExcluded(scope).length === 0) {
        return false;
      }

      const model = scope.model ?? this.getModel(scope.modelName);
      const paths = model && getTextIndexPaths(model);

      return (
        !paths ||
        paths.some((path) => path === "$**" || this.isPathExcluded(path, scope))
      );
    });
  }

  /**
   * Gets the check for the keys of a document that are an excluded key under
   * the name of an alias, or undefined when there can be none: nothing is
   * excluded, or no schema the document can be of declares an alias.
   */
  private getAliasedCheck(
    options: Parameters<Filter["getScopes"]>[0]
  ): IsExcluded | undefined {
    const aliased = this.getScopes(options).some((scope) =>
      this.getSchemas(scope).some((schema) => hasAliases(schema))
    );

    return aliased ? this.getExcludedCheck(options) : undefined;
  }

  /**
   * Tells whether `populate` filters or sorts the populated documents by a
   * key that is excluded in their model.
   */
  private isPopulateExcluded(
    populate: unknown,
    options: ModelReference & {
      access: Access;
      root?: mongoose.Model<unknown> | undefined;
    }
  ): boolean {
    if (Array.isArray(populate)) {
      return populate.some((item) => this.isPopulateExcluded(item, options));
    }

    if (typeof populate !== "object" || populate === null) {
      return false;
    }

    const item = populate as Record<string, unknown>;

    const references = this.getPopulated(
      options,
      item.path,
      typeof item.model === "string" ? item.model : undefined
    );

    return references.some((reference) => {
      const scope = {
        ...reference,
        access: options.access,
        root: options.root,
      };

      const isExcluded = this.getExcludedCheck(scope);

      if (isExcluded) {
        if (
          filterReferencesExcluded(item.match, isExcluded, () =>
            this.isTextExcluded(scope)
          )
        ) {
          return true;
        }

        if (
          typeof item.options === "object" &&
          item.options !== null &&
          sortReferencesExcluded(
            (item.options as Record<string, unknown>).sort,
            isExcluded
          )
        ) {
          return true;
        }
      }

      return this.isPopulateExcluded(item.populate, scope);
    });
  }

  /**
   * Tells whether the query options filter or sort by an excluded key, which
   * would disclose it: the client learns which documents match, or how they
   * are ordered.
   */
  isQueryExcluded(queryOptions: QueryOptions | undefined, options: Scope) {
    if (!queryOptions) {
      return false;
    }

    const isExcluded = this.getExcludedCheck(options);

    if (
      isExcluded &&
      (filterReferencesExcluded(queryOptions.query, isExcluded, () =>
        this.isTextExcluded(options)
      ) ||
        sortReferencesExcluded(queryOptions.sort, isExcluded))
    ) {
      return true;
    }

    return this.isPopulateExcluded(queryOptions.populate, {
      access: options.access,
      modelName: options.modelName,
      model: options.model,
      root: options.model,
    });
  }

  /**
   * Removes excluded keys from a document. With `isAliased`, see
   * getAliasedCheck, also under the names of their aliases.
   */
  private filterItem<
    T extends undefined | Record<string, unknown> | Record<string, unknown>[]
  >(item: T, excluded: string[], isAliased?: IsExcluded): T {
    if (!item) {
      return item;
    }

    if (Array.isArray(item)) {
      return item.map((i) => this.filterItem(i, excluded, isAliased)) as T;
    }

    if (excluded) {
      if (typeof item.toObject === "function") {
        item = item.toObject();
      }

      for (let i = 0; i < excluded.length; i++) {
        weedout(item as Record<string, unknown>, excluded[i]);
      }
    }

    if (isAliased) {
      this.filterAliasedKeys(item, isAliased);
    }

    return item;
  }

  /**
   * Removes the keys of a document that hold an excluded key under the name
   * of an alias. An alias is a virtual: a document that is converted with
   * `virtuals: true`, as `toObject` and `toJSON` do when the schema says so,
   * has the value of `ssn` once more as `social`, and every subdocument has
   * those of its own schema.
   */
  private filterAliasedKeys(
    value: unknown,
    isAliased: IsExcluded,
    prefix = ""
  ): void {
    if (Array.isArray(value)) {
      for (const item of value) {
        this.filterAliasedKeys(item, isAliased, prefix);
      }

      return;
    }

    if (!isPlainObject(value)) {
      return;
    }

    const item = value as Record<string, unknown>;

    for (const key of Object.keys(item)) {
      const path = `${prefix}${key}`;

      if (isAliased(path, { parents: false })) {
        delete item[key];
      } else {
        this.filterAliasedKeys(item[key], isAliased, `${path}.`);
      }
    }
  }

  /**
   * Removes excluded keys from the populated subdocuments of documents, at
   * every level of a nested populate. A model that is not served has the keys
   * its schema declares with `access`, for one that is not known see
   * getScopes.
   */
  private filterPopulatedItem(
    item: unknown,
    options: ModelReference & {
      access: Access;
      populate: unknown;
      root?: mongoose.Model<unknown> | undefined;
    }
  ): void {
    const items = [item]
      .flat(Infinity)
      .filter((i) => typeof i === "object" && i !== null);

    if (items.length === 0) {
      return;
    }

    for (const populate of normalizePopulate(options.populate)) {
      const values = items.flatMap((i) => getValues(i, populate.path));

      for (const reference of this.getPopulated(
        options,
        populate.path,
        populate.model
      )) {
        const scope = {
          ...reference,
          access: options.access,
          root: options.root,
        };

        const excluded = Array.from(
          new Set(
            this.getScopes(scope).flatMap((scope) => this.getExcluded(scope))
          )
        );

        const isAliased = this.getAliasedCheck(scope);

        for (const value of values) {
          this.filterItem(
            value as Record<string, unknown> | Record<string, unknown>[],
            excluded,
            isAliased
          );
        }

        this.filterPopulatedItem(values, {
          ...scope,
          populate: populate.populate,
        });
      }
    }
  }

  /**
   * Removes the keys of a request body that write an excluded key, whatever
   * way the body spells the path: mongoose and MongoDB take `{ a: { b: 1 } }`,
   * `{ "a.b": 1 }` and `{ a: { "b.c": 1 } }` alike, and reach into arrays
   * with `items.0.cost` or `items.$[].cost`. Every key is judged by its full
   * path from the root of the body, see GHSA-5hhw-6f66-2w72, and by the path
   * it is an alias of, see isPathExcluded.
   *
   * With `isUpdate`, for a body that is written over a stored document, a key
   * that replaces the parent of an excluded key is removed as well: `null`, a
   * value or an array in the place of `billing` removes `billing.card` from
   * the document, as an `$unset` of it would. An object is not removed, its
   * keys are looked at one by one; the caller sees to it that they are
   * written one by one, too.
   */
  private filterWrittenKeys(
    value: unknown,
    options: Scope,
    prefix = "",
    isUpdate = false
  ): void {
    if (Array.isArray(value)) {
      for (const item of value) {
        this.filterWrittenKeys(item, options, prefix, isUpdate);
      }

      return;
    }

    if (!isPlainObject(value)) {
      return;
    }

    const body = value as Record<string, unknown>;

    for (const key of Object.keys(body)) {
      const path = `${prefix}${key}`;

      if (
        this.isPathExcluded(path, { ...options, parents: false }) ||
        (isUpdate &&
          !isPlainObject(body[key]) &&
          this.isPathExcluded(path, options))
      ) {
        delete body[key];
      } else {
        this.filterWrittenKeys(body[key], options, `${path}.`, isUpdate);
      }
    }
  }

  /**
   * Removes the keys that write an excluded key from a value that is written
   * at `path`, the elements an update adds to an array for example.
   */
  filterWrittenValue(value: unknown, options: Scope, path: string): void {
    const scope: Scope = {
      access: options.access,
      modelName: options.modelName,
      filteredKeys: options.filteredKeys,
      model: options.model,
    };

    if (this.getExcluded(scope).length > 0) {
      this.filterWrittenKeys(value, scope, `${path}.`);
    }
  }

  /**
   * Removes excluded keys from the body of a create or update request. With
   * `isUpdate` also the keys that replace a parent of one, see
   * filterWrittenKeys.
   */
  filterBody(
    body: Record<string, unknown> | Record<string, unknown>[],
    options: Scope & {
      populate?: Exclude<QueryOptions["populate"], string>;
      isUpdate?: boolean;
    }
  ) {
    const filtered = this.filterObject(body, options);

    const scope: Scope = {
      access: options.access,
      modelName: options.modelName,
      filteredKeys: options.filteredKeys,
      model: options.model,
    };

    if (this.getExcluded(scope).length > 0) {
      this.filterWrittenKeys(filtered, scope, "", options.isUpdate === true);
    }

    return filtered;
  }

  /**
   * Removes excluded keys from a document.
   */
  filterObject(
    resource: Record<string, unknown> | Record<string, unknown>[],
    options: Scope & {
      populate?: Exclude<QueryOptions["populate"], string>;
    }
  ) {
    const excluded = this.getExcluded({
      access: options.access,
      modelName: options.modelName,
      filteredKeys: options.filteredKeys,
      model: options.model,
    });

    const filtered = this.filterItem(
      resource,
      excluded,
      excluded.length > 0
        ? this.getAliasedCheck({
            access: options.access,
            modelName: options.modelName,
            filteredKeys: options.filteredKeys,
            model: options.model,
          })
        : undefined
    );

    if (!options.populate) {
      return filtered;
    }

    this.filterPopulatedItem(toPlain(filtered), {
      access: options.access,
      modelName: options.modelName,
      model: options.model,
      root: options.model,
      populate: options.populate,
    });

    return filtered;
  }
}
