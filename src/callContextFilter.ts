import { Request } from "express";
import mongoose from "mongoose";
import { Options } from "./types";

/**
 * Calls a `contextFilter` and hands what it rejects with to `onRejected`.
 *
 * An `async` filter that fails, in a lookup for example, rejects and never
 * calls `done`. Nothing waits for the promise it returns: without this it
 * would be an unhandled rejection, which ends the process, and the request
 * would get no response.
 *
 * The request is answered once. `done` is ignored after the filter has
 * rejected, and a rejection that comes after `done` is only reported as a
 * warning: the request goes on with what the filter has handed over.
 */
export function callContextFilter(
  contextFilter: Options["contextFilter"],
  model: mongoose.Model<unknown>,
  req: Request,
  done: Parameters<Options["contextFilter"]>[2],
  onRejected: (err: unknown) => void
) {
  let isDone = false;
  let hasRejected = false;

  const result: unknown = contextFilter(model, req, (filteredContext) => {
    if (hasRejected) {
      return;
    }

    isDone = true;
    done(filteredContext);
  });

  // Not anything with a `then`: a query of mongoose has one, calling it would
  // run the query
  if (result instanceof Promise) {
    result.catch((err) => {
      if (isDone) {
        process.emitWarning(
          "express-restify-mongoose: a contextFilter rejected after it called done",
          { detail: String(err) }
        );

        return;
      }

      hasRejected = true;

      // The filter has failed, not the request, as for modelFactory.getModel
      req.erm.statusCode = 500;
      onRejected(err);
    });
  }
}
