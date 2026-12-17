import { Request } from "express";
import mongoose from "mongoose";
import { callContextFilter } from "./callContextFilter.js";
import { Filter, ModelReference } from "./resource_filter.js";
import { Options } from "./types";

type PopulateItem = {
  path: string;
  match?: Record<string, unknown> | undefined;
  populate?: unknown;
  [key: string]: unknown;
};

/**
 * Gets the conditions a `contextFilter` puts on the documents of a model. A
 * filter that hands back the model itself has none.
 */
function getConditions(
  contextFilter: Options["contextFilter"],
  model: mongoose.Model<unknown>,
  req: Request
) {
  return new Promise<Record<string, unknown> | undefined>((resolve, reject) => {
    try {
      callContextFilter(
        contextFilter,
        model,
        req,
        (filteredContext) => {
          // A filter may call back later, outside of the try around it
          try {
            const query = filteredContext as { getFilter?: unknown };

            if (typeof query?.getFilter !== "function") {
              return resolve(undefined);
            }

            const conditions = query.getFilter() as Record<string, unknown>;

            resolve(
              conditions && Object.keys(conditions).length > 0
                ? conditions
                : undefined
            );
          } catch (err) {
            reject(err);
          }
        },
        reject
      );
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Restricts the documents a request populates to those the `contextFilter` of
 * their model lets the request read, at every level of a nested populate.
 *
 * `contextFilter` decides which documents of a model a request may read.
 * Without this it only applied to the documents of the route: a request for
 * an invoice could populate a customer that `GET /Customer` would not return.
 *
 * The conditions are added to `match`, so a document the request may not read
 * is populated as `null`, or left out of a populated array. A model served on
 * several routes has a filter per route and all of them apply: the route the
 * document would be read on is not known here.
 *
 * A path can refer to several models, when discriminators declare it with
 * different ones. Mongoose takes one `match` for all of them, so the conditions
 * of all apply to each document: it may return too few, but not too many.
 *
 * A populated path whose model is not known (`refPath`, a `ref` function) is
 * not restricted, and neither is one to a model that is not served.
 */
export function getApplyPopulateContext(filter: Filter, modelName: string) {
  async function apply(
    populate: unknown,
    parents: ModelReference[],
    req: Request
  ): Promise<PopulateItem[]> {
    const items = (Array.isArray(populate) ? populate : [populate]).filter(
      (item): item is PopulateItem =>
        typeof item === "object" && item !== null && "path" in item
    );

    const applied = await Promise.all(
      items.flatMap((item) =>
        // `path` can name several paths, of different models
        String(item.path)
          .split(/\s+/)
          .filter(Boolean)
          .map(async (path) => {
            const populated = parents.flatMap((parent) =>
              filter.getPopulated(parent, path)
            );

            // The served models, their filters are written for those
            const models = new Set(
              populated.map(
                ({ modelName }) => modelName && filter.getModel(modelName)
              )
            );

            const conditions = (
              await Promise.all(
                Array.from(models).flatMap((model) =>
                  model
                    ? filter
                        .getContextFilters(model.modelName)
                        .map((contextFilter) =>
                          getConditions(contextFilter, model, req)
                        )
                    : []
                )
              )
            ).filter(Boolean);

            const result: PopulateItem = { ...item, path };

            if (conditions.length > 0) {
              result.match = {
                $and: [...(item.match ? [item.match] : []), ...conditions],
              };
            }

            if (item.populate) {
              result.populate = await apply(item.populate, populated, req);
            }

            return result;
          })
      )
    );

    return applied;
  }

  return async function applyPopulateContext(req: Request) {
    const populate = req.erm.query?.populate;

    if (!Array.isArray(populate) || populate.length === 0) {
      return;
    }

    // @ts-expect-error a nested populate is now a list
    req.erm.query.populate = await apply(
      populate,
      [{ modelName, model: req.erm.model }],
      req
    );
  };
}
