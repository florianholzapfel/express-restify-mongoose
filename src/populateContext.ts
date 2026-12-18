import { Request } from "express";
import mongoose from "mongoose";
import { callContextFilter } from "./callContextFilter.js";
import { isUnknownModel, WITHOUT_ID } from "./populatedValues.js";
import { Filter, ModelReference } from "./resource_filter.js";
import { Options } from "./types";

type PopulateItem = {
  path: string;
  match?: Record<string, unknown> | undefined;
  populate?: unknown;
  [WITHOUT_ID]?: boolean;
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
 * Gets the conditions of every `contextFilter` a model is served with.
 */
async function getFilterConditions(
  filter: Filter,
  model: mongoose.Model<unknown>,
  req: Request
) {
  // The served model of that name, its filters are written for it
  const served = filter.getModel(model.modelName) ?? model;

  const conditions = await Promise.all(
    filter
      .getContextFilters(model.modelName)
      .map((contextFilter) => getConditions(contextFilter, served, req))
  );

  return conditions.filter((condition): condition is Record<string, unknown> =>
    Boolean(condition)
  );
}

/**
 * Gets the conditions the documents populated from a model have to meet:
 * those of its own filters and of the filters of its base model, and those
 * of the filters of each of its discriminators for the documents of that
 * discriminator. The other documents of the model are not held to these.
 */
export async function getModelConditions(
  filter: Filter,
  model: mongoose.Model<unknown>,
  req: Request
) {
  const base = model.baseModelName
    ? filter.getModel(model.baseModelName)
    : undefined;

  const conditions = (
    await Promise.all(
      [model, base].map((own) =>
        own ? getFilterConditions(filter, own, req) : []
      )
    )
  ).flat();

  const discriminatorKey = model.schema.options.discriminatorKey;

  if (!discriminatorKey) {
    return conditions;
  }

  for (const [name, discriminator] of Object.entries(
    model.discriminators ?? {}
  )) {
    const mapping = (
      discriminator.schema as { discriminatorMapping?: { value?: unknown } }
    ).discriminatorMapping;

    for (const condition of await getFilterConditions(
      filter,
      discriminator,
      req
    )) {
      conditions.push({
        $or: [
          { [discriminatorKey]: { $ne: mapping?.value ?? name } },
          condition,
        ],
      });
    }
  }

  return conditions;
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
 * The documents of a discriminator are documents of its base model, and are
 * read on the routes of both. A reference to a discriminator is restricted by
 * the filters of its base model as well. A reference to a base model is
 * restricted by the filters of its discriminators, for the documents of each:
 * see getModelConditions.
 *
 * A populated path whose model is not known (`refPath`, a `ref` function)
 * gets no conditions here: which model a document is of depends on the
 * document it is populated in. These are checked once they are populated, see
 * getRestrictUnknownPopulated. That check looks the documents up by their
 * `_id`, so a `select` that excludes it (`-_id`) is not passed on for such a
 * path: the `_id` is read, and removed once the documents are checked. See
 * GHSA-vwpv-9vwv-mg49. A path to a model that is not served, on its own or
 * through its base model or a discriminator, is not restricted.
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
                Array.from(models).map((model) =>
                  model ? getModelConditions(filter, model, req) : []
                )
              )
            ).flat();

            const result: PopulateItem = { ...item, path };

            if (conditions.length > 0) {
              result.match = {
                $and: [...(item.match ? [item.match] : []), ...conditions],
              };
            }

            if (
              typeof item.select === "string" &&
              isUnknownModel(populated) &&
              filter.getFilteredModelNames().length > 0
            ) {
              const fields = item.select.split(/\s+/).filter(Boolean);

              if (fields.includes("-_id")) {
                const select = fields.filter((field) => field !== "-_id");

                if (select.length > 0) {
                  result.select = select.join(" ");
                } else {
                  delete result.select;
                }

                result[WITHOUT_ID] = true;
              }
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
