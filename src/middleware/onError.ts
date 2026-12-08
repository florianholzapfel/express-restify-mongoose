import { ErrorRequestHandler } from "express";
import mongoose from "mongoose";
import { serializeError } from "serialize-error";

// Properties that hold an underlying error (mongoose's `CastError.reason`,
// `Error.cause`) or a stack trace. They describe the server, not the request,
// so they never go to the client.
const INTERNAL_KEYS = ["stack", "reason", "cause"];

function stripInternals(serializedErr: Record<string, unknown>) {
  for (const key of INTERNAL_KEYS) {
    delete serializedErr[key];
  }
}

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

export function getOnErrorHandler(isExpress: boolean) {
  const fn: ErrorRequestHandler = function onError(err, req, res) {
    const serializedErr = isDatabaseError(err)
      ? serializeDatabaseError(serializeError(err))
      : serializeError(err);

    stripInternals(serializedErr);

    if (serializedErr.errors) {
      for (const key in serializedErr.errors) {
        const nested = serializedErr.errors[key];

        if (typeof nested === "object" && nested !== null) {
          stripInternals(nested);
        }
      }
    }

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
