import { RequestHandler } from "express";
import { getErrorHandler } from "../errorHandler.js";
import { Filter } from "../resource_filter.js";
import { FilteredKeys, Options } from "../types";

function isDefined<T>(arg: T | undefined): arg is T {
  return typeof arg !== "undefined";
}

export function getPrepareOutputHandler(
  options: Pick<
    Options,
    | "idProperty"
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
  filteredKeys?: FilteredKeys
) {
  const errorHandler = getErrorHandler(options);

  const fn: RequestHandler = function prepareOutput(req, res, next) {
    const postMiddleware = (() => {
      switch (req.method.toLowerCase()) {
        case "get": {
          return Array.isArray(options.postRead)
            ? options.postRead
            : [options.postRead];
        }
        case "post": {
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

    const callback = () => {
      // TODO: this will, but should not, filter /count queries
      if (req.erm.result) {
        req.erm.result = filter.filterObject(req.erm.result, {
          access: req.access,
          modelName,
          filteredKeys,
          // Not the served model when modelFactory picks another one
          model: req.erm.model,
          // @ts-expect-error this is fine 🐶🔥
          populate: req.erm.query?.populate,
        });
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
