import mongoose from "mongoose";
import { QueryOptions } from "./getQuerySchema.js";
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

      if (queryOptions.query) {
        query.where(queryOptions.query);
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
        // Necessary to support Mongoose 8
        if (typeof queryOptions.sort === 'object') {
          Object.keys(queryOptions.sort).forEach(key => {
              // @ts-expect-error this is fine 🐶🔥
              queryOptions.sort[key] = Number(queryOptions.sort[key]);
          });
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
