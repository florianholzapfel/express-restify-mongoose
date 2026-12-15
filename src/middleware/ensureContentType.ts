import { RequestHandler } from "express";
import { getErrorHandler } from "../errorHandler.js";
import { Options } from "../types";

export function getEnsureContentTypeHandler(
  options: Pick<Options, "idProperty" | "onError">
) {
  const errorHandler = getErrorHandler(options);

  const fn: RequestHandler = function ensureContentType(req, res, next) {
    const contentType = req.headers["content-type"];

    if (!contentType) {
      return errorHandler(new Error("missing_content_type"), req, res, next);
    }

    // The media type itself is compared, not the whole header: a browser
    // sends `text/plain; application/json` across origins without a
    // preflight request, and that contains "application/json" too
    const mediaType = contentType.split(";")[0].trim().toLowerCase();

    if (!/^application\/(?:[\w.-]+\+)?json$/.test(mediaType)) {
      return errorHandler(new Error("invalid_content_type"), req, res, next);
    }

    next();
  };

  return fn;
}
