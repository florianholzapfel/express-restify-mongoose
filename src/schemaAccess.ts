import type mongoose from "mongoose";

type SchemaTypeLike = {
  options?: { access?: unknown; select?: unknown };
  schema?: mongoose.Schema;
  caster?: { options?: { access?: unknown } };
  embeddedSchemaType?: { options?: { access?: unknown } };
};

/**
 * Lists the paths a schema marks with `access: "private"` or
 * `access: "protected"`, and those it hides with `select: false`, including those of its subdocuments and of the
 * subdocuments in its arrays: `eachPath` only yields the paths of the schema
 * itself, `items` but not `items.cost`.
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

  schema.eachPath((name, schemaType) => {
    const path = schemaType as unknown as SchemaTypeLike;

    add(`${prefix}${name}`, path.options?.access);

    // `select: false` keeps a path out of the documents a query returns by
    // default, but a client can ask for it by name (`select=password`,
    // `select=+password`) and can filter and sort by it. A path that is
    // hidden this way is private, unless it says otherwise with `access`.
    if (
      path.options?.select === false &&
      typeof path.options.access !== "string"
    ) {
      add(`${prefix}${name}`, "private");
    }

    // An array of values declared as `[{ type: String, access: "private" }]`
    // carries the option on the type of its elements
    add(
      `${prefix}${name}`,
      (path.embeddedSchemaType ?? path.caster)?.options?.access
    );

    // A schema that contains itself would never end
    if (
      path.schema &&
      path.schema !== schema &&
      !parents.includes(path.schema)
    ) {
      const nested = getSchemaAccess(path.schema, `${prefix}${name}.`, [
        ...parents,
        schema,
      ]);

      access.private.push(...nested.private);
      access.protected.push(...nested.protected);
    }
  });

  return {
    private: Array.from(new Set(access.private)),
    protected: Array.from(new Set(access.protected)),
  };
}
