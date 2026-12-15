import type mongoose from "mongoose";

type ModelLike = mongoose.Model<unknown>;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Lists the models whose documents are stored in the collection of a model,
 * the model included: its base model, its discriminators and theirs, and any
 * other model of the connection that uses the same collection.
 */
function getModelsOfCollection(model: ModelLike): ModelLike[] {
  const models = new Set<ModelLike>([
    model,
    ...Object.values(model.discriminators ?? {}),
  ]);

  const name = model.collection?.name;

  for (const other of Object.values(model.db?.models ?? {})) {
    if (name !== undefined && other.collection?.name === name) {
      models.add(other as ModelLike);
    }
  }

  return Array.from(models);
}

/**
 * Gets the paths the text index of the collection of a model covers, `$**`
 * for all of them, or undefined when no schema declares a text index.
 *
 * A `$text` condition does not name the fields it searches, they are those of
 * the index. A collection has one text index at most, but which of several
 * declarations MongoDB has accepted is not known: the paths are those of all.
 *
 * An index that only exists in the database is not known here.
 */
export function getTextIndexPaths(model: ModelLike): string[] | undefined {
  const paths = new Set<string>();

  for (const { schema } of getModelsOfCollection(model)) {
    for (const [keys, options] of schema.indexes() as unknown[][]) {
      if (!isObject(keys)) {
        continue;
      }

      const text = Object.keys(keys).filter((path) => keys[path] === "text");

      if (text.length === 0) {
        continue;
      }

      // MongoDB adds the fields that only have a weight to the index
      const weights = isObject(options) ? options.weights : undefined;

      for (const path of [
        ...text,
        ...(isObject(weights) ? Object.keys(weights) : []),
      ]) {
        paths.add(path);
      }
    }
  }

  return paths.size > 0 ? Array.from(paths) : undefined;
}
