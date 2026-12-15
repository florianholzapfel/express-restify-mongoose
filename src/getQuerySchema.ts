import { z } from "zod";

// MongoDB operators that evaluate arbitrary server-side JavaScript. They have no
// legitimate use in a client-supplied REST query and enable remote code
// execution and denial of service (CWE-94 / CWE-943). We reject them wherever
// they appear in untrusted query input. See GHSA-5r4m-2pw8-7gvw.
//
// $expr is intentionally not blocked (it enables legitimate in-document field
// comparisons and cannot itself run JavaScript); the recursive walk below still
// rejects a $function/$accumulator nested inside an $expr.
const BLOCKED_OPERATORS = new Set(["$where", "$function", "$accumulator"]);

// Every operator that matches a value against a client-supplied regular
// expression, rejected when `allowRegex` is false. `$regex` and `$options` are
// the query operator, `$regexMatch`, `$regexFind` and `$regexFindAll` are its
// aggregation counterparts and reach the query through `$expr`. `$jsonSchema`
// matches with its `pattern` and `patternProperties` keywords, which are not
// told apart from property names here, so it is rejected as a whole. See
// GHSA-m89w-gwqp-frr8.
const REGEX_OPERATORS = new Set([
  "$regex",
  "$options",
  "$regexMatch",
  "$regexFind",
  "$regexFindAll",
  "$jsonSchema",
]);

/**
 * Recursively rejects server-side JavaScript operators in untrusted query
 * input. Also enforces `allowRegex` structurally (on the parsed object) so it
 * cannot be bypassed by sending the query as nested/bracketed parameters
 * instead of a JSON string.
 */
function assertQueryIsSafe(
  value: unknown,
  { allowRegex }: { allowRegex: boolean }
): void {
  if (Array.isArray(value)) {
    for (const item of value) {
      assertQueryIsSafe(item, { allowRegex });
    }

    return;
  }

  if (value === null || typeof value !== "object") {
    return;
  }

  for (const key of Object.keys(value)) {
    if (BLOCKED_OPERATORS.has(key)) {
      throw new Error("operator_not_allowed");
    }

    if (!allowRegex && REGEX_OPERATORS.has(key)) {
      throw new Error("regex_not_allowed");
    }

    assertQueryIsSafe((value as Record<string, unknown>)[key], { allowRegex });
  }
}

// The relevance of a document for the `$text` condition of the query, the
// one value of `select` and `sort` that is no number or direction. Nothing
// else is accepted in its place: MongoDB evaluates other objects and strings
// in a projection as expressions.
const TextScoreSchema = z.object({ $meta: z.literal("textScore") }).strict();

export type TextScore = z.infer<typeof TextScoreSchema>;

const SelectSchema = z.preprocess((value) => {
  const fieldToRecord = (field: string) => {
    if (field.startsWith("-")) {
      return [field.substring(1), 0];
    }

    return [field, 1];
  };

  if (typeof value === "string") {
    if (value.startsWith("{")) {
      return JSON.parse(value);
    }

    return Object.fromEntries(
      value.split(",").filter(Boolean).map(fieldToRecord)
    );
  }

  if (Array.isArray(value)) {
    return Object.fromEntries(value.map(fieldToRecord));
  }

  return value;
}, z.record(z.string(), z.union([z.number().min(0).max(1), TextScoreSchema])));

const SortSchema = z.preprocess((value) => {
  if (typeof value === "string" && value.startsWith("{")) {
    return JSON.parse(value);
  }

  return value;
}, z.union([z.string(), z.record(z.string(), z.enum(["asc", "desc", "ascending", "descending", "-1", "1"])), z.record(z.string(), z.number().min(-1).max(1))]));

// The sort of the query itself can order by the text score as well, next to
// directions. The sort of a populate can not: its query has no `$text`.
const QuerySortSchema = z.union([
  SortSchema,
  z.preprocess((value) => {
    if (typeof value === "string" && value.startsWith("{")) {
      return JSON.parse(value);
    }

    return value;
  }, z.record(z.string(), z.union([z.enum(["asc", "desc", "ascending", "descending", "-1", "1"]), z.number().min(-1).max(1), TextScoreSchema]))),
]);

// Only whole numbers from zero up are accepted. The MongoDB driver reads a
// negative limit as "one batch of that many documents", so `limit=-50` is not
// greater than the `limit` option and still returns 50 documents. See
// GHSA-c28p-xg8h-3g4w.
const LimitSkipSchema = z.preprocess((value) => {
  if (typeof value !== "string") {
    return value;
  }

  return Number(value);
}, z.number().int().min(0));

// Query options mongoose applies to the populate query. Only ordering and
// paging are accepted: mongoose calls the query method named after every other
// key, and `projection`, `select` and `populate` there change what the
// populated documents contain without the resource filter seeing it. A
// projection value such as "$password" is evaluated by MongoDB and copies the
// field under a key that is not excluded. See GHSA-4qm6-pvqq-hc85.
const PopulateQueryOptionsSchema = z
  .object({
    sort: SortSchema.optional(),
    limit: LimitSkipSchema.optional(),
    skip: LimitSkipSchema.optional(),
  })
  .strict();

// How many levels a populate can nest. Each level is a query of its own, and
// without a bound the length of the URL is the only one.
const MAX_POPULATE_DEPTH = 10;

function getPopulateDepth(populate: { populate?: unknown } | undefined) {
  let depth = 0;

  for (
    let level = populate;
    typeof level === "object" && level !== null;
    level = level.populate as { populate?: unknown } | undefined
  ) {
    depth++;
  }

  return depth;
}

type PopulateOptions = {
  path: string;
  match?: Record<string, unknown> | undefined;
  options?: z.infer<typeof PopulateQueryOptionsSchema> | undefined;
  select?: string | undefined;
  populate?: PopulateOptions | undefined;
  strictPopulate: boolean;
};

const PopulateOptionsSchema: z.ZodType<PopulateOptions> = z.object({
  path: z.string(),
  match: z.record(z.string(), z.unknown()).optional(),
  options: PopulateQueryOptionsSchema.optional(),
  select: z.string().optional(),
  // A nested populate is a populate too: it is parsed with this schema, so
  // that its options are restricted the same way at every level
  populate: z.lazy(() => PopulateOptionsSchema).optional(),
  // Configure populate query to not use strict populate to maintain
  // behavior from Mongoose previous to v6 (unless already configured)
  strictPopulate: z.boolean().optional().default(false),
});

const PopulateSchema = z.preprocess((value) => {
  if (typeof value === "string") {
    if (value.startsWith("{")) {
      return JSON.parse(`[${value}]`);
    }

    if (value.startsWith("[")) {
      return JSON.parse(value);
    }

    return value;
  }

  return Array.isArray(value) ? value : [value];
}, z.union([z.string(), z.array(PopulateOptionsSchema)]));

export function getQueryOptionsSchema({ allowRegex }: { allowRegex: boolean }) {
  const QuerySchema = z
    .preprocess((value) => {
      const query = typeof value === "string" ? JSON.parse(value) : value;

      assertQueryIsSafe(query, { allowRegex });

      return query;
    }, z.record(z.string(), z.unknown()))
    .transform((value) => {
      return Object.fromEntries(
        Object.entries(value).map(([key, value]) => {
          if (Array.isArray(value) && !key.startsWith("$")) {
            return [key, { $in: value }];
          }

          return [key, value];
        })
      );
    });

  return z
    .object({
      query: QuerySchema.optional(),
      populate: PopulateSchema.optional(),
      select: SelectSchema.optional(),
      sort: QuerySortSchema.optional(),
      limit: LimitSkipSchema.optional(),
      skip: LimitSkipSchema.optional(),
      distinct: z.string().optional(),
    })
    .superRefine((value, ctx) => {
      // `populate.match` (and nested populate) accept arbitrary query objects,
      // so they are a second injection channel that must be guarded like `query`.
      if (value.populate === undefined || typeof value.populate === "string") {
        return;
      }

      if (
        value.populate.some(
          (populate) => getPopulateDepth(populate) > MAX_POPULATE_DEPTH
        )
      ) {
        ctx.addIssue({
          code: "custom",
          message: "populate_too_deep",
        });
      }

      try {
        assertQueryIsSafe(value.populate, { allowRegex });
      } catch {
        ctx.addIssue({
          code: "custom",
          message: "operator_not_allowed",
        });
      }
    })
    .transform((value) => {
      if (typeof value.populate === "undefined") {
        return value;
      }

      const populate =
        typeof value.populate === "string"
          ? value.populate
              .split(",")
              .filter(Boolean)
              .map<z.infer<typeof PopulateOptionsSchema>>((field) => {
                const pop: z.infer<typeof PopulateOptionsSchema> = {
                  path: field,
                  strictPopulate: false,
                };

                if (!value.select) {
                  return pop;
                }

                for (const [k, v] of Object.entries(value.select)) {
                  if (k.startsWith(`${field}.`)) {
                    if (pop.select) {
                      pop.select += " ";
                    } else {
                      pop.select = "";
                    }

                    if (v === 0) {
                      pop.select += "-";
                    }

                    pop.select += k.substring(field.length + 1);

                    delete value.select[k];
                  }
                }

                // If other specific fields are selected, add the populated
                // field. The text score is no field: with nothing else
                // selected, the documents are returned whole.
                if (
                  Object.values(value.select).some(
                    (v) => typeof v === "number"
                  ) &&
                  !value.select[field]
                ) {
                  value.select[field] = 1;
                }

                return pop;
              })
          : value.populate;

      return {
        ...value,
        populate,
      };
    })
    .transform((value) => {
      if (
        !value.populate ||
        (Array.isArray(value.populate) && value.populate.length === 0)
      ) {
        delete value.populate;
      }

      if (!value.select || Object.keys(value.select).length === 0) {
        delete value.select;
      }

      return value;
    });
}

export type QueryOptions = z.infer<ReturnType<typeof getQueryOptionsSchema>>;
