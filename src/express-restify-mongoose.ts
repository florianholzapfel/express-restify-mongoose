import { Application } from "express";
import mongoose from "mongoose";
import { deprecate } from "util";
import { getErrorHandler } from "./errorHandler.js";
import { QueryOptions } from "./getQuerySchema.js";
import { getAccessHandler } from "./middleware/access.js";
import { getEnsureContentTypeHandler } from "./middleware/ensureContentType.js";
import { getFilterAndFindByIdHandler } from "./middleware/filterAndFindById.js";
import { getOnErrorHandler } from "./middleware/onError.js";
import { getOutputFnHandler } from "./middleware/outputFn.js";
import { getPrepareOutputHandler } from "./middleware/prepareOutput.js";
import { getPrepareQueryHandler } from "./middleware/prepareQuery.js";
import { operations } from "./operations.js";
import { Filter } from "./resource_filter.js";
import { getSchemaAccess } from "./schemaAccess.js";
import { Access, CreateError, Method, Options } from "./types";
import { getUpdateOperators } from "./updateOperators.js";

const allMethods: readonly Method[] = [
  "get",
  "getCount",
  "getOne",
  "getShallow",
  "post",
  "postOne",
  "put",
  "patch",
  "delete",
  "deleteOne",
];

const defaultOptions: Omit<Options, "contextFilter" | "outputFn" | "onError"> =
  {
    prefix: "/api",
    version: "/v1",
    idProperty: "_id",
    restify: false,
    allowRegex: true,
    runValidators: false,
    readPreference: "primary",
    totalCountHeader: false,
    private: [],
    protected: [],
    lean: true,
    findOneAndUpdate: true,
    findOneAndRemove: true,
    optimisticConcurrency: false,
    upsert: false,
    bulkCreateErrors: false,
    preMiddleware: [],
    preCreate: [],
    preRead: [],
    preUpdate: [],
    preDelete: [],
    updateDeep: true,
    updateOperators: [],
    methods: [...allMethods],
  };

const filter = new Filter();

// The routes are registered in the order of the code below, whatever the
// order of the option: /count has to come before /:id
function getMethods(methods: unknown): Set<Method> {
  if (!Array.isArray(methods)) {
    throw new TypeError(
      "express-restify-mongoose: the methods option must be an array"
    );
  }

  for (const method of methods) {
    if (!allMethods.includes(method)) {
      throw new TypeError(
        `express-restify-mongoose: unknown method "${method}" in the methods option, expected one of ${allMethods.join(
          ", "
        )}`
      );
    }
  }

  return new Set<Method>(methods);
}

export function serve(
  app: Application,
  model: mongoose.Model<unknown>,
  options: Partial<Options> = {}
) {
  const serveOptions: Options = {
    ...defaultOptions,
    name: typeof options.name === "string" ? options.name : model.modelName,
    contextFilter: (model, req, done) => done(model),
    outputFn: getOutputFnHandler(
      typeof options.restify === "boolean"
        ? !options.restify
        : !defaultOptions.restify
    ),
    onError: getOnErrorHandler(
      typeof options.restify === "boolean"
        ? !options.restify
        : !defaultOptions.restify
    ),
    ...options,
  };

  const methods = getMethods(serveOptions.methods);

  if (
    getUpdateOperators(serveOptions.updateOperators).size > 0 &&
    !serveOptions.findOneAndUpdate
  ) {
    // The document is loaded and saved then, there is no update to pass
    // the operators to
    throw new TypeError(
      "express-restify-mongoose: the updateOperators option needs findOneAndUpdate"
    );
  }

  if (serveOptions.optimisticConcurrency && serveOptions.findOneAndUpdate) {
    // The document is not loaded then, there is no version to compare the
    // one of the request with, and mongoose checks none for findOneAndUpdate
    throw new TypeError(
      "express-restify-mongoose: the optimisticConcurrency option needs findOneAndUpdate: false"
    );
  }

  const schemaAccess = getSchemaAccess(model.schema);

  // New arrays: the lists of the options, or of the defaults that all models
  // share, are not written to
  serveOptions.private = [...serveOptions.private, ...schemaAccess.private];
  serveOptions.protected = [
    ...serveOptions.protected,
    ...schemaAccess.protected,
  ];

  // The keys of this route. A model can be served on another route with
  // other keys, see Filter.add.
  const filteredKeys = {
    private: serveOptions.private,
    protected: serveOptions.protected,
  };

  let uriItem = `${serveOptions.prefix}${serveOptions.version}/${serveOptions.name}`;

  if (uriItem.indexOf("/:id") === -1) {
    uriItem += "/:id";
  }

  const uriItems = uriItem.replace("/:id", "");
  const uriCount = uriItems + "/count";
  const uriShallow = uriItem + "/shallow";

  filter.add(model, {
    filteredKeys,
    key: uriItems,
    // Of the options: the default lets everything through
    contextFilter: options.contextFilter,
  });

  const ops = operations(model, serveOptions, filter, filteredKeys);
  const errorHandler = getErrorHandler(serveOptions);

  if (typeof app.delete === "undefined") {
    // @ts-expect-error restify
    app.delete = app.del;
  }

  // @ts-expect-error restify
  const modelMiddleware = async (req, res, next) => {
    const getModel = serveOptions?.modelFactory?.getModel;

    req.erm = {};

    try {
      req.erm.model =
        typeof getModel === "function" ? await getModel(req) : model;
    } catch (err) {
      // Without this the rejection of this async middleware is not handled
      // by express 4 or restify, which ends the process
      req.erm.statusCode = 500;

      return errorHandler(err, req, res, next);
    }

    next();
  };

  const accessMiddleware = serveOptions.access
    ? getAccessHandler({
        access: serveOptions.access,
        idProperty: serveOptions.idProperty,
        onError: serveOptions.onError,
      })
    : [];

  const ensureContentType = getEnsureContentTypeHandler(serveOptions);
  const filterAndFindById = getFilterAndFindByIdHandler(serveOptions);
  const prepareQuery = getPrepareQueryHandler(serveOptions);
  const prepareOutput = getPrepareOutputHandler(
    serveOptions,
    model.modelName,
    filter,
    filteredKeys
  );
  const prepareCountOutput = getPrepareOutputHandler(
    serveOptions,
    model.modelName,
    filter,
    filteredKeys,
    true
  );

  if (methods.has("get")) {
    app.get(
      uriItems,
      modelMiddleware,
      prepareQuery,
      serveOptions.preMiddleware,
      serveOptions.preRead,
      accessMiddleware,
      ops.getItems,
      prepareOutput
    );
  }

  if (methods.has("getCount")) {
    app.get(
      uriCount,
      modelMiddleware,
      prepareQuery,
      serveOptions.preMiddleware,
      serveOptions.preRead,
      accessMiddleware,
      ops.getCount,
      prepareCountOutput
    );
  }

  if (methods.has("getOne")) {
    app.get(
      uriItem,
      modelMiddleware,
      prepareQuery,
      serveOptions.preMiddleware,
      serveOptions.preRead,
      accessMiddleware,
      ops.getItem,
      prepareOutput
    );
  }

  if (methods.has("getShallow")) {
    app.get(
      uriShallow,
      modelMiddleware,
      prepareQuery,
      serveOptions.preMiddleware,
      serveOptions.preRead,
      accessMiddleware,
      ops.getShallow,
      prepareOutput
    );
  }

  if (methods.has("post")) {
    app.post(
      uriItems,
      modelMiddleware,
      prepareQuery,
      ensureContentType,
      serveOptions.preMiddleware,
      serveOptions.preCreate,
      accessMiddleware,
      ops.createObject,
      prepareOutput
    );
  }

  if (methods.has("postOne")) {
    app.post(
      uriItem,
      modelMiddleware,
      deprecate(
        prepareQuery,
        "express-restify-mongoose: in a future major version, the POST method to update resources will be removed. Use PATCH instead."
      ),
      ensureContentType,
      serveOptions.preMiddleware,
      serveOptions.findOneAndUpdate ? [] : filterAndFindById,
      serveOptions.preUpdate,
      accessMiddleware,
      ops.modifyObject,
      prepareOutput
    );
  }

  if (methods.has("put")) {
    app.put(
      uriItem,
      modelMiddleware,
      deprecate(
        prepareQuery,
        "express-restify-mongoose: in a future major version, the PUT method will replace rather than update a resource. Use PATCH instead."
      ),
      ensureContentType,
      serveOptions.preMiddleware,
      serveOptions.findOneAndUpdate ? [] : filterAndFindById,
      serveOptions.preUpdate,
      accessMiddleware,
      ops.modifyObject,
      prepareOutput
    );
  }

  if (methods.has("patch")) {
    app.patch(
      uriItem,
      modelMiddleware,
      prepareQuery,
      ensureContentType,
      serveOptions.preMiddleware,
      serveOptions.findOneAndUpdate ? [] : filterAndFindById,
      serveOptions.preUpdate,
      accessMiddleware,
      ops.modifyObject,
      prepareOutput
    );
  }

  if (methods.has("delete")) {
    app.delete(
      uriItems,
      modelMiddleware,
      prepareQuery,
      serveOptions.preMiddleware,
      serveOptions.preDelete,
      // deleteItems takes a query, its access decides which keys it may filter by
      accessMiddleware,
      ops.deleteItems,
      prepareOutput
    );
  }

  if (methods.has("deleteOne")) {
    app.delete(
      uriItem,
      modelMiddleware,
      prepareQuery,
      serveOptions.preMiddleware,
      serveOptions.findOneAndRemove ? [] : filterAndFindById,
      serveOptions.preDelete,
      ops.deleteItem,
      prepareOutput
    );
  }

  return uriItems;
}

export type {
  Access,
  CreateError,
  Method,
  Options,
  OutputFn,
  ReadPreference,
  UpdateOperator,
} from "./types";
export type { QueryOptions } from "./getQuerySchema.js";

// What the middleware of this library sets on the request. Declared here,
// in the entry point, so that it is part of the published declarations.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      access: Access;
      erm: {
        /**
         * The documents that were not created, set by `POST /Model` with an
         * array when `bulkCreateErrors` is on. `result` holds the others.
         */
        createErrors?: CreateError[];
        document?: mongoose.Document;
        model?: mongoose.Model<unknown>;
        query?: QueryOptions;
        result?: Record<string, unknown> | Record<string, unknown>[];
        statusCode?: number;
        totalCount?: number;
        /** The header `totalCount` is sent in, set when `totalCountHeader` is a function */
        totalCountHeader?: string;
      };
    }
  }
}
