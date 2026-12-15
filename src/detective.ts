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
  // The path below `schema`: it starts again in each subdocument schema
  let relativePath = "";

  for (let i = 0, length = keys.length; i < length; i++) {
    relativePath = relativePath ? `${relativePath}.${keys[i]}` : keys[i];

    const subSchema = schema.path(relativePath)?.schema;

    if (subSchema && i < length - 1) {
      schema = subSchema;
      relativePath = "";
    }
  }

  // Looked up by its whole path below the schema. By its last key alone,
  // `audit.owner` was taken for a top-level `owner`, and its documents were
  // filtered with the fields of the model that one refers to.
  const schemaType = schema.path(relativePath) as
    | {
        caster?: { options?: { ref?: unknown } };
        options?: { ref?: unknown };
      }
    | undefined;

  if (!schemaType) {
    // A populate virtual is not a path of the schema, it names its model in
    // its own options
    const virtual = schema.virtualpath(relativePath) as {
      options?: { ref?: unknown };
    } | null;

    return virtual ? toModelName(virtual.options?.ref) : undefined;
  }

  if (schemaType.caster && schemaType.caster.options) {
    return toModelName(schemaType.caster.options.ref);
  }

  return toModelName(schemaType.options?.ref);
}
