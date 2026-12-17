import isPlainObject from "lodash.isplainobject";
import type mongoose from "mongoose";

type SchemaLike = mongoose.Schema & {
  aliases?: Record<string, unknown>;
};

type SchemaTypeLike = {
  schema?: mongoose.Schema;
};

/**
 * Gets the path an alias of a schema stands for. Mongoose keeps the aliases
 * of a schema by name, also those of its nested paths: `nick` for
 * `name.nick`.
 */
function getAliased(schema: mongoose.Schema, key: string) {
  const aliases = (schema as SchemaLike).aliases;

  if (!aliases || !Object.prototype.hasOwnProperty.call(aliases, key)) {
    return undefined;
  }

  const path = aliases[key];

  return typeof path === "string" ? path : undefined;
}

/**
 * Tells whether an object has a value for a path, spelled as a key with dots,
 * as nested objects or as a mix of both.
 */
function hasPath(src: Record<string, unknown>, path: string): boolean {
  if (Object.prototype.hasOwnProperty.call(src, path)) {
    return true;
  }

  const keys = path.split(".");

  for (let length = keys.length - 1; length > 0; length--) {
    const value = src[keys.slice(0, length).join(".")];

    if (isPlainObject(value)) {
      return hasPath(
        value as Record<string, unknown>,
        keys.slice(length).join(".")
      );
    }
  }

  return false;
}

function getChildSchema(schema: mongoose.Schema, path: string) {
  try {
    return (schema.path(path) as unknown as SchemaTypeLike | undefined)?.schema;
  } catch {
    return undefined;
  }
}

/**
 * Tells whether a path groups other paths of the schema, as `venue` does with
 * `venue: { city: String }`. It has no type and no schema of its own.
 */
function isNestedPath(schema: mongoose.Schema, path: string): boolean {
  try {
    return schema.pathType(path) === "nested";
  } catch {
    return false;
  }
}

/**
 * Removes the aliases of the fields a body has a value for as well.
 *
 * A document that is converted with virtuals has the value of a field once
 * more under its alias, so a client that reads a document, changes a field
 * and sends the document back sends the old value under the alias. Mongoose
 * assigns the keys in their order: the alias, which comes last, would write
 * the old value over the new one. The field is what the client has changed,
 * its value is kept.
 *
 * This is done for the schema of the model and for those of its subdocuments,
 * single ones and those in an array. A body that only has the alias is not
 * changed.
 */
export function withoutShadowingAliases<T>(
  schema: mongoose.Schema,
  src: T,
  prefix = ""
): T {
  if (Array.isArray(src)) {
    return src.map((element) =>
      withoutShadowingAliases(schema, element, prefix)
    ) as unknown as T;
  }

  if (!isPlainObject(src)) {
    return src;
  }

  const body = src as Record<string, unknown>;
  const dst: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(body)) {
    // An alias is a name of the schema itself, it is not looked up below a
    // nested path
    const aliased = prefix === "" ? getAliased(schema, key) : undefined;

    if (aliased !== undefined && aliased !== key && hasPath(body, aliased)) {
      continue;
    }

    const path = `${prefix}${key}`;
    const child = getChildSchema(schema, path);

    // A schema that contains itself ends with the body
    if (child) {
      dst[key] = withoutShadowingAliases(child, value);
    } else if (isNestedPath(schema, path) && isPlainObject(value)) {
      dst[key] = withoutShadowingAliases(schema, value, `${path}.`);
    } else {
      dst[key] = value;
    }
  }

  return dst as T;
}
