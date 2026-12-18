import { RequestHandler } from "express";
import { getErrorHandler } from "../errorHandler.js";
import { Filter } from "../resource_filter.js";
import { serializeErrorBody } from "../serializeErrorBody.js";
import { CreateError, FilteredKeys, Options } from "../types";
import { getRestrictUnknownPopulated } from "../unknownPopulated.js";

function isDefined<T>(arg: T | undefined): arg is T {
  return typeof arg !== "undefined";
}

/**
 * Puts the created documents and the errors of the others in the order of the
 * request, see the bulkCreateErrors option.
 */
function mergeCreateErrors(
  documents: Record<string, unknown>[],
  createErrors: CreateError[]
) {
  const results: Record<string, unknown>[] = documents.map((document) => ({
    status: 201,
    document,
  }));

  // By ascending index: everything before it is in place already
  for (const { index, error } of createErrors) {
    results.splice(index, 0, {
      status: 400,
      error: serializeErrorBody(error),
    });
  }

  return results;
}

export function getPrepareOutputHandler(
  options: Pick<
    Options,
    | "idProperty"
    | "maxTimeMS"
    | "onError"
    | "postCreate"
    | "postRead"
    | "postUpdate"
    | "postDelete"
    | "outputFn"
    | "postProcess"
    | "totalCountHeader"
  >,
  modelName: string,
  filter: Filter,
  filteredKeys?: FilteredKeys,
  isCount = false
) {
  const errorHandler = getErrorHandler(options);

  const restrictUnknownPopulated = filter
    ? getRestrictUnknownPopulated(filter, modelName, options)
    : undefined;

  const fn: RequestHandler = function prepareOutput(req, res, next) {
    // The answer of /count, it is no document of the model
    const countResult = isCount ? req.erm.result : undefined;

    const createdCount = Array.isArray(req.erm.result)
      ? req.erm.result.length
      : 0;

    const postMiddleware = (() => {
      switch (req.method.toLowerCase()) {
        case "get": {
          return Array.isArray(options.postRead)
            ? options.postRead
            : [options.postRead];
        }
        case "post": {
          if (req.erm.createErrors) {
            // Nothing was created when every document failed
            if (
              Array.isArray(req.erm.result) &&
              req.erm.result.length === 0 &&
              req.erm.createErrors.length > 0
            ) {
              return [];
            }

            return Array.isArray(options.postCreate)
              ? options.postCreate
              : [options.postCreate];
          }

          if (req.erm.statusCode === 201) {
            return Array.isArray(options.postCreate)
              ? options.postCreate
              : [options.postCreate];
          }

          return Array.isArray(options.postUpdate)
            ? options.postUpdate
            : [options.postUpdate];
        }
        case "put":
        case "patch": {
          return Array.isArray(options.postUpdate)
            ? options.postUpdate
            : [options.postUpdate];
        }
        case "delete": {
          return Array.isArray(options.postDelete)
            ? options.postDelete
            : [options.postDelete];
        }
        default: {
          return [];
        }
      }
    })().filter(isDefined);

    const send = () => {
      // A postCreate that replaced the documents by something else decides
      // about the response
      if (
        req.erm.createErrors &&
        Array.isArray(req.erm.result) &&
        req.erm.result.length === createdCount
      ) {
        req.erm.result = mergeCreateErrors(
          req.erm.result,
          req.erm.createErrors
        );
      }

      // A function is called by the operation, which leaves its answer here
      const totalCountHeader =
        typeof options.totalCountHeader === "function"
          ? req.erm.totalCountHeader
          : options.totalCountHeader;

      if (totalCountHeader && typeof req.erm.totalCount === "number") {
        res.header(
          typeof totalCountHeader === "string"
            ? totalCountHeader
            : "X-Total-Count",
          `${req.erm.totalCount}`
        );
      }

      const promise = options.outputFn(req, res);

      if (promise && typeof promise.then === "function") {
        promise
          .then(() => {
            options.postProcess?.(req, res);
          })
          .catch((err) => {
            // Once the response has started, onError can not send another
            if (res.headersSent) {
              return next(err);
            }

            errorHandler(err, req, res, next);
          });
      } else if (options.postProcess) {
        options.postProcess(req, res);
      }
    };

    const callback = () => {
      const result = req.erm.result;

      if (result) {
        // Read before the filter, which removes it from the object
        const count =
          result === countResult && !Array.isArray(result)
            ? result.count
            : undefined;

        req.erm.result = filter.filterObject(result, {
          access: req.access,
          modelName,
          filteredKeys,
          // Not the served model when modelFactory picks another one
          model: req.erm.model,
          // @ts-expect-error this is fine 🐶🔥
          populate: req.erm.query?.populate,
        });

        // Put back: the model can have an excluded field named count. A result
        // that a postRead puts in its place stays filtered.
        if (typeof count === "number") {
          req.erm.result = { ...req.erm.result, count };
        }
      }

      // Only a response with populated documents is looked at once more,
      // which takes queries: see getRestrictUnknownPopulated
      if (
        !restrictUnknownPopulated ||
        !req.erm.result ||
        !req.erm.query?.populate
      ) {
        return send();
      }

      restrictUnknownPopulated(req, req.erm.result)
        .then(send)
        .catch((err) => errorHandler(err, req, res, next));
    };

    if (!postMiddleware || postMiddleware.length === 0) {
      return callback();
    }

    postMiddleware
      .reduce(async (acc, middleware) => {
        await acc;

        return new Promise((resolve, reject) => {
          middleware(req, res, (err) => (err ? reject(err) : resolve(err)));
        });
      }, Promise.resolve())
      .then(callback)
      .catch((err) => errorHandler(err, req, res, next));
  };

  return fn;
}
