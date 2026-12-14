import mongoose from "mongoose";
import { detective } from "./detective.js";
import {
  filterReferencesExcluded,
  IsExcluded,
  sortReferencesExcluded,
} from "./excludedPaths.js";
import { QueryOptions } from "./getQuerySchema.js";
import { Access, ExcludedMap, FilteredKeys } from "./types";
import isPlainObject from "lodash.isplainobject";
import { weedout } from "./weedout.js";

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

  add(
    model: mongoose.Model<unknown>,
    options: {
      filteredKeys: FilteredKeys;
    }
  ) {
    if (model.discriminators) {
      for (const modelName in model.discriminators) {
        const excluded = this.excludedMap.get(modelName);

        if (excluded) {
          options.filteredKeys.private = options.filteredKeys.private.concat(
            excluded.filteredKeys.private
          );

          options.filteredKeys.protected =
            options.filteredKeys.protected.concat(
              excluded.filteredKeys.protected
            );
        }
      }
    }

    this.excludedMap.set(model.modelName, {
      filteredKeys: options.filteredKeys,
      model,
    });
  }

  /**
   * Gets excluded keys for a given model and access.
   */
  getExcluded(options: { access: Access; modelName: string }) {
    if (options.access === "private") {
      return [];
    }

    const filteredKeys = this.excludedMap.get(options.modelName)?.filteredKeys;

    if (!filteredKeys) {
      return [];
    }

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
   * With `parents: false` a parent of an excluded key is not excluded, for
   * callers that check what is read below the path on their own.
   */
  isPathExcluded(
    path: string,
    options: { access: Access; modelName: string; parents?: boolean }
  ) {
    const normalize = (value: string) =>
      value
        .split(".")
        .filter((key) => !/^(\d+|\$(\[.*\])?)$/.test(key))
        .join(".");

    const normalizedPath = normalize(path);

    return this.getExcluded(options).some((excluded) => {
      const normalizedExcluded = normalize(excluded);

      return (
        normalizedPath === normalizedExcluded ||
        normalizedPath.startsWith(`${normalizedExcluded}.`) ||
        (options.parents !== false &&
          normalizedExcluded.startsWith(`${normalizedPath}.`))
      );
    });
  }

  /**
   * Gets the check for the excluded keys of a model, or of every known model
   * when the model is not known (a populated path that does not resolve to a
   * served model). Returns undefined when nothing is excluded.
   */
  private getExcludedCheck(options: {
    access: Access;
    modelName?: string | undefined;
  }): IsExcluded | undefined {
    const modelNames =
      options.modelName && this.excludedMap.has(options.modelName)
        ? [options.modelName]
        : Array.from(this.excludedMap.keys());

    const candidates = modelNames.filter(
      (modelName) =>
        this.getExcluded({ access: options.access, modelName }).length > 0
    );

    if (candidates.length === 0) {
      return undefined;
    }

    return (path, { parents = true } = {}) =>
      candidates.some((modelName) =>
        this.isPathExcluded(path, {
          access: options.access,
          modelName,
          parents,
        })
      );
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
    const model =
      options.modelName && this.excludedMap.get(options.modelName)?.model;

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
    options: { access: Access; modelName: string }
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

    return this.isPopulateExcluded(queryOptions.populate, options);
  }

  /**
   * Removes excluded keys from a document.
   */
  private filterItem<
    T extends undefined | Record<string, unknown> | Record<string, unknown>[]
  >(item: T, excluded: string[]): T {
    if (!item) {
      return item;
    }

    if (Array.isArray(item)) {
      return item.map((i) => this.filterItem(i, excluded)) as T;
    }

    if (excluded) {
      if (typeof item.toObject === "function") {
        item = item.toObject();
      }

      for (let i = 0; i < excluded.length; i++) {
        weedout(item as Record<string, unknown>, excluded[i]);
      }
    }

    return item;
  }

  /**
   * Gets the excluded keys of a populated document. When its model is not
   * known (`refPath`, a `ref` function, anything populated below such a
   * path), the keys excluded in any served model are removed: the document
   * may be of any of them, and removing too much is the safe side. See
   * GHSA-x728-x9xq-c96g.
   */
  private getPopulatedExcluded(options: {
    access: Access;
    modelName: string | undefined;
  }): string[] {
    if (options.modelName) {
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

    const model =
      options.modelName && this.excludedMap.get(options.modelName)?.model;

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

      for (const value of getValues(item, populate.path)) {
        this.filterItem(
          value as Record<string, unknown> | Record<string, unknown>[],
          excluded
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
   * path from the root of the body. See GHSA-5hhw-6f66-2w72.
   */
  private filterWrittenKeys(
    value: unknown,
    options: { access: Access; modelName: string },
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
   * Removes excluded keys from the body of a create or update request.
   */
  filterBody(
    body: Record<string, unknown> | Record<string, unknown>[],
    options: {
      access: Access;
      modelName: string;
      populate?: Exclude<QueryOptions["populate"], string>;
    }
  ) {
    const filtered = this.filterObject(body, options);

    if (
      this.getExcluded({ access: options.access, modelName: options.modelName })
        .length > 0
    ) {
      this.filterWrittenKeys(filtered, {
        access: options.access,
        modelName: options.modelName,
      });
    }

    return filtered;
  }

  /**
   * Removes excluded keys from a document.
   */
  filterObject(
    resource: Record<string, unknown> | Record<string, unknown>[],
    options: {
      access: Access;
      modelName: string;
      populate?: Exclude<QueryOptions["populate"], string>;
    }
  ) {
    const excluded = this.getExcluded({
      access: options.access,
      modelName: options.modelName,
    });

    const filtered = this.filterItem(resource, excluded);

    this.filterPopulatedItem(filtered, {
      access: options.access,
      modelName: options.modelName,
      populate: options?.populate,
    });

    return filtered;
  }
}
