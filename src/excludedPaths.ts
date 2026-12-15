/**
 * Finds references to excluded (private / protected) paths in client-supplied
 * query input. Filtering or sorting on a path discloses its value just as
 * reading it does: the client observes which documents match, or how they are
 * ordered. See GHSA-xp96-5gg4-rm9h and GHSA-47jr-3pqf-jj96.
 */
export type IsExcluded = (
  path: string,
  options?: { parents?: boolean }
) => boolean;

// Operators that test the shape of a value or its elements, they do not
// compare the value as a whole.
const STRUCTURAL_OPERATORS = new Set(["$elemMatch", "$exists", "$size"]);

// System variables that hold the whole document, they reach every field
// without naming it.
const DOCUMENT_VARIABLES = new Set(["ROOT", "CURRENT"]);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Tells whether an aggregation expression (the value of `$expr`) reads an
 * excluded path.
 */
function expressionReferencesExcluded(
  value: unknown,
  isExcluded: IsExcluded
): boolean {
  if (typeof value === "string") {
    if (value.startsWith("$$")) {
      const [name, ...path] = value.substring(2).split(".");

      if (!DOCUMENT_VARIABLES.has(name)) {
        // A user variable ($$this, $$value, ...) is bound by an expression
        // that is checked on its own.
        return false;
      }

      return path.length === 0 || isExcluded(path.join("."));
    }

    return value.startsWith("$") && isExcluded(value.substring(1));
  }

  if (Array.isArray(value)) {
    return value.some((item) => expressionReferencesExcluded(item, isExcluded));
  }

  if (!isObject(value)) {
    return false;
  }

  return Object.entries(value).some(
    ([key, item]) =>
      // $getField reads the current document by default and its field name
      // can be computed, so the path it reads can not be told from the input.
      key === "$getField" || expressionReferencesExcluded(item, isExcluded)
  );
}

function isStructuralCondition(value: unknown): boolean {
  if (!isObject(value) || Array.isArray(value)) {
    return false;
  }

  const entries = Object.entries(value);

  return (
    entries.length > 0 &&
    entries.every(
      ([key, item]) =>
        STRUCTURAL_OPERATORS.has(key) ||
        (key === "$not" && isStructuralCondition(item))
    )
  );
}

/**
 * Tells whether a query filter (`query`, `populate.match`) reads an excluded
 * path, at any depth ($and, $or, $nor, $not, $elemMatch, $all, $expr, ...).
 *
 * `isTextExcluded` tells whether a `$text` condition would search an excluded
 * path: it names none, the paths are those of the text index.
 */
export function filterReferencesExcluded(
  value: unknown,
  isExcluded: IsExcluded,
  isTextExcluded: () => boolean,
  prefix = ""
): boolean {
  if (Array.isArray(value)) {
    return value.some((item) =>
      filterReferencesExcluded(item, isExcluded, isTextExcluded, prefix)
    );
  }

  if (!isObject(value)) {
    return false;
  }

  return Object.entries(value).some(([key, item]) => {
    if (key === "$expr") {
      return expressionReferencesExcluded(item, isExcluded);
    }

    if (key === "$jsonSchema") {
      // Names the paths it tests as nested `properties`, which are not told
      // apart from other keywords here.
      return true;
    }

    if (key === "$text" && isTextExcluded()) {
      return true;
    }

    if (key.startsWith("$")) {
      return filterReferencesExcluded(item, isExcluded, isTextExcluded, prefix);
    }

    const path = prefix ? `${prefix}.${key}` : key;

    if (isExcluded(path, { parents: false })) {
      return true;
    }

    // The parent of an excluded path: comparing its whole value compares the
    // excluded path too. Conditions on its elements are checked by the walk,
    // `{ purchases: { $elemMatch: { item } } }` only reads `purchases.item`.
    if (isExcluded(path) && !isStructuralCondition(item)) {
      return true;
    }

    return filterReferencesExcluded(item, isExcluded, isTextExcluded, path);
  });
}

/**
 * Tells whether a sort (`"name -age"` or `{ name: 1, age: -1 }`) orders by an
 * excluded path.
 */
export function sortReferencesExcluded(
  value: unknown,
  isExcluded: IsExcluded
): boolean {
  if (typeof value === "string") {
    return value
      .split(/\s+/)
      .filter(Boolean)
      .some((key) => isExcluded(key.replace(/^[-+]/, "")));
  }

  if (!isObject(value)) {
    return false;
  }

  return Object.keys(value).some((key) => isExcluded(key));
}
