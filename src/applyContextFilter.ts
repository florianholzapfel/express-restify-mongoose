import { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { callContextFilter } from "./callContextFilter.js";
import { getErrorHandler } from "./errorHandler.js";
import { Options } from "./types";

/**
 * Calls the `contextFilter` of a route and hands what its callback throws, or
 * what the filter rejects with, to the error handler.
 *
 * A filter may call `done` later, after a lookup for example. What the
 * callback throws then is thrown in no handler and no promise: it would be
 * an uncaught exception, which ends the process, and the request would get
 * no response. Mongoose throws while a query is built, not only when it
 * runs: it copies the update of `findOneAndUpdate` right away, and an update
 * that is nested too deeply for the stack is a `RangeError` there.
 */
export function getApplyContextFilter(
  options: Pick<Options, "contextFilter" | "idProperty" | "onError">
) {
  const errorHandler = getErrorHandler(options);

  return function applyContextFilter(
    model: mongoose.Model<unknown>,
    req: Request,
    res: Response,
    next: NextFunction,
    callback: Parameters<Options["contextFilter"]>[2]
  ) {
    callContextFilter(
      options.contextFilter,
      model,
      req,
      (filteredContext) => {
        try {
          callback(filteredContext);
        } catch (err) {
          errorHandler(err, req, res, next);
        }
      },
      (err) => errorHandler(err, req, res, next)
    );
  };
}
