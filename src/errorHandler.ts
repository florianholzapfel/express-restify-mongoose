import { ErrorRequestHandler } from "express";
import { STATUS_CODES } from "http";
import { Options } from "./types";

export function getErrorHandler(
  options: Pick<Options, "idProperty" | "onError">
) {
  const fn: ErrorRequestHandler = function errorHandler(
    reason,
    req,
    res,
    next
  ) {
    // A promise can be rejected without a reason. Reading its message would
    // throw, here and in an onError of the application.
    const err = reason ?? new Error("unknown_error");

    if (
      err.message === STATUS_CODES[404] ||
      (req.params?.id &&
        err.path === options.idProperty &&
        err.name === "CastError")
    ) {
      req.erm.statusCode = 404;
    } else {
      req.erm.statusCode =
        req.erm.statusCode && req.erm.statusCode >= 400
          ? req.erm.statusCode
          : 400;
    }

    options.onError(err, req, res, next);
  };

  return fn;
}
