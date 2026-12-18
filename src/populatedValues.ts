import { ModelReference } from "./resource_filter.js";
import { ANY_KEY, isPosition } from "./schemaTypes.js";

/**
 * Marks a populated path the request excluded `_id` from, where it is read
 * all the same: see getApplyPopulateContext. It is removed from the documents
 * before they are sent.
 */
export const WITHOUT_ID = Symbol("withoutId");

type PopulatedPath = {
  path: string;
  model?: string | undefined;
  populate?: unknown;
  withoutId: boolean;
};

/**
 * Tells whether the documents populated at a path can be of a model that is
 * not known: a reference without a model and without a path to look it up
 * with.
 */
export function isUnknownModel(references: ModelReference[]) {
  return references.some(
    (reference) => !reference.model && !reference.modelName && !reference.within
  );
}

/**
 * Lists the paths of a populate, which mongoose takes as `"a b"`, as
 * `{ path: "a b", populate }` or as an array of those.
 */
export function normalizePopulate(populate: unknown): PopulatedPath[] {
  if (typeof populate === "string") {
    return populate
      .split(/\s+/)
      .filter(Boolean)
      .map((path) => ({ path, withoutId: false }));
  }

  if (Array.isArray(populate)) {
    return populate.flatMap(normalizePopulate);
  }

  if (typeof populate !== "object" || populate === null) {
    return [];
  }

  const item = populate as Record<string | symbol, unknown>;

  return normalizePopulate(item.path).map(({ path }) => ({
    path,
    model: typeof item.model === "string" ? item.model : undefined,
    populate: item.populate,
    withoutId: item[WITHOUT_ID] === true,
  }));
}

/**
 * Gets the values at a path, looking into the elements of arrays on the way:
 * `purchases.item` yields the item of every purchase. So does
 * `purchases.0.item`: the position is not looked at, it may as well be the key
 * of a map in the array.
 */
export function getValues(item: unknown, path: string): unknown[] {
  const values = new Set<unknown>();

  const collect = (value: unknown, keys: string[]) => {
    if (value === undefined || value === null) {
      return;
    }

    if (keys.length === 0) {
      values.add(value);
      return;
    }

    if (typeof value !== "object") {
      return;
    }

    const [key, ...rest] = keys;

    if (Array.isArray(value)) {
      for (const element of value) {
        collect(element, keys);

        if (isPosition(key)) {
          collect(element, rest);
        }
      }

      return;
    }

    const entries =
      value instanceof Map
        ? Object.fromEntries(value)
        : (value as Record<string, unknown>);

    if (key === ANY_KEY) {
      Object.values(entries).forEach((entry) => collect(entry, rest));
    } else {
      collect(entries[key], rest);
    }
  };

  collect(item, path.split("."));

  return Array.from(values);
}
