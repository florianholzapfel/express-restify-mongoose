import mongoose from "mongoose";
import { QueryOptions, TextScore } from "./getQuerySchema.js";
import { Options } from "./types";

export function getBuildQuery(
  options: Pick<Options, "lean" | "limit" | "maxTimeMS" | "readPreference">
) {
  return function buildQuery<T>(
    query: mongoose.Query<unknown, unknown>,
    queryOptions: QueryOptions | undefined
  ): Promise<T> {
    const promise = new Promise((resolve) => {
      // Also without query options: the conditions of the route still run
      if (options.maxTimeMS) {
        query.maxTimeMS(options.maxTimeMS);
      }

      if (!queryOptions) {
        return resolve(query);
      }

      // Added with `and`, next to the conditions the query already has, those
      // of a `contextFilter`. `where` merges an object into them: a key of
      // the request would replace the condition of the filter on that key,
      // and its `$or` would be added to the alternatives of the filter.
      if (queryOptions.query && Object.keys(queryOptions.query).length > 0) {
        query.and([queryOptions.query]);
      }

      // deleteMany takes neither an offset nor a limit
      // @ts-expect-error this is fine 🐶🔥
      const isDelete = query.op === "deleteMany";

      if (queryOptions.skip && !isDelete) {
        query.skip(queryOptions.skip);
      }

      if (
        options.limit &&
        (!queryOptions.limit ||
          queryOptions.limit > options.limit ||
          // a negative limit returns that many documents in one batch
          queryOptions.limit < 0)
      ) {
        queryOptions.limit = options.limit;
      }

      if (
        queryOptions.limit &&
        // @ts-expect-error this is fine 🐶🔥
        query.op !== "countDocuments" &&
        !isDelete &&
        !queryOptions.distinct
      ) {
        query.limit(queryOptions.limit);
      }

      if (queryOptions.sort) {
        if (typeof queryOptions.sort === "object") {
          const sort: Record<string, string | number | TextScore> =
            queryOptions.sort;

          // `sort[name]=-1` arrives as the string "-1", which mongoose 8 does
          // not take. The words (`asc`, `desc`, ...) are passed on as they
          // are: mongoose takes them, and as a number they would be NaN.
          for (const [key, value] of Object.entries(sort)) {
            if (value === "1" || value === "-1") {
              sort[key] = Number(value);
            }
          }
        }
        // @ts-expect-error this is fine 🐶🔥
        query.sort(queryOptions.sort);
      }

      if (queryOptions.populate) {
        // @ts-expect-error this is fine 🐶🔥
        query.populate(queryOptions.populate);
      }

      if (queryOptions.select) {
        query.select(queryOptions.select);
      }

      if (queryOptions.distinct) {
        query.distinct(queryOptions.distinct);
      }

      if (options.readPreference) {
        query.read(options.readPreference);
      }

      if (options.lean) {
        query.lean(options.lean);
      }

      resolve(query);
    });

    return promise as Promise<T>;
  };
}
