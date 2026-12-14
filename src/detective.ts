import mongoose from "mongoose";

/**
 * Gets the model name out of a `ref`, which mongoose takes as a model name,
 * as a model or as a function that returns either. The result of a function
 * depends on the document, so it has no name here.
 */
function toModelName(ref: unknown): string | undefined {
  if (typeof ref === "string") {
    return ref;
  }

  if (typeof ref === "function") {
    const modelName = (ref as { modelName?: unknown }).modelName;

    return typeof modelName === "string" ? modelName : undefined;
  }

  return undefined;
}

/**
 * Gets the name of the model a populated path refers to. Returns undefined
 * when the schema does not name one model for the path: the path is not a
 * reference, or its model depends on the document (`refPath`, a `ref`
 * function).
 */
export function detective(model: mongoose.Model<unknown>, path: string) {
  const keys = path.split(".");
  let schema = model.schema;
  let schemaPath = "";

  for (let i = 0, length = keys.length; i < length; i++) {
    if (schemaPath.length > 0) {
      schemaPath += ".";
    }

    schemaPath += keys[i];

    if (schema.path(schemaPath) && schema.path(schemaPath).schema) {
      // @ts-expect-error this is fine 🐶🔥
      schema = schema.path(schemaPath).schema;
    }
  }

  if (!schema) {
    return;
  }

  // @ts-expect-error this is fine 🐶🔥
  schemaPath = schema.path(keys[keys.length - 1]) || schema.path(schemaPath);

  if (!schemaPath) {
    // A populate virtual is not a path of the schema, it names its model in
    // its own options
    const virtual =
      schema.virtualpath(keys[keys.length - 1]) || schema.virtualpath(path);

    if (virtual) {
      // @ts-expect-error this is fine 🐶🔥
      return toModelName(virtual.options?.ref);
    }
  }

  if (!schemaPath && (!model || !model.discriminators)) {
    return;
  }

  // @ts-expect-error this is fine 🐶🔥
  if (schemaPath.caster && schemaPath.caster.options) {
    // @ts-expect-error this is fine 🐶🔥
    return toModelName(schemaPath.caster.options.ref);
    // @ts-expect-error this is fine 🐶🔥
  } else if (schemaPath.options) {
    // @ts-expect-error this is fine 🐶🔥
    return toModelName(schemaPath.options.ref);
  }
}
