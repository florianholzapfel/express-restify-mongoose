import { ErrorRequestHandler } from "express";
import { serializeErrorBody } from "../serializeErrorBody.js";

export function getOnErrorHandler(isExpress: boolean) {
  const fn: ErrorRequestHandler = function onError(err, req, res) {
    const serializedErr = serializeErrorBody(err);

    res.setHeader("Content-Type", "application/json");

    if (isExpress) {
      res.status(req.erm.statusCode || 500).send(serializedErr);
    } else {
      // @ts-expect-error restify
      res.send(req.erm.statusCode, serializedErr);
    }
  };

  return fn;
}
