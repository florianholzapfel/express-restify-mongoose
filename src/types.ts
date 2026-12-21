import {
  ErrorRequestHandler,
  Request,
  RequestHandler,
  Response,
} from "express";
import mongoose from "mongoose";

export type Access = "private" | "protected" | "public";

export type FilteredKeys = {
  private: string[];
  protected: string[];
};

export type ExcludedMap = Map<
  string,
  {
    filteredKeys: FilteredKeys;
    model: mongoose.Model<unknown>;
  }
>;

export type OutputFn = (req: Request, res: Response) => void | Promise<void>;

export type ReadPreference =
  | "p"
  | "primary"
  | "pp"
  | "primaryPreferred"
  | "s"
  | "secondary"
  | "sp"
  | "secondaryPreferred"
  | "n"
  | "nearest";

// The routes of a model:
//   get         GET    /Model
//   getCount    GET    /Model/count
//   getOne      GET    /Model/:id
//   getShallow  GET    /Model/:id/shallow
//   post        POST   /Model
//   postOne     POST   /Model/:id (deprecated, updates like PATCH)
//   put         PUT    /Model/:id
//   patch       PATCH  /Model/:id
//   delete      DELETE /Model
//   deleteOne   DELETE /Model/:id
export type Method =
  | "get"
  | "getCount"
  | "getOne"
  | "getShallow"
  | "post"
  | "postOne"
  | "put"
  | "patch"
  | "delete"
  | "deleteOne";

// The update operators a PATCH request may use, see the updateOperators option
export type UpdateOperator =
  | "$set"
  | "$unset"
  | "$inc"
  | "$push"
  | "$addToSet"
  | "$pull";

// A document of a `POST /Model` that was not created, see bulkCreateErrors
export type CreateError = {
  /** The position of the document in the request */
  index: number;
  error: unknown;
};

export type Options = {
  prefix: `/${string}`;
  version: `/v${number}`;
  idProperty: string;
  restify: boolean;
  name?: string;
  allowRegex: boolean;
  runValidators: boolean;
  readPreference: ReadPreference;
  /**
   * `true` sends the number of matching documents as `X-Total-Count` with
   * `GET /Model`, a string names the header. A function decides per request:
   * it is called once for each `GET /Model` and no count query is run when it
   * returns `false`.
   */
  totalCountHeader: boolean | string | ((req: Request) => boolean | string);
  private: string[];
  protected: string[];
  lean: boolean;
  limit?: number;
  maxTimeMS?: number;
  findOneAndRemove: boolean;
  findOneAndUpdate: boolean;
  /**
   * `true` compares the version a request sends with the version of the
   * loaded document before `save()`, when the schema enables
   * `optimisticConcurrency`: a stale version is answered with a Mongoose
   * `VersionError`. The version is never written. A request that sends no
   * version is not checked, so this does not force clients to send one.
   * Requires `findOneAndUpdate: false`.
   */
  optimisticConcurrency: boolean;
  upsert: boolean;
  /**
   * `true` answers `POST /Model` with an array with the result of every
   * document, in the order of the request: `{ status: 201, document }` or
   * `{ status: 400, error }`. The status of the response is 207 when at least
   * one of them failed.
   */
  bulkCreateErrors: boolean;
  preMiddleware: RequestHandler | RequestHandler[];
  preCreate: RequestHandler | RequestHandler[];
  preRead: RequestHandler | RequestHandler[];
  preUpdate: RequestHandler | RequestHandler[];
  preDelete: RequestHandler | RequestHandler[];
  updateDeep: boolean;
  updateOperators: UpdateOperator[];
  methods: Method[];
  access?: (req: Request) => Access | Promise<Access>;
  contextFilter: (
    model: mongoose.Model<unknown>,
    req: Request,
    done: (
      query: mongoose.Model<unknown> | mongoose.Query<unknown, unknown>
    ) => void
  ) => void;
  postCreate?: RequestHandler | RequestHandler[];
  postRead?: RequestHandler | RequestHandler[];
  postUpdate?: RequestHandler | RequestHandler[];
  postDelete?: RequestHandler | RequestHandler[];
  outputFn: OutputFn;
  postProcess?: (req: Request, res: Response) => void;
  onError: ErrorRequestHandler;
  modelFactory?: {
    getModel: (
      req: Request
    ) => mongoose.Model<unknown> | Promise<mongoose.Model<unknown>>;
  };
};
