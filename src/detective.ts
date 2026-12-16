import mongoose from "mongoose";
import { withDiscriminators } from "./aliases.js";
import {
  getElementTypes,
  getUnionTypes,
  isPosition,
  SchemaTypeLike,
} from "./schemaTypes.js";

/**
 * The models a populated path refers to. `isDynamic` tells that there can be
 * others, which depend on the document (`refPath`, a `ref` function).
 */
export type References = {
  modelNames: string[];
  isDynamic: boolean;
};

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
 * Gets the number of keys in the longest path or virtual of a schema.
 */
function getDepth(schema: mongoose.Schema): number {
  return [
    ...Object.keys(schema.paths),
    ...Object.keys(schema.virtuals),
  ].reduce((depth, name) => Math.max(depth, name.split(".").length), 0);
}

/**
 * Gets the models a populated path refers to. There is none when the path is
 * not a reference, and there can be several: a path can be declared in more
 * than one discriminator, with different models.
 *
 * Every way mongoose can read the path is followed, into subdocuments, the
 * elements of arrays with and without a position (`lines.0.product`), the
 * values of maps and the discriminators of the model and of its paths. A
 * reference that is missed here is populated without the `contextFilter` of
 * its model.
 */
export function detective(
  model: mongoose.Model<unknown>,
  path: string
): References {
  const keys = path.split(".");
  const modelNames = new Set<string>();
  let isDynamic = false;

  // What is left to look at, with the index of the first key below it. The
  // path comes from the request and a schema can contain itself: without
  // `seen`, each key could multiply the work by the number of discriminators.
  type Step =
    | { index: number; schema: mongoose.Schema }
    | { index: number; type: SchemaTypeLike };

  const steps: Step[] = [];
  const seen = new Map<unknown, Set<number>>();
  const depths = new Map<mongoose.Schema, number>();

  const isNew = (value: unknown, index: number) => {
    const indexes = seen.get(value) ?? new Set<number>();

    if (indexes.has(index)) {
      return false;
    }

    seen.set(value, indexes.add(index));

    return true;
  };

  const followSchema = (value: unknown, index: number) => {
    for (const schema of withDiscriminators(value)) {
      if (isNew(schema, index)) {
        steps.push({ schema, index });
      }
    }
  };

  const followType = (type: SchemaTypeLike | undefined, index: number) => {
    if (type && isNew(type, index)) {
      steps.push({ type, index });
    }
  };

  const addReference = (options: SchemaTypeLike["options"]) => {
    if (options?.refPath != null) {
      isDynamic = true;
    } else if (options?.ref != null) {
      const modelName = toModelName(options.ref);

      if (modelName) {
        modelNames.add(modelName);
      } else {
        isDynamic = true;
      }
    }
  };

  for (const { schema } of [
    model,
    ...Object.values(model.discriminators ?? {}),
  ]) {
    followSchema(schema, 0);
  }

  for (let step = steps.pop(); step; step = steps.pop()) {
    const { index } = step;

    if ("schema" in step) {
      const { schema } = step;
      const depth = depths.get(schema) ?? getDepth(schema);

      depths.set(schema, depth);

      const last = Math.min(keys.length, index + depth);

      for (let end = index + 1; end <= last; end++) {
        const name = keys.slice(index, end).join(".");

        if (Object.prototype.hasOwnProperty.call(schema.paths, name)) {
          followType(schema.paths[name] as unknown as SchemaTypeLike, end);
        }

        // A populate virtual is not a path of the schema, it names its model
        // in its own options
        if (
          Object.prototype.hasOwnProperty.call(schema.virtuals, name) &&
          keys.slice(end).every(isPosition)
        ) {
          addReference(
            (schema.virtuals as Record<string, SchemaTypeLike>)[name].options
          );
        }
      }

      continue;
    }

    const { type } = step;

    if (index === keys.length) {
      addReference(type.options);
    } else if (type.$isSchemaMap) {
      followType(type.$__schemaType, index + 1);
    } else if (type.schema) {
      followSchema(type.schema, index);
    }

    for (const element of getElementTypes(type)) {
      followType(element, index);

      if (index < keys.length && isPosition(keys[index])) {
        followType(element, index + 1);
      }
    }

    for (const member of getUnionTypes(type)) {
      followType(member, index);
    }
  }

  return { modelNames: Array.from(modelNames), isDynamic };
}
