import type mongoose from "mongoose";
import { getElementTypes, isPosition, SchemaTypeLike } from "./schemaTypes.js";

type SchemaLike = mongoose.Schema & {
  aliases?: Record<string, unknown>;
  discriminators?: Record<string, unknown>;
};

function isSchema(value: unknown): value is SchemaLike {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as SchemaLike).path === "function"
  );
}

/**
 * Lists a schema with those of its discriminators: a document of the schema
 * can be of any of them, and each brings the aliases of its own paths.
 */
export function withDiscriminators(schema: unknown): mongoose.Schema[] {
  if (!isSchema(schema)) {
    return [];
  }

  return [
    schema,
    ...Object.values(schema.discriminators ?? {}).filter(isSchema),
  ];
}

/**
 * Gets the schemas of the documents a path of a schema holds: those of a
 * subdocument or of the subdocuments in an array, at any depth of arrays in
 * arrays.
 */
function getChildSchemas(
  schema: mongoose.Schema,
  path: string
): mongoose.Schema[] {
  let type: SchemaTypeLike | undefined;

  try {
    type = schema.path(path) as unknown as SchemaTypeLike | undefined;
  } catch {
    return [];
  }

  // An array in an array carries the schema on the type of its elements
  for (let depth = 0; type && !type.schema && depth < 10; depth++) {
    type = getElementTypes(type)[0];
  }

  return withDiscriminators(type?.schema);
}

/**
 * Tells whether a path of a schema is a map, whose keys can be numbers.
 */
function isMap(schema: mongoose.Schema, path: string): boolean {
  const type = schema.paths[path] as unknown as SchemaTypeLike | undefined;

  return Boolean(type?.$isSchemaMap);
}

/**
 * Gets the path an alias of a schema stands for. Mongoose keeps the aliases
 * of a schema by name, also those of its nested paths: `nick` for
 * `name.nick`.
 */
function getAliased(schema: SchemaLike, key: string): string | undefined {
  const aliases = schema.aliases;

  if (!aliases || !Object.prototype.hasOwnProperty.call(aliases, key)) {
    return undefined;
  }

  const path = aliases[key];

  return typeof path === "string" ? path : undefined;
}

/**
 * Tells whether a schema declares an alias, on its own paths or on those of
 * its subdocuments and discriminators.
 */
export function hasAliases(
  schema: mongoose.Schema,
  seen: mongoose.Schema[] = []
): boolean {
  // A schema that contains itself would never end
  if (seen.includes(schema)) {
    return false;
  }

  seen.push(schema);

  if (Object.keys((schema as SchemaLike).aliases ?? {}).length > 0) {
    return true;
  }

  let found = false;

  schema.eachPath((name) => {
    found =
      found ||
      getChildSchemas(schema, name).some((child) => hasAliases(child, seen));
  });

  return found;
}

/**
 * Gets the paths a path can stand for once mongoose has applied the aliases
 * of the schema: `social` is `ssn` with `ssn: { alias: "social" }`, and
 * `purchases.0.num` is `purchases.number` with such an alias in the schema of
 * the purchases. Mongoose applies them when it builds a document or a
 * subdocument from an object, in `Document.set`, and to queries and updates
 * with `translateAliases`, so a key that is judged by its name alone reaches
 * a path under another name.
 *
 * The path is resolved in each of the schemas, key by key, into the schemas
 * of subdocuments and of their discriminators. Positions in arrays are left
 * out, unless they can be the key of a map. A path without an alias resolves
 * to itself.
 */
export function resolveAliases(
  schemas: mongoose.Schema[],
  path: string
): string[] {
  type State = {
    // The schema the next key is a path of, with the nested path it is below
    schema: mongoose.Schema;
    nested: string;
    resolved: string[];
  };

  let states: State[] = schemas.map((schema) => ({
    schema,
    nested: "",
    resolved: [],
  }));

  for (const key of path.split(".")) {
    const next: State[] = [];

    for (const state of states) {
      if (isPosition(key) && !isMap(state.schema, state.nested)) {
        next.push(state);
        continue;
      }

      // An alias is a name of the schema itself, it is not looked up below a
      // nested path
      const name =
        (state.nested === "" ? getAliased(state.schema, key) : undefined) ??
        key;

      const nested = state.nested ? `${state.nested}.${name}` : name;
      const resolved = [...state.resolved, name];
      const children = getChildSchemas(state.schema, nested);

      const reached: State[] =
        children.length > 0
          ? children.map((schema) => ({ schema, nested: "", resolved }))
          : [{ schema: state.schema, nested, resolved }];

      for (const candidate of reached) {
        // Discriminators mostly agree, the same state is followed once
        if (
          !next.some(
            (other) =>
              other.schema === candidate.schema &&
              other.nested === candidate.nested &&
              other.resolved.join(".") === candidate.resolved.join(".")
          )
        ) {
          next.push(candidate);
        }
      }
    }

    states = next;
  }

  return Array.from(new Set(states.map((state) => state.resolved.join("."))));
}
