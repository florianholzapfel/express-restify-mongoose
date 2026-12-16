import { ANY_KEY } from "./schemaTypes.js";

/**
 * Removes the key at a path from an object, looking into the elements of
 * arrays on the way: `purchases.number` removes the number of every purchase,
 * and `prices.$*.cost` the cost of every value of a map.
 */
export function weedout(obj: Record<string, unknown>, path: string) {
  const keys = path.split(".");

  for (let i = 0, length = keys.length; i < length; i++) {
    if (Array.isArray(obj)) {
      // The rest of the path, from the key the array was reached at, applies
      // to every element
      const rest = keys.slice(i).join(".");

      for (let j = 0; j < obj.length; j++) {
        weedout(obj[j], rest);
      }

      return;
    }

    if (keys[i] === ANY_KEY) {
      const rest = keys.slice(i + 1).join(".");

      // A document that is not lean has a Map, a lean one an object
      if ((obj as unknown) instanceof Map) {
        const map = obj as unknown as Map<string, Record<string, unknown>>;

        if (rest) {
          map.forEach((value) => weedout(value, rest));
        } else {
          map.clear();
        }
      } else if (obj && typeof obj === "object") {
        for (const key of Object.keys(obj)) {
          if (rest) {
            weedout(obj[key] as Record<string, unknown>, rest);
          } else {
            delete obj[key];
          }
        }
      }

      return;
    }

    if (
      !obj ||
      typeof obj !== "object" ||
      typeof obj[keys[i]] === "undefined"
    ) {
      return;
    }

    if (i < keys.length - 1) {
      // @ts-expect-error this is fine 🐶🔥
      obj = obj[keys[i]];
    } else {
      delete obj[keys[i]];
    }
  }

  return obj;
}
