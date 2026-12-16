import type mongoose from "mongoose";

/**
 * The parts of a schema type that lead to the types and schemas below it.
 */
export type SchemaTypeLike = {
  options?: {
    access?: unknown;
    ref?: unknown;
    refPath?: unknown;
    select?: unknown;
  };
  schema?: mongoose.Schema;
  caster?: SchemaTypeLike;
  embeddedSchemaType?: SchemaTypeLike;
  $embeddedSchemaType?: SchemaTypeLike;
  $isSchemaMap?: boolean;
  $__schemaType?: SchemaTypeLike;
  schemaTypes?: SchemaTypeLike[];
};

// A position in an array, or a positional operator of an update
const POSITION = /^(\d+|\$(\[.*\])?)$/;

// The name mongoose has for every key of a map: `prices.$*`
export const ANY_KEY = "$*";

export function isPosition(key: string): boolean {
  return POSITION.test(key);
}

/**
 * Gets the types of the elements of an array. Mongoose has several names for
 * them, which do not all carry the options the elements are declared with: for
 * `[{ type: Schema, access: "private" }]` only `$embeddedSchemaType` does.
 */
export function getElementTypes(type: SchemaTypeLike): SchemaTypeLike[] {
  return Array.from(
    new Set([type.embeddedSchemaType, type.$embeddedSchemaType, type.caster])
  ).filter((element): element is SchemaTypeLike => Boolean(element));
}

/**
 * Gets the types a value of a union can be of.
 */
export function getUnionTypes(type: SchemaTypeLike): SchemaTypeLike[] {
  return Array.isArray(type.schemaTypes) ? type.schemaTypes : [];
}
