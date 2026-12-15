import { RequestHandler } from "express";
import { getErrorHandler } from "../errorHandler.js";
import { getQueryOptionsSchema } from "../getQuerySchema.js";
import { Options } from "../types";

type PopulateItem = {
  options?: Record<string, unknown>;
  populate?: PopulateItem;
};

/**
 * Puts the time limit of the route on the queries of a populate as well, at
 * every level: each of them is a query of its own.
 */
function limitPopulateTime(populate: unknown, maxTimeMS: number) {
  if (!Array.isArray(populate)) {
    return;
  }

  for (const item of populate as PopulateItem[]) {
    for (let level = item; level; level = level.populate as PopulateItem) {
      level.options = { ...level.options, maxTimeMS };
    }
  }
}

export function getPrepareQueryHandler(
  options: Pick<Options, "allowRegex" | "idProperty" | "maxTimeMS" | "onError">
) {
  const errorHandler = getErrorHandler(options);

  const fn: RequestHandler = function prepareQuery(req, res, next) {
    req.erm = req.erm || {};

    try {
      req.erm.query = getQueryOptionsSchema({
        allowRegex: options.allowRegex,
      }).parse(req.query || {});

      if (options.maxTimeMS) {
        limitPopulateTime(req.erm.query.populate, options.maxTimeMS);
      }

      next();
    } catch (e) {
      return errorHandler(new Error("invalid_json_query"), req, res, next);
    }
  };

  return fn;
}
