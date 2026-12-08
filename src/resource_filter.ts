import dotProp from "dot-prop";
import mongoose from "mongoose";
import { detective } from "./detective.js";
import {
  filterReferencesExcluded,
  IsExcluded,
  sortReferencesExcluded,
} from "./excludedPaths.js";
import { QueryOptions } from "./getQuerySchema.js";
import { Access, ExcludedMap, FilteredKeys } from "./types";
import { weedout } from "./weedout.js";
const { get: getProperty, has: hasProperty } = dotProp; // Because we're using an older version of dotProp that supports CommonJS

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
   * same key as `purchases.number`.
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
        .filter((key) => !/^\d+$/.test(key))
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
   * Removes excluded keys from a document with populated subdocuments.
   */
  private filterPopulatedItem<
    T extends Record<string, unknown> | Record<string, unknown>[]
  >(
    item: T,
    options: {
      access: Access;
      modelName: string;
      populate: Exclude<QueryOptions["populate"], undefined | string>;
    }
  ): T {
    if (Array.isArray(item)) {
      return item.map((i) => this.filterPopulatedItem(i, options)) as T;
    }

    for (let i = 0; i < options.populate.length; i++) {
      if (!options.populate[i].path) {
        continue;
      }

      const model = this.excludedMap.get(options.modelName)?.model;

      if (!model) {
        continue;
      }

      const excluded = this.getExcluded({
        access: options.access,
        modelName: detective(model, options.populate[i].path),
      });

      if (hasProperty(item, options.populate[i].path)) {
        this.filterItem(
          getProperty(item, options.populate[i].path) as T,
          excluded
        );
      } else {
        const pathToArray = options.populate[i].path
          .split(".")
          .slice(0, -1)
          .join(".");

        if (hasProperty(item, pathToArray)) {
          const array = getProperty(item, pathToArray);
          const pathToObject = options.populate[i].path
            .split(".")
            .slice(-1)
            .join(".");

          if (Array.isArray(array)) {
            this.filterItem(
              // @ts-expect-error this is fine 🐶🔥
              array.map((element) => getProperty(element, pathToObject)),
              excluded
            );
          }
        }
      }
    }

    return item;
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

    if (options?.populate) {
      this.filterPopulatedItem(filtered, {
        access: options.access,
        modelName: options.modelName,
        populate: options.populate,
      });
    }

    return filtered;
  }
}
