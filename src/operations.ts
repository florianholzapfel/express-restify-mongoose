import { Request, RequestHandler } from "express";
import { STATUS_CODES } from "http";
import isPlainObject from "lodash.isplainobject";
import mongoose from "mongoose";
import { withoutShadowingAliases } from "./aliasedFields.js";
import { getApplyContextFilter } from "./applyContextFilter.js";
import { getBuildQuery } from "./buildQuery.js";
import { getErrorHandler } from "./errorHandler.js";
import { moredots } from "./moredots.js";
import { getApplyPopulateContext } from "./populateContext.js";
import { Filter, Scope } from "./resource_filter.js";
import { getElementTypes, SchemaTypeLike } from "./schemaTypes.js";
import { CreateError, FilteredKeys, Options } from "./types";
import {
  buildOperatorUpdate,
  getUpdateOperators,
  hasUpdateOperators,
  INVALID_UPDATE_OPERATORS,
} from "./updateOperators.js";

export function operations(
  model: mongoose.Model<unknown>,
  options: Pick<
    Options,
    | "bulkCreateErrors"
    | "contextFilter"
    | "findOneAndRemove"
    | "findOneAndUpdate"
    | "idProperty"
    | "lean"
    | "limit"
    | "maxTimeMS"
    | "onError"
    | "optimisticConcurrency"
    | "readPreference"
    | "runValidators"
    | "totalCountHeader"
    | "upsert"
    | "updateDeep"
    | "updateOperators"
  >,
  filter: Filter,
  filteredKeys?: FilteredKeys
) {
  const buildQuery = getBuildQuery(options);
  const errorHandler = getErrorHandler(options);
  const applyContextFilter = getApplyContextFilter(options);
  const applyPopulateContext = getApplyPopulateContext(filter, model.modelName);
  const updateOperators = getUpdateOperators(options.updateOperators);

  function findById(filteredContext: mongoose.Model<unknown>, id: unknown) {
    const query = filteredContext.findOne().and([
      {
        [options.idProperty]: id,
      },
    ]);

    // Kept by the update or delete the query is turned into
    return options.maxTimeMS ? query.maxTimeMS(options.maxTimeMS) : query;
  }

  /**
   * A filter hands back the model or a query of it, both count. The types of
   * their `countDocuments` can not be called as a union with mongoose 9.
   */
  function countDocuments(
    filteredContext: mongoose.Model<unknown> | mongoose.Query<unknown, unknown>
  ) {
    return (filteredContext as mongoose.Model<unknown>).countDocuments();
  }

  /**
   * What the keys a request may read and write depend on. The model of the
   * request is not the served one when `modelFactory` picks another.
   */
  function getScope(req: Request): Scope {
    return {
      access: req.access,
      modelName: model.modelName,
      filteredKeys,
      model: req.erm.model,
    };
  }

  function isDistinctExcluded(req: Request) {
    if (!req.erm.query?.distinct) {
      return false;
    }

    return filter.isPathExcluded(req.erm.query.distinct, getScope(req));
  }

  /**
   * distinct replaces the operation of the query it is applied to, it is only
   * meant for getItems and getItem, where isDistinctExcluded guards it.
   */
  function withoutDistinct(req: Request) {
    return req.erm.query && { ...req.erm.query, distinct: undefined };
  }

  /**
   * Rejects query options that filter or sort by a key the request may not
   * read, see Filter.isQueryExcluded, then restricts what the request
   * populates, see getApplyPopulateContext. In this order: the conditions of
   * a `contextFilter` may use keys the request can not read.
   */
  function guarded(handler: RequestHandler): RequestHandler {
    return function (req, res, next) {
      if (filter.isQueryExcluded(req.erm.query, getScope(req))) {
        return errorHandler(
          new Error("excluded_field_in_query"),
          req,
          res,
          next
        );
      }

      if (!req.erm.query?.populate) {
        return handler(req, res, next);
      }

      applyPopulateContext(req)
        .then(() => handler(req, res, next))
        .catch((err) => errorHandler(err, req, res, next));
    };
  }

  const getItems: RequestHandler = function (req, res, next) {
    const contextModel = req.erm.model;
    if (!contextModel) {
      return errorHandler(new Error("Model is undefined."), req, res, next);
    }

    if (isDistinctExcluded(req)) {
      req.erm.result = [];
      req.erm.statusCode = 200;
      return next();
    }

    applyContextFilter(contextModel, req, res, next, (filteredContext) => {
      buildQuery<Record<string, unknown>[]>(
        filteredContext.find(),
        req.erm.query
      )
        .then((items) => {
          req.erm.result = items;
          req.erm.statusCode = 200;

          if (req.erm.query?.distinct) {
            return next();
          }

          // Decided once per request, the output handler reads the result
          const totalCountHeader =
            typeof options.totalCountHeader === "function"
              ? options.totalCountHeader(req)
              : options.totalCountHeader;

          if (totalCountHeader) {
            if (typeof options.totalCountHeader === "function") {
              req.erm.totalCountHeader =
                typeof totalCountHeader === "string"
                  ? totalCountHeader
                  : "X-Total-Count";
            }

            applyContextFilter(
              contextModel,
              req,
              res,
              next,
              (countFilteredContext) => {
                buildQuery<number>(countDocuments(countFilteredContext), {
                  ...req.erm.query,
                  skip: 0,
                  limit: 0,
                })
                  .then((count) => {
                    req.erm.totalCount = count;
                    next();
                  })
                  .catch((err) => errorHandler(err, req, res, next));
              }
            );
          } else {
            next();
          }
        })
        .catch((err) => errorHandler(err, req, res, next));
    });
  };

  const getCount: RequestHandler = function (req, res, next) {
    const contextModel = req.erm.model;
    if (!contextModel) {
      return errorHandler(new Error("Model is undefined."), req, res, next);
    }

    applyContextFilter(contextModel, req, res, next, (filteredContext) => {
      buildQuery(countDocuments(filteredContext), withoutDistinct(req))
        .then((count) => {
          req.erm.result = { count: count };
          req.erm.statusCode = 200;

          next();
        })
        .catch((err) => errorHandler(err, req, res, next));
    });
  };

  const getShallow: RequestHandler = function (req, res, next) {
    const contextModel = req.erm.model;
    if (!contextModel) {
      return errorHandler(new Error("Model is undefined."), req, res, next);
    }

    applyContextFilter(contextModel, req, res, next, (filteredContext) => {
      buildQuery<Record<string, unknown> | null>(
        // @ts-expect-error this is fine 🐶🔥
        findById(filteredContext, req.params.id),
        withoutDistinct(req)
      )
        .then((item) => {
          if (!item) {
            return errorHandler(new Error(STATUS_CODES[404]), req, res, next);
          }

          // With `lean: false` the item is a document. Its own enumerable
          // properties are its internals, which must not be assigned to.
          const shallow: Record<string, unknown> =
            typeof item.toObject === "function" ? item.toObject() : item;

          for (const prop of Object.keys(shallow)) {
            shallow[prop] =
              typeof shallow[prop] === "object" && prop !== "_id"
                ? true
                : shallow[prop];
          }

          req.erm.result = shallow;
          req.erm.statusCode = 200;

          next();
        })
        .catch((err) => errorHandler(err, req, res, next));
    });
  };

  const deleteItems: RequestHandler = function (req, res, next) {
    const contextModel = req.erm.model;
    if (!contextModel) {
      return errorHandler(new Error("Model is undefined."), req, res, next);
    }

    // A delete has no limit and no offset: MongoDB deletes every document
    // that matches, whatever the query says. Such a request is refused, it
    // would delete more than it asks for.
    if (req.erm.query?.limit || req.erm.query?.skip) {
      return errorHandler(
        new Error("limit_and_skip_not_allowed_in_delete"),
        req,
        res,
        next
      );
    }

    applyContextFilter(contextModel, req, res, next, (filteredContext) => {
      buildQuery(filteredContext.deleteMany(), withoutDistinct(req))
        .then(() => {
          req.erm.statusCode = 204;

          next();
        })
        .catch((err) => errorHandler(err, req, res, next));
    });
  };

  const getItem: RequestHandler = function (req, res, next) {
    const contextModel = req.erm.model;
    if (!contextModel) {
      return errorHandler(new Error("Model is undefined."), req, res, next);
    }

    if (isDistinctExcluded(req)) {
      req.erm.result = [];
      req.erm.statusCode = 200;
      return next();
    }

    applyContextFilter(contextModel, req, res, next, (filteredContext) => {
      buildQuery<Record<string, unknown> | null>(
        // @ts-expect-error this is fine 🐶🔥
        findById(filteredContext, req.params.id),
        req.erm.query
      )
        .then((item) => {
          if (!item) {
            return errorHandler(new Error(STATUS_CODES[404]), req, res, next);
          }

          req.erm.result = item;
          req.erm.statusCode = 200;

          next();
        })
        .catch((err) => errorHandler(err, req, res, next));
    });
  };

  const deleteItem: RequestHandler = function (req, res, next) {
    const contextModel = req.erm.model;
    if (!contextModel) {
      return errorHandler(new Error("Model is undefined."), req, res, next);
    }

    if (options.findOneAndRemove) {
      applyContextFilter(contextModel, req, res, next, (filteredContext) => {
        // @ts-expect-error this is fine 🐶🔥
        findById(filteredContext, req.params.id)
          .findOneAndDelete() // switched to findOneAndDelete to add support for Mongoose 7 and 8
          .then((item) => {
            if (!item) {
              return errorHandler(new Error(STATUS_CODES[404]), req, res, next);
            }

            req.erm.statusCode = 204;

            next();
          })
          .catch((err: Error) => errorHandler(err, req, res, next));
      });
    } else {
      req.erm.document
        ?.deleteOne() // switched to deleteOne to add support for Mongoose 7 and 8
        .then(() => {
          req.erm.statusCode = 204;

          next();
        })
        .catch((err: Error) => errorHandler(err, req, res, next));
    }
  };

  const createObject: RequestHandler = function (req, res, next) {
    const contextModel = req.erm.model;
    if (!contextModel) {
      return errorHandler(new Error("Model is undefined."), req, res, next);
    }

    req.body = filter.filterBody(req.body || {}, {
      ...getScope(req),
      // @ts-expect-error this is fine 🐶🔥
      populate: req.erm.query?.populate,
    });

    const versionKey = contextModel.schema.options.versionKey;

    // The body is a document, or an array of documents to create
    for (const body of Array.isArray(req.body) ? req.body : [req.body]) {
      if (!isPlainObject(body)) {
        continue;
      }

      if (body._id === null) {
        delete body._id;
      }

      if (versionKey) {
        delete body[versionKey];
      }
    }

    req.body = withoutShadowingAliases(contextModel.schema, req.body);

    const create = async () => {
      if (!options.bulkCreateErrors || !Array.isArray(req.body)) {
        return contextModel.create(req.body);
      }

      // One item for each document of the body: what was created, or the error
      const items: unknown[] = await contextModel.create(req.body, {
        aggregateErrors: true,
      });
      const createErrors: CreateError[] = [];

      const created = items.filter((item, index) => {
        if (item instanceof contextModel) {
          return true;
        }

        createErrors.push({ index, error: item });

        return false;
      });

      req.erm.createErrors = createErrors;

      return created;
    };

    create()
      .then((item) => {
        // @ts-expect-error this is fine 🐶🔥
        return contextModel.populate(item, req.erm.query?.populate || []);
      })
      .then((item) => {
        req.erm.result = item as unknown as Record<string, unknown>;
        req.erm.statusCode = req.erm.createErrors?.length ? 207 : 201;

        next();
      })
      .catch((err) => errorHandler(err, req, res, next));
  };

  const modifyObject: RequestHandler = function (req, res, next) {
    const contextModel = req.erm.model;
    if (!contextModel) {
      return errorHandler(new Error("Model is undefined."), req, res, next);
    }

    const schema = contextModel.schema;
    const versionKey = schema.options.versionKey;
    // Read here: the version is removed from the body below, it is never
    // written. A null is a version that was not sent.
    const requestVersion: unknown =
      options.optimisticConcurrency &&
      schema.options.optimisticConcurrency &&
      versionKey &&
      isPlainObject(req.body)
        ? req.body[versionKey] ?? undefined
        : undefined;

    // The type of a path that holds one reference, or the type of the
    // elements of an array of references. Mongoose 6 names it ObjectID,
    // later versions ObjectId.
    function isReference(type: unknown) {
      const instance = (type as { instance?: unknown } | undefined)?.instance;

      return instance === "ObjectID" || instance === "ObjectId";
    }

    /**
     * Replaces the populated documents of a body by their `_id`, so that a
     * document read with `populate` can be sent back. Every key is looked up
     * by its full path: `favorites.purchase.item` is not the path `item`.
     */
    function depopulate(src: Record<string, unknown>, prefix = "") {
      const dst: Record<string, unknown> = {};

      for (const [key, value] of Object.entries(src)) {
        const path = contextModel?.schema.path(`${prefix}${key}`) as
          | SchemaTypeLike
          | undefined;
        const isReferenceArray =
          path !== undefined && getElementTypes(path).some(isReference);

        if (Array.isArray(value) && isReferenceArray) {
          // An array of references. Every element is kept: an id that is
          // sent next to a populated document is still part of the array.
          dst[key] = value.map((element: unknown) =>
            isPlainObject(element) ? element._id : element
          );
        } else if (isPlainObject(value)) {
          dst[key] =
            isReference(path) || isReferenceArray
              ? value._id
              : depopulate(value, `${prefix}${key}.`);
        } else {
          dst[key] = value;
        }

        if (typeof dst[key] === "undefined") {
          dst[key] = value;
        }
      }

      return dst;
    }

    // What the fields a request sets go through: those of a body without
    // operators, or of its $set
    function filterSet(body: Record<string, unknown>) {
      const filtered = filter.filterBody(body, {
        ...getScope(req),
        // @ts-expect-error this is fine 🐶🔥
        populate: req.erm.query?.populate,
        isUpdate: true,
      }) as Record<string, unknown>;

      delete filtered._id;

      if (versionKey) {
        delete filtered[versionKey];
      }

      return filtered;
    }

    function cleanSet(body: Record<string, unknown>) {
      const cleanBody = depopulate(withoutShadowingAliases(schema, body));

      return options.updateDeep ? moredots(cleanBody) : cleanBody;
    }

    let update: Record<string, unknown> | undefined;

    // Without the option a body is a document, as it has always been: keys
    // that start with $ are no paths of the schema and are not written
    if (updateOperators.size > 0 && hasUpdateOperators(req.body)) {
      // An operator can add to a value, a request with one is not
      // idempotent as PUT is. POST /Model/:id is deprecated.
      if (req.method !== "PATCH") {
        return errorHandler(
          new Error(INVALID_UPDATE_OPERATORS),
          req,
          res,
          next
        );
      }

      try {
        update = buildOperatorUpdate(req.body, {
          allowed: updateOperators,
          filter,
          scope: getScope(req),
          reserved: ["_id", ...(versionKey ? [versionKey] : [])],
          prepareSet: (body) => cleanSet(filterSet(body)),
        });
      } catch (err) {
        return errorHandler(err, req, res, next);
      }

      // What is written, as for a body without operators
      req.body = update;
    }

    let cleanBody: Record<string, unknown> = {};

    if (!update) {
      req.body = filterSet(req.body || {});
      cleanBody = cleanSet(req.body);
    }

    if (options.findOneAndUpdate) {
      applyContextFilter(contextModel, req, res, next, (filteredContext) => {
        // @ts-expect-error this is fine 🐶🔥
        findById(filteredContext, req.params.id)
          .findOneAndUpdate(
            {},
            update ?? {
              $set: cleanBody,
            },
            {
              returnDocument: "after",
              upsert: options.upsert,
              runValidators: options.runValidators,
            }
          )
          .exec()
          .then((item) => {
            // @ts-expect-error this is fine 🐶🔥
            return contextModel.populate(item, req.erm.query?.populate || []);
          })
          .then((item) => {
            if (!item) {
              return errorHandler(new Error(STATUS_CODES[404]), req, res, next);
            }

            req.erm.result = item as unknown as Record<string, unknown>;
            req.erm.statusCode = 200;

            next();
          })
          .catch((err) => errorHandler(err, req, res, next));
      });
    } else {
      for (const [key, value] of Object.entries(cleanBody)) {
        req.erm.document?.set(key, value);
      }

      const document = req.erm.document;

      // The version of the request is compared with the one of the loaded
      // document, not set on it: mongoose writes a version that was set
      // whenever it does not check versions for the save, which is so for a
      // schema that lists the paths of optimisticConcurrency and for a
      // version that is not selected. The time between this check and the
      // update is covered by save(), with the version that was loaded.
      if (document && versionKey && requestVersion !== undefined) {
        let version: number;

        try {
          version = schema.path(versionKey).cast(requestVersion);
        } catch (err) {
          return errorHandler(err, req, res, next);
        }

        const modifiedPaths = document.modifiedPaths();
        // With a list of paths mongoose checks the version of the updates
        // that modify one of them
        const listed: unknown = schema.options.optimisticConcurrency;
        const isChecked =
          !Array.isArray(listed) ||
          modifiedPaths.some((path) => listed.includes(path));

        if (
          isChecked &&
          document.isSelected(versionKey) &&
          version !== document.get(versionKey)
        ) {
          return errorHandler(
            new mongoose.Error.VersionError(document, version, modifiedPaths),
            req,
            res,
            next
          );
        }
      }

      document
        ?.save()
        .then((item) => {
          // @ts-expect-error this is fine 🐶🔥
          return contextModel.populate(item, req.erm.query?.populate || []);
        })
        .then((item) => {
          req.erm.result = item as unknown as Record<string, unknown>;
          req.erm.statusCode = 200;

          next();
        })
        .catch((err: Error) => errorHandler(err, req, res, next));
    }
  };

  return {
    getItems: guarded(getItems),
    getCount: guarded(getCount),
    getItem: guarded(getItem),
    getShallow: guarded(getShallow),
    createObject: guarded(createObject),
    modifyObject: guarded(modifyObject),
    deleteItems: guarded(deleteItems),
    deleteItem,
  };
}
