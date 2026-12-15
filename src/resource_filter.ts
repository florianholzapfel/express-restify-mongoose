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
import { weedout } from "./weedout.js";

/**
 * What a check or a filter applies to. `filteredKeys` are the keys of the
 * route the request came in on, they stand in for the registered keys of the
 * model: a model served twice has a list per route.
 */
type Scope = {
  access: Access;
  modelName: string;
  filteredKeys?: FilteredKeys | undefined;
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
 * `purchases.item` yields the item of every purchase.
 */
function getValues(item: unknown, path: string): unknown[] {
  let values = [item];

  for (const key of path.split(".")) {
    values = values
      .flat(Infinity)
      .filter(
        (value): value is Record<string, unknown> =>
          typeof value === "object" && value !== null
      )
      .map((value) => value[key])
      .filter((value) => value !== undefined && value !== null);
  }

  return values;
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
   * Gets the model a path of a model populates, see detective. Returns
   * undefined when either model is not known.
   */
  getPopulatedModel(
    modelName: string | undefined,
    path: string
  ): mongoose.Model<unknown> | undefined {
    const model = modelName && this.getModel(modelName);

    if (!model) {
      return undefined;
    }

    try {
      const populated = detective(model, path);

      return populated ? this.getModel(populated) : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Finds a model by its name: a served model, or a model of the connection
   * of a served model. A populated path can refer to a model that is not
   * served.
   */
  private getModel(modelName: string): mongoose.Model<unknown> | undefined {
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
   * discriminators.
   */
  private getSchemas(modelName: string): mongoose.Schema[] {
    const model = this.getModel(modelName);

    if (!model) {
      return [];
    }

    return Array.from(
      new Set([
        ...withDiscriminators(model.schema),
        ...Object.values(model.discriminators ?? {}).flatMap((discriminator) =>
          withDiscriminators(discriminator.schema)
        ),
      ])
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

    if (!model) {
      return undefined;
    }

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
   * update (`purchases.$.number`, `purchases.$[].number`).
   *
   * A path is also judged by what it stands for once mongoose has applied
   * the aliases of the schema, see resolveAliases: with
   * `ssn: { alias: "social" }`, `social` is excluded when `ssn` is.
   *
   * With `parents: false` a parent of an excluded key is not excluded, for
   * callers that check what is read below the path on their own.
   */
  isPathExcluded(
    path: string,
    options: Scope & { parents?: boolean }
  ) {
    const normalize = (value: string) =>
      value
        .split(".")
        .filter((key) => !/^(\d+|\$(\[.*\])?)$/.test(key))
        .join(".");

    const excluded = this.getExcluded(options);

    if (excluded.length === 0) {
      return false;
    }

    const normalizedPaths = Array.from(
      new Set([
        normalize(path),
        ...resolveAliases(this.getSchemas(options.modelName), path),
      ])
    );

    return excluded.some((key) => {
      const normalizedExcluded = normalize(key);

      return normalizedPaths.some(
        (normalizedPath) =>
          normalizedPath === normalizedExcluded ||
          normalizedPath.startsWith(`${normalizedExcluded}.`) ||
          (options.parents !== false &&
            normalizedExcluded.startsWith(`${normalizedPath}.`))
      );
    });
  }

  /**
   * Gets the check for the excluded keys of a model, or of every served model
   * when the model is not known (a populated path that does not resolve to a
   * model). Returns undefined when nothing is excluded.
   */
  private getExcludedCheck(options: {
    access: Access;
    modelName?: string | undefined;
    filteredKeys?: FilteredKeys | undefined;
  }): IsExcluded | undefined {
    const candidates: Scope[] = (
      options.modelName && this.getModel(options.modelName)
        ? [
            {
              access: options.access,
              modelName: options.modelName,
              filteredKeys: options.filteredKeys,
            },
          ]
        : Array.from(this.excludedMap.keys()).map((modelName) => ({
            access: options.access,
            modelName,
          }))
    ).filter((scope) => this.getExcluded(scope).length > 0);

    if (candidates.length === 0) {
      return undefined;
    }

    return (path, { parents = true } = {}) =>
      candidates.some((scope) =>
        this.isPathExcluded(path, { ...scope, parents })
      );
  }

  /**
   * Gets the check for the keys of a document that are an excluded key under
   * the name of an alias, or undefined when there can be none: nothing is
   * excluded, or no schema the document can be of declares an alias.
   */
  private getAliasedCheck(options: {
    access: Access;
    modelName?: string | undefined;
    filteredKeys?: FilteredKeys | undefined;
  }): IsExcluded | undefined {
    const modelNames =
      options.modelName && this.getModel(options.modelName)
        ? [options.modelName]
        : Array.from(this.excludedMap.keys());

    const aliased = modelNames.some((modelName) =>
      this.getSchemas(modelName).some((schema) => hasAliases(schema))
    );

    return aliased ? this.getExcludedCheck(options) : undefined;
  }

  /**
   * Tells whether `populate` filters or sorts the populated documents by a
   * key that is excluded in their model.
   */
  private isPopulateExcluded(
    populate: unknown,
    options: { access: Access; modelName?: string | undefined }
  ): boolean {
    if (Array.isArray(populate)) {
      return populate.some((item) => this.isPopulateExcluded(item, options));
    }

    if (typeof populate !== "object" || populate === null) {
      return false;
    }

    const item = populate as Record<string, unknown>;
    const model = options.modelName && this.getModel(options.modelName);

    let modelName: string | undefined;

    if (typeof item.model === "string") {
      modelName = item.model;
    } else if (model && typeof item.path === "string") {
      try {
        modelName = detective(model, item.path);
      } catch {
        modelName = undefined;
      }
    }

    const isExcluded = this.getExcludedCheck({
      access: options.access,
      modelName,
    });

    if (isExcluded) {
      if (filterReferencesExcluded(item.match, isExcluded)) {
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

    return this.isPopulateExcluded(item.populate, {
      access: options.access,
      modelName,
    });
  }

  /**
   * Tells whether the query options filter or sort by an excluded key, which
   * would disclose it: the client learns which documents match, or how they
   * are ordered.
   */
  isQueryExcluded(
    queryOptions: QueryOptions | undefined,
    options: Scope
  ) {
    if (!queryOptions) {
      return false;
    }

    const isExcluded = this.getExcludedCheck(options);

    if (
      isExcluded &&
      (filterReferencesExcluded(queryOptions.query, isExcluded) ||
        sortReferencesExcluded(queryOptions.sort, isExcluded))
    ) {
      return true;
    }

    return this.isPopulateExcluded(queryOptions.populate, {
      access: options.access,
      modelName: options.modelName,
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
   * Gets the excluded keys of a populated document. A model that is not
   * served has the keys its schema declares with `access`. When the model is
   * not known (`refPath`, a `ref` function, anything populated below such a
   * path, a name no model is registered under), the keys excluded in any
   * served model are removed: the document may be of any of them, and
   * removing too much is the safe side. See GHSA-x728-x9xq-c96g.
   */
  private getPopulatedExcluded(options: {
    access: Access;
    modelName: string | undefined;
  }): string[] {
    if (options.modelName && this.getModel(options.modelName)) {
      return this.getExcluded({
        access: options.access,
        modelName: options.modelName,
      });
    }

    return Array.from(
      new Set(
        Array.from(this.excludedMap.keys()).flatMap((modelName) =>
          this.getExcluded({ access: options.access, modelName })
        )
      )
    );
  }

  /**
   * Removes excluded keys from the populated subdocuments of a document, at
   * every level of a nested populate.
   */
  private filterPopulatedItem(
    item: unknown,
    options: {
      access: Access;
      modelName: string | undefined;
      populate: unknown;
    }
  ): void {
    if (Array.isArray(item)) {
      for (const i of item) {
        this.filterPopulatedItem(i, options);
      }

      return;
    }

    if (typeof item !== "object" || item === null) {
      return;
    }

    const model = options.modelName && this.getModel(options.modelName);

    for (const populate of normalizePopulate(options.populate)) {
      let modelName = populate.model;

      if (!modelName && model) {
        try {
          modelName = detective(model, populate.path);
        } catch {
          modelName = undefined;
        }
      }

      const excluded = this.getPopulatedExcluded({
        access: options.access,
        modelName,
      });

      const isAliased = this.getAliasedCheck({
        access: options.access,
        modelName,
      });

      for (const value of getValues(item, populate.path)) {
        this.filterItem(
          value as Record<string, unknown> | Record<string, unknown>[],
          excluded,
          isAliased
        );

        this.filterPopulatedItem(value, {
          access: options.access,
          modelName,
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
   */
  private filterWrittenKeys(
    value: unknown,
    options: Scope,
    prefix = ""
  ): void {
    if (Array.isArray(value)) {
      for (const item of value) {
        this.filterWrittenKeys(item, options, prefix);
      }

      return;
    }

    if (!isPlainObject(value)) {
      return;
    }

    const body = value as Record<string, unknown>;

    for (const key of Object.keys(body)) {
      const path = `${prefix}${key}`;

      if (this.isPathExcluded(path, { ...options, parents: false })) {
        delete body[key];
      } else {
        this.filterWrittenKeys(body[key], options, `${path}.`);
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
    };

    if (this.getExcluded(scope).length > 0) {
      this.filterWrittenKeys(value, scope, `${path}.`);
    }
  }

  /**
   * Removes excluded keys from the body of a create or update request.
   */
  filterBody(
    body: Record<string, unknown> | Record<string, unknown>[],
    options: Scope & {
      populate?: Exclude<QueryOptions["populate"], string>;
    }
  ) {
    const filtered = this.filterObject(body, options);

    const scope: Scope = {
      access: options.access,
      modelName: options.modelName,
      filteredKeys: options.filteredKeys,
    };

    if (this.getExcluded(scope).length > 0) {
      this.filterWrittenKeys(filtered, scope);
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
    });

    const filtered = this.filterItem(
      resource,
      excluded,
      excluded.length > 0
        ? this.getAliasedCheck({
            access: options.access,
            modelName: options.modelName,
            filteredKeys: options.filteredKeys,
          })
        : undefined
    );

    this.filterPopulatedItem(filtered, {
      access: options.access,
      modelName: options.modelName,
      populate: options?.populate,
    });

    return filtered;
  }
}
