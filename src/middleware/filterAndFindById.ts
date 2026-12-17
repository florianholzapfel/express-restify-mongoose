import { RequestHandler } from "express";
import { STATUS_CODES } from "http";
import mongoose from "mongoose";
import { getApplyContextFilter } from "../applyContextFilter.js";
import { getErrorHandler } from "../errorHandler.js";
import { Options } from "../types";

export function getFilterAndFindByIdHandler(
  options: Pick<
    Options,
    "contextFilter" | "idProperty" | "maxTimeMS" | "onError" | "readPreference"
  >
) {
  const errorHandler = getErrorHandler(options);
  const applyContextFilter = getApplyContextFilter(options);

  const fn: RequestHandler = function filterAndFindById(req, res, next) {
    const contextModel = req.erm.model;
    if (!contextModel) {
      return errorHandler(new Error("Model is undefined."), req, res, next);
    }

    if (!req.params.id) {
      return next();
    }

    applyContextFilter(contextModel, req, res, next, (filteredContext) => {
      const query = filteredContext.findOne().and([
        {
          [options.idProperty]: req.params.id,
        },
      ]);

      if (options.maxTimeMS) {
        query.maxTimeMS(options.maxTimeMS);
      }

      query
        .lean(false)
        .read(options.readPreference || "p")
        .exec()
        // @ts-expect-error this is fine 🐶🔥
        .then((doc: mongoose.Document | null) => {
          if (!doc) {
            return errorHandler(new Error(STATUS_CODES[404]), req, res, next);
          }

          req.erm.document = doc;

          next();
        })
        .catch((err: Error) => errorHandler(err, req, res, next));
    });
  };

  return fn;
}
