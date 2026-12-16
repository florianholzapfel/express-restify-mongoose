import { ErrorRequestHandler } from "express";
import mongoose from "mongoose";
import { serializeError } from "serialize-error";

// Whether a stack is emitted for a nested error depends on the version of
// serialize-error, so remove any that is left, at any depth.
function stripStacks(value: unknown, seen = new WeakSet<object>()) {
  if (typeof value !== "object" || value === null || seen.has(value)) {
    return;
  }

  seen.add(value);

  const obj = value as Record<string, unknown>;

  for (const key of Object.keys(obj)) {
    if (key === "stack" && typeof obj[key] === "string") {
      delete obj[key];
    } else {
      stripStacks(obj[key], seen);
    }
  }
}

// A MongoDB driver / server error. Told by its name as well, the driver the
// error comes from may not be the copy that mongoose resolves here.
function isDatabaseError(err: unknown) {
  if (err instanceof mongoose.mongo.MongoError) {
    return true;
  }

  const name = (err as { name?: unknown } | null)?.name;

  return typeof name === "string" && /^Mongo(?!ose)/.test(name);
}

const DUPLICATE_KEY_CODES = [11000, 11001];

// The message of a database error is written by the server and can quote the
// data of the documents it was evaluating, for example the value a conversion
// failed on, whether or not the client may read it (GHSA-47jr-3pqf-jj96). Only
// what identifies the kind of failure is sent. A duplicate key error keeps its
// details, they describe the document the client was writing.
function serializeDatabaseError(err: Record<string, unknown>) {
  const body: Record<string, unknown> = {
    name: err.name,
    message: "Database error",
  };

  const keys = ["code", "codeName", "ok"];

  if (DUPLICATE_KEY_CODES.includes(err.code as number)) {
    keys.push("message", "keyPattern", "keyValue");
  }

  for (const key of keys) {
    if (err[key] !== undefined) {
      body[key] = err[key];
    }
  }

  return body;
}

// The errors mongoose raises for a request: a document that does not validate,
// a value that can not be cast. Told by their name as well, for the same
// reason as database errors.
const MONGOOSE_ERROR_NAMES = new Set([
  "ValidationError",
  "ValidatorError",
  "CastError",
  "VersionError",
]);

function isMongooseError(err: unknown) {
  if (err instanceof mongoose.Error) {
    return true;
  }

  const name = (err as { name?: unknown } | null)?.name;

  return typeof name === "string" && MONGOOSE_ERROR_NAMES.has(name);
}

// What a mongoose error says about the request, next to its name and message
const MONGOOSE_ERROR_KEYS = [
  "_message",
  "kind",
  "path",
  "value",
  "stringValue",
  "valueType",
  "properties",
  "version",
  "modifiedPaths",
];

/**
 * Tells whether the value an error is about holds a document of the database:
 * mongoose fails to cast what it has populated at a position of an array of
 * references (`populate=owners.0`).
 */
function holdsDocument(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(holdsDocument);
  }

  // Told by its method as well, for the same reason as database errors
  return (
    value instanceof mongoose.Document ||
    typeof (value as { $toObject?: unknown } | null)?.$toObject === "function"
  );
}

/**
 * Keeps what a mongoose error says about the request. Its message and value
 * quote the document when there is one, with the fields and documents the
 * client may not read.
 */
function pickMongooseError(err: unknown, source: Record<string, unknown>) {
  if (holdsDocument((err as { value?: unknown } | null)?.value)) {
    return {
      ...pick(source, ["name", "kind", "path"]),
      message: "Cast failed for a populated document",
    };
  }

  return pick(source, ["name", "message", ...MONGOOSE_ERROR_KEYS]);
}

function pick(source: Record<string, unknown>, keys: string[]) {
  const body: Record<string, unknown> = {};

  for (const key of keys) {
    if (source[key] !== undefined) {
      body[key] = source[key];
    }
  }

  return body;
}

// Any other error only keeps its name and message. An error rejected by
// `access` or a middleware can carry anything: an HTTP client attaches the
// request it made, with its headers, to the errors it throws.
function serializeOtherError(err: unknown, serializedErr: unknown) {
  if (typeof serializedErr !== "object" || serializedErr === null) {
    return serializedErr;
  }

  const source = serializedErr as Record<string, unknown>;

  if (!isMongooseError(err)) {
    return pick(source, ["name", "message"]);
  }

  const body: Record<string, unknown> = pickMongooseError(err, source);

  if (typeof source.errors === "object" && source.errors !== null) {
    const errors: Record<string, unknown> = {};

    for (const [key, nested] of Object.entries(source.errors)) {
      errors[key] =
        typeof nested === "object" && nested !== null
          ? pickMongooseError(
              (err as { errors?: Record<string, unknown> }).errors?.[key],
              nested as Record<string, unknown>
            )
          : nested;
    }

    body.errors = errors;
  }

  return body;
}

export function getOnErrorHandler(isExpress: boolean) {
  const fn: ErrorRequestHandler = function onError(err, req, res) {
    const serializedErr = isDatabaseError(err)
      ? serializeDatabaseError(serializeError(err))
      : serializeOtherError(err, serializeError(err));

    stripStacks(serializedErr);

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
