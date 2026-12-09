/**
 * Removes the key at a path from an object, looking into the elements of
 * arrays on the way: `purchases.number` removes the number of every purchase.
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
