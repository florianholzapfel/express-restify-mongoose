import { Request, RequestHandler } from "express";
import { STATUS_CODES } from "http";
import isPlainObject from "lodash.isplainobject";
import mongoose from "mongoose";
import { getBuildQuery } from "./buildQuery.js";
import { getErrorHandler } from "./errorHandler.js";
import { moredots } from "./moredots.js";
import { getApplyPopulateContext } from "./populateContext.js";
import { Filter } from "./resource_filter.js";
import { FilteredKeys, Options } from "./types";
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
    | "contextFilter"
    | "findOneAndRemove"
    | "findOneAndUpdate"
    | "idProperty"
    | "lean"
    | "limit"
    | "maxTimeMS"
    | "onError"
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

  function isDistinctExcluded(req: Request) {
    if (!req.erm.query?.distinct) {
      return false;
    }

    return filter.isPathExcluded(req.erm.query.distinct, {
      access: req.access,
      modelName: model.modelName,
      filteredKeys,
    });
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
      if (
        filter.isQueryExcluded(req.erm.query, {
          access: req.access,
          modelName: model.modelName,
          filteredKeys,
        })
      ) {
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
      return errorHandler(new Error('Model is undefined.'), req, res, next);
    }

    if (isDistinctExcluded(req)) {
      req.erm.result = [];
      req.erm.statusCode = 200;
      return next();
    }

    options.contextFilter(contextModel, req, (filteredContext) => {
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

            options.contextFilter(contextModel, req, (countFilteredContext) => {
              buildQuery<number>(
                countFilteredContext.countDocuments(),
                {
                  ...req.erm.query,
                  skip: 0,
                  limit: 0,
                }
              )
                .then((count) => {
                  req.erm.totalCount = count;
                  next();
                })
                .catch((err) => errorHandler(err, req, res, next));
            });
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
      return errorHandler(new Error('Model is undefined.'), req, res, next);
    }

    options.contextFilter(contextModel, req, (filteredContext) => {
      buildQuery(
        filteredContext.countDocuments(),
        withoutDistinct(req)
      )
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
      return errorHandler(new Error('Model is undefined.'), req, res, next);
    }

    options.contextFilter(contextModel, req, (filteredContext) => {
      buildQuery<Record<string, unknown> | null>(
        // @ts-expect-error this is fine 🐶🔥
        findById(filteredContext, req.params.id),
        withoutDistinct(req)
      )
        .then((item) => {
          if (!item) {
            return errorHandler(new Error(STATUS_CODES[404]), req, res, next);
          }

          for (const prop in item) {
            item[prop] =
              typeof item[prop] === "object" && prop !== "_id"
                ? true
                : item[prop];
          }

          req.erm.result = item;
          req.erm.statusCode = 200;

          next();
        })
        .catch((err) => errorHandler(err, req, res, next));
    });
  };

  const deleteItems: RequestHandler = function (req, res, next) {
    const contextModel = req.erm.model;
    if (!contextModel) {
      return errorHandler(new Error('Model is undefined.'), req, res, next);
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

    options.contextFilter(contextModel, req, (filteredContext) => {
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
      return errorHandler(new Error('Model is undefined.'), req, res, next);
    }

    if (isDistinctExcluded(req)) {
      req.erm.result = [];
      req.erm.statusCode = 200;
      return next();
    }

    options.contextFilter(contextModel, req, (filteredContext) => {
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
      return errorHandler(new Error('Model is undefined.'), req, res, next);
    }

    if (options.findOneAndRemove) {
      options.contextFilter(contextModel, req, (filteredContext) => {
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
      return errorHandler(new Error('Model is undefined.'), req, res, next);
    }

    req.body = filter.filterBody(req.body || {}, {
      access: req.access,
      modelName: model.modelName,
      filteredKeys,
      // @ts-expect-error this is fine 🐶🔥
      populate: req.erm.query?.populate,
    });

    if (req.body._id === null) {
      delete req.body._id;
    }

    if (contextModel.schema.options.versionKey) {
      delete req.body[contextModel.schema.options.versionKey];
    }

    contextModel
      .create(req.body)
      .then((item) => {
        // @ts-expect-error this is fine 🐶🔥
        return contextModel.populate(item, req.erm.query?.populate || []);
      })
      .then((item) => {
        req.erm.result = item as unknown as Record<string, unknown>;
        req.erm.statusCode = 201;

        next();
      })
      .catch((err) => errorHandler(err, req, res, next));
  };

  const modifyObject: RequestHandler = function (req, res, next) {
    const contextModel = req.erm.model;
    if (!contextModel) {
      return errorHandler(new Error('Model is undefined.'), req, res, next);
    }

    const versionKey = contextModel.schema.options.versionKey;

    function depopulate(src: Record<string, unknown>) {
      const dst: Record<string, unknown> = {};

      for (const [key, value] of Object.entries(src)) {
        // @ts-expect-error this is fine 🐶🔥
        const path = contextModel.schema.path(key);

        // @ts-expect-error this is fine 🐶🔥
        // Add support for Mongoose 7 and 8 while keeping backwards-compatibility to 6 by allowing ObjectID and ObejctId 
        if (path && path.caster && (path.caster.instance === "ObjectID" || path.caster.instance === "ObjectId")) {
          if (Array.isArray(value)) {
            for (let j = 0; j < value.length; ++j) {
              if (typeof value[j] === "object") {
                dst[key] = dst[key] || [];
                // @ts-expect-error this is fine 🐶🔥
                dst[key].push(value[j]._id);
              }
            }
          } else if (isPlainObject(value)) {
            dst[key] = value._id;
          }
        } else if (isPlainObject(value)) {
        // Add support for Mongoose 7 and 8 while keeping backwards-compatibility to 6 by allowing ObjectID and ObejctId 
          if (path && (path.instance === "ObjectID" || path.instance === "ObjectId")) {
            dst[key] = value._id;
          } else {
            dst[key] = depopulate(value);
          }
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
        access: req.access,
        modelName: model.modelName,
        filteredKeys,
        // @ts-expect-error this is fine 🐶🔥
        populate: req.erm.query?.populate,
      }) as Record<string, unknown>;

      delete filtered._id;

      if (versionKey) {
        delete filtered[versionKey];
      }

      return filtered;
    }

    function cleanSet(body: Record<string, unknown>) {
      const cleanBody = depopulate(body);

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
          scope: {
            access: req.access,
            modelName: model.modelName,
            filteredKeys,
          },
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
      options.contextFilter(contextModel, req, (filteredContext) => {
        // @ts-expect-error this is fine 🐶🔥
        findById(filteredContext, req.params.id)
          .findOneAndUpdate(
            {},
            update ?? {
              $set: cleanBody,
            },
            {
              new: true,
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

      req.erm.document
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
