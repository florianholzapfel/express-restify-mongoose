import type mongoose from "mongoose";
import { withDiscriminators } from "./aliases.js";
import {
  ANY_KEY,
  getElementTypes,
  getUnionTypes,
  SchemaTypeLike,
} from "./schemaTypes.js";

/**
 * Lists the paths a schema marks with `access: "private"` or
 * `access: "protected"`, and those it hides with `select: false`, including
 * those of its subdocuments and of the subdocuments in its arrays and maps:
 * `eachPath` only yields the paths of the schema itself, `items` but not
 * `items.cost`. The values of a map are listed as mongoose names them,
 * `prices.$*` and `prices.$*.cost`.
 */
export function getSchemaAccess(
  schema: mongoose.Schema,
  prefix = "",
  parents: mongoose.Schema[] = []
) {
  const access: { private: string[]; protected: string[] } = {
    private: [],
    protected: [],
  };

  const add = (name: string, value: unknown) => {
    if (typeof value !== "string") {
      return;
    }

    switch (value.toLowerCase()) {
      case "private":
        access.private.push(name);
        break;
      case "protected":
        access.protected.push(name);
        break;
    }
  };

  // The options can be on the path or on a type below it, at any depth: an
  // array declared as `[{ type: String, access: "private" }]` carries them on
  // the type of its elements, and an array in an array on the type of theirs
  //
  // `seen` holds the types and schemas of the path: the array and its elements
  // have the same schema, reading it for each would multiply with every level
  const addType = (
    path: string,
    type: SchemaTypeLike,
    seen: Set<unknown> = new Set()
  ) => {
    if (seen.has(type)) {
      return;
    }

    seen.add(type);

    add(path, type.options?.access);

    // `select: false` keeps a path out of the documents a query returns by
    // default, but a client can ask for it by name (`select=password`,
    // `select=+password`) and can filter and sort by it. A path that is
    // hidden this way is private, unless it says otherwise with `access`.
    if (
      type.options?.select === false &&
      typeof type.options.access !== "string"
    ) {
      add(path, "private");
    }

    // The subdocuments of a path can be of the discriminators declared on
    // it, `schema.path("events").discriminator("Clicked", ...)`, which have
    // paths of their own
    for (const child of withDiscriminators(type.schema)) {
      // A schema that contains itself would never end
      if (child === schema || parents.includes(child) || seen.has(child)) {
        continue;
      }

      seen.add(child);

      const nested = getSchemaAccess(child, `${path}.`, [...parents, schema]);

      access.private.push(...nested.private);
      access.protected.push(...nested.protected);
    }

    for (const other of [...getElementTypes(type), ...getUnionTypes(type)]) {
      addType(path, other, seen);
    }

    if (type.$isSchemaMap && type.$__schemaType) {
      addType(`${path}.${ANY_KEY}`, type.$__schemaType);
    }
  };

  schema.eachPath((name, schemaType) => {
    // The values of a map, which the path of the map has led to already
    if (name.endsWith(`.${ANY_KEY}`)) {
      return;
    }

    addType(`${prefix}${name}`, schemaType as unknown as SchemaTypeLike);
  });

  return {
    private: Array.from(new Set(access.private)),
    protected: Array.from(new Set(access.protected)),
  };
}
