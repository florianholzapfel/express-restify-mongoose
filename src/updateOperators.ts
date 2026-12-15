import isPlainObject from "lodash.isplainobject";
import { Filter } from "./resource_filter.js";
import { Access, FilteredKeys, UpdateOperator } from "./types";

/**
 * The update operators a PATCH request may use when the `updateOperators`
 * option lists them. Every operator is handled on its own below: what a
 * request may write, and what it may learn, depends on the shape of the
 * operator. An operator that is not handled here must not reach the database,
 * `$rename` for one moves an excluded field to a key that is read.
 */
export const supportedUpdateOperators: readonly UpdateOperator[] = [
  "$set",
  "$unset",
  "$inc",
  "$push",
  "$addToSet",
  "$pull",
];

export const INVALID_UPDATE_OPERATORS = "invalid_update_operators";

type Scope = {
  access: Access;
  modelName: string;
  filteredKeys?: FilteredKeys | undefined;
};

type Update = Partial<Record<UpdateOperator, Record<string, unknown>>>;

function invalid() {
  return new Error(INVALID_UPDATE_OPERATORS);
}

function isPrimitive(value: unknown) {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  );
}

/**
 * Validates the `updateOperators` option.
 */
export function getUpdateOperators(operators: unknown): Set<UpdateOperator> {
  if (!Array.isArray(operators)) {
    throw new TypeError(
      "express-restify-mongoose: the updateOperators option must be an array"
    );
  }

  for (const operator of operators) {
    if (!supportedUpdateOperators.includes(operator)) {
      throw new TypeError(
        `express-restify-mongoose: unknown operator "${operator}" in the updateOperators option, expected one of ${supportedUpdateOperators.join(
          ", "
        )}`
      );
    }
  }

  return new Set<UpdateOperator>(operators);
}

/**
 * Tells whether a request body is written with update operators.
 */
export function hasUpdateOperators(body: unknown) {
  return (
    isPlainObject(body) &&
    Object.keys(body as Record<string, unknown>).some((key) =>
      key.startsWith("$")
    )
  );
}

/**
 * A path of an update: keys separated by dots. The only keys that may start
 * with `$` are the positional operators. `__proto__` is no key of a
 * document, and assigning it to an object sets its prototype.
 */
function isUpdatePath(path: string) {
  return (
    path.length > 0 &&
    path
      .split(".")
      .every(
        (key) =>
          key.length > 0 &&
          key !== "__proto__" &&
          /^([^$].*|\$(\[.*\])?)$/.test(key)
      )
  );
}

/**
 * The values `$push` and `$addToSet` add: one value, or those of `$each`.
 * The other modifiers are not accepted, `$sort` orders by a key of the
 * client's choosing.
 */
function getAddedValues(value: unknown): { each: boolean; values: unknown[] } {
  if (!hasUpdateOperators(value)) {
    return { each: false, values: [value] };
  }

  const modifiers = value as Record<string, unknown>;

  if (Object.keys(modifiers).length !== 1 || !Array.isArray(modifiers.$each)) {
    throw invalid();
  }

  return { each: true, values: modifiers.$each };
}

/**
 * Checks the condition of a `$pull`. It is a query on the elements of the
 * array, and the response tells which elements matched. Accepted are a
 * value, a list of values with `$in`, and the keys of an element compared to
 * a value; none of the other query operators.
 */
function checkPullCondition(
  condition: unknown,
  isExcluded: (key: string) => boolean
) {
  if (isPrimitive(condition)) {
    return;
  }

  if (!isPlainObject(condition)) {
    throw invalid();
  }

  const entries = Object.entries(condition as Record<string, unknown>);

  if (entries.some(([key]) => key.startsWith("$"))) {
    const [[key, values]] = entries;

    if (
      entries.length !== 1 ||
      key !== "$in" ||
      !Array.isArray(values) ||
      !values.every(isPrimitive)
    ) {
      throw invalid();
    }

    return;
  }

  for (const [key, value] of entries) {
    // Unlike a key that is written, a key of a condition can not be left
    // out: the condition would match more elements
    if (!isUpdatePath(key) || !isPrimitive(value) || isExcluded(key)) {
      throw invalid();
    }
  }
}

/**
 * Builds the update of a request body that is written with update
 * operators. Throws when the body is not one this library passes on.
 *
 * Paths that write an excluded key are left out, as the keys of a body
 * without operators are. `reserved` are top-level keys no request may write.
 */
export function buildOperatorUpdate(
  body: Record<string, unknown>,
  options: {
    allowed: Set<UpdateOperator>;
    filter: Filter;
    scope: Scope;
    reserved: string[];
    // What a body without operators goes through
    prepareSet: (body: Record<string, unknown>) => Record<string, unknown>;
  }
): Update {
  const { allowed, filter, scope, reserved } = options;
  const update: Update = {};

  const isReserved = (path: string) => reserved.includes(path.split(".")[0]);

  for (const [key, value] of Object.entries(body)) {
    const operator = key as UpdateOperator;

    // Also a key that is no operator: a body is either a document or an
    // update, which of the two a mix of both is meant to be is not known
    if (!allowed.has(operator) || !isPlainObject(value)) {
      throw invalid();
    }

    const paths = value as Record<string, unknown>;

    if (operator === "$set") {
      update.$set = options.prepareSet(paths);
      continue;
    }

    const result: Record<string, unknown> = {};

    for (const [path, operand] of Object.entries(paths)) {
      if (!isUpdatePath(path)) {
        throw invalid();
      }

      if (isReserved(path)) {
        continue;
      }

      if (operator === "$unset" || operator === "$inc") {
        if (operator === "$inc" && typeof operand !== "number") {
          throw invalid();
        }

        // A parent of an excluded key as well: removing it removes the key
        if (!filter.isPathExcluded(path, scope)) {
          result[path] = operator === "$unset" ? "" : operand;
        }

        continue;
      }

      // $addToSet compares the elements as they are stored, with their
      // excluded keys: whether a value is added tells what these hold
      if (operator === "$addToSet" && filter.isPathExcluded(path, scope)) {
        getAddedValues(operand);

        continue;
      }

      if (filter.isPathExcluded(path, { ...scope, parents: false })) {
        continue;
      }

      if (operator === "$pull") {
        checkPullCondition(operand, (key) =>
          filter.isPathExcluded(`${path}.${key}`, scope)
        );

        result[path] = operand;

        continue;
      }

      // $push and $addToSet
      const { each, values } = getAddedValues(operand);

      filter.filterWrittenValue(values, scope, path);

      result[path] = each ? { $each: values } : values[0];
    }

    if (Object.keys(result).length > 0) {
      update[operator] = result;
    }
  }

  return update;
}
