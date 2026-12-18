import { Request } from "express";
import isPlainObject from "lodash.isplainobject";
import mongoose from "mongoose";
import { getModelConditions } from "./populateContext.js";
import {
  getValues,
  isUnknownModel,
  normalizePopulate,
} from "./populatedValues.js";
import { Filter, ModelReference } from "./resource_filter.js";
import { ANY_KEY, isPosition } from "./schemaTypes.js";
import { Options } from "./types";

type IsHidden = (value: unknown) => boolean;

function getId(value: unknown): string | undefined {
  if (!isPlainObject(value)) {
    return undefined;
  }

  const id = (value as { _id?: unknown })._id;

  return id === undefined || id === null ? undefined : String(id);
}

/**
 * Removes the hidden documents from an array, and from the arrays in it.
 */
function pruneArray(values: unknown[], isHidden: IsHidden) {
  for (let i = values.length - 1; i >= 0; i--) {
    const value = values[i];

    if (Array.isArray(value)) {
      pruneArray(value, isHidden);
    } else if (isHidden(value)) {
      values.splice(i, 1);
    }
  }
}

/**
 * Removes the hidden documents at a path, as a `match` they do not meet would
 * have: one in an array is left out, a single one is replaced by `null`. The
 * path is followed as getValues follows it.
 */
function prune(value: unknown, keys: string[], isHidden: IsHidden): void {
  if (typeof value !== "object" || value === null || keys.length === 0) {
    return;
  }

  const [key, ...rest] = keys;

  if (Array.isArray(value)) {
    if (isPosition(key) && rest.length === 0) {
      pruneArray(value, isHidden);
    }

    for (const element of value) {
      prune(element, keys, isHidden);

      if (isPosition(key)) {
        prune(element, rest, isHidden);
      }
    }

    return;
  }

  const isMap = value instanceof Map;
  const holder = value as Record<string, unknown>;
  const map = value as Map<string, unknown>;

  const names =
    key === ANY_KEY
      ? isMap
        ? Array.from(map.keys())
        : Object.keys(holder)
      : [key];

  for (const name of names) {
    const child = isMap ? map.get(name) : holder[name];

    if (rest.length > 0) {
      prune(child, rest, isHidden);
    } else if (Array.isArray(child)) {
      pruneArray(child, isHidden);
    } else if (isHidden(child)) {
      if (isMap) {
        map.set(name, null);
      } else {
        holder[name] = null;
      }
    }
  }
}

/**
 * Removes the populated documents a `contextFilter` hides where the model of
 * a populated path is not known: `refPath`, a `ref` function, a name no model
 * is registered under, and everything populated below such a path.
 *
 * Which model such a document is of depends on the document it is populated
 * in, so the conditions of a filter can not be added to the `match` of the
 * populate, as they are for a path with a known model. The documents are
 * looked up once they are populated instead: one that a served model with a
 * `contextFilter` has under the same `_id`, and that does not meet the
 * conditions of the filters of that model, is removed. See
 * getModelConditions for what these are.
 *
 * A document of another model that has the `_id` of a hidden document is
 * removed as well: which of the two was populated is not known, and removing
 * too much is the safe side. So is a populated document without an `_id`,
 * which can not be looked up: see GHSA-vwpv-9vwv-mg49. A request that
 * excludes the `_id` of such a path gets it removed here, after the check,
 * see getApplyPopulateContext.
 */
export function getRestrictUnknownPopulated(
  filter: Filter,
  modelName: string,
  options: Pick<Options, "maxTimeMS">
) {
  type Conditions = Map<
    mongoose.Model<unknown>,
    Promise<Record<string, unknown>[]>
  >;

  /**
   * Gets the ids, out of a list, of the documents the filters hide.
   */
  async function getHidden(ids: string[], req: Request, cache: Conditions) {
    const hidden = new Set<string>();

    await Promise.all(
      filter.getFilteredModelNames().map(async (name) => {
        const model = filter.getModel(name);

        if (!model) {
          return;
        }

        const pending =
          cache.get(model) ?? getModelConditions(filter, model, req);

        cache.set(model, pending);

        const conditions = await pending;

        if (conditions.length === 0) {
          return;
        }

        const idType = model.schema.path("_id") as unknown as
          | { cast(value: unknown): unknown }
          | undefined;

        // An id of another type is no document of this model
        const candidates = ids.filter((id) => {
          try {
            idType?.cast(id);

            return true;
          } catch {
            return false;
          }
        });

        if (candidates.length === 0) {
          return;
        }

        const query = model
          .find({ _id: { $in: candidates } })
          .nor([{ $and: conditions }]);

        if (options.maxTimeMS) {
          query.maxTimeMS(options.maxTimeMS);
        }

        for (const id of await query.distinct("_id").exec()) {
          hidden.add(String(id));
        }
      })
    );

    return hidden;
  }

  const isFiltered = () => filter.getFilteredModelNames().length > 0;

  async function restrict(
    items: unknown[],
    populate: unknown,
    parents: ModelReference[],
    req: Request,
    cache: Conditions
  ): Promise<void> {
    if (items.length === 0) {
      return;
    }

    for (const populated of normalizePopulate(populate)) {
      const references = parents.flatMap((parent) =>
        filter.getPopulated(parent, populated.path, populated.model)
      );

      // The populated documents: a reference that is not populated is an id
      const getDocuments = () =>
        items
          .flatMap((item) => getValues(item, populated.path))
          .flat(Infinity)
          .filter(isPlainObject);

      const getPopulatedValues = () =>
        getDocuments().filter((value) => getId(value) !== undefined);

      if (isUnknownModel(references) && isFiltered()) {
        const ids = Array.from(
          new Set(getPopulatedValues().map((value) => getId(value) as string))
        );

        const hidden =
          ids.length > 0 ? await getHidden(ids, req, cache) : new Set<string>();

        // A document without an `_id` can not be looked up: it is hidden
        const isHidden: IsHidden = (value) => {
          if (!isPlainObject(value)) {
            return false;
          }

          const id = getId(value);

          return id === undefined || hidden.has(id);
        };

        if (hidden.size > 0 || getDocuments().length > ids.length) {
          for (const item of items) {
            prune(item, populated.path.split("."), isHidden);
          }
        }
      }

      if (populated.populate) {
        await restrict(
          getPopulatedValues(),
          populated.populate,
          references,
          req,
          cache
        );
      }

      // Last: the documents below are found by the `_id` of these
      if (populated.withoutId) {
        for (const value of getPopulatedValues()) {
          delete (value as { _id?: unknown })._id;
        }
      }
    }
  }

  /**
   * `result` are the documents of the response, as plain objects.
   */
  return async function restrictUnknownPopulated(
    req: Request,
    result: unknown
  ) {
    const populate = req.erm.query?.populate;

    if (!Array.isArray(populate) || populate.length === 0) {
      return;
    }

    const items = [result]
      .flat(Infinity)
      .filter((item) => typeof item === "object" && item !== null);

    await restrict(
      items,
      populate,
      [{ modelName, model: req.erm.model }],
      req,
      new Map()
    );
  };
}
