# Changelog

### Unreleased

- new option `optimisticConcurrency`. `PATCH`, `PUT` and `POST /Model/:id` compare the version a request sends with the version of the document, for a model whose schema sets `optimisticConcurrency`: a request with a stale version is answered with `400` and a `VersionError`, and writes nothing. Before, the version of the request was dropped and mongoose checked the version it had loaded a moment before, so a client that wrote back a stale document overwrote the newer one. [#472](https://github.com/florianholzapfel/express-restify-mongoose/issues/472)
  - the option needs `findOneAndUpdate: false`, `serve` throws without it.
  - the version of the request is compared, it is never written. A request that sends no version, or `null`, is not checked.
  - for a schema that lists the paths of `optimisticConcurrency`, the version is checked for the updates that modify one of them, as mongoose does.
  - it has no effect for a schema without `optimisticConcurrency`.

### 9.2.2

- **security:** the `contextFilter` of a model now applies to documents populated through a reference whose model depends on the document (`refPath`, a `ref` function) also when the request excludes their `_id`. The check added in 9.2.1 looks these documents up by their `_id`, and a `select` of the populate can leave it out: with `target: { type: ObjectId, refPath: "targetModel" }` and `Account` served with a `contextFilter`, `GET /Event?populate={"path":"target","select":"-_id"}` returned accounts that `GET /Account` does not return, and so did a populate below such a path. — CWE-863, CWE-200. [GHSA-vwpv-9vwv-mg49]
  - the `_id` of such a path is read whatever the `select` of the request, and removed from the response after the check when the request excluded it.
  - **behaviour change:** where a model is served with a `contextFilter`, a document populated through a `refPath` or a `ref` function that has no `_id` is removed from the response, as a hidden one is: it can not be looked up. This is so for a model whose schema does not select its `_id`, and for a nested populate below such a path that names an embedded object without an `_id` in place of a reference.

### 9.2.1

- **security:** the `query` of a request no longer replaces the conditions of the `contextFilter`. Both were merged into one object, in which a condition of the request on a field took the place of the condition of the filter on that field: with `contextFilter: (model, req, done) => done(model.find({ owner: req.user.id }))`, `GET /Model?query={"owner":"…"}` returned the documents of another owner, `GET /Model/count`, `GET /Model/:id` and `GET /Model/:id/shallow` did the same, and `DELETE /Model` deleted them. An `$or` in the request added alternatives to an `$or` of the filter. — CWE-863, CWE-639. [GHSA-jmjg-vc9g-jh8j]
  - the conditions of the request are added with `$and`, next to those of the filter.
  - **behaviour change:** a `query` on a field the filter has a condition for now has to hold together with that condition. A request that relied on replacing it gets no documents.
- **security:** the `contextFilter` of a model now applies to populated documents whichever of a base model and its discriminators the reference names. The filters were looked up by the name of the referenced model alone: with `Account` served with a `contextFilter` and `account: { type: ObjectId, ref: "Premium" }`, where `Premium` is a discriminator of `Account`, `GET /Invoice?populate=account` returned accounts that `GET /Account` does not return. A reference to a base model returned the documents that the filter of a served discriminator hides. — CWE-863, CWE-200. [GHSA-m4fg-fjv5-h3jr]
  - a reference to a discriminator is restricted by the filters of its base model, next to its own.
  - a reference to a base model is restricted by the filters of each of its discriminators, for the documents of that discriminator.
  - **behaviour change:** the `contextFilter` of a model is now also called, with the request, for requests that populate one of its discriminators or its base model.
- **security:** the `contextFilter` of a model now applies to documents populated through a reference whose model depends on the document (`refPath`, a `ref` function). No conditions were added to such a populate: with `target: { type: ObjectId, refPath: "targetModel" }` and `Account` served with a `contextFilter`, `GET /Event?populate=target` returned accounts that `GET /Account` does not return, and so did everything populated below such a path. — CWE-863, CWE-200. [GHSA-89r4-q933-q3g8]
  - the documents are looked up once they are populated: one that a served model with a `contextFilter` has under the same `_id` and that the filters of that model hide is removed from the response, `null` for a single reference and left out of an array.
  - this takes one query for each served model with a `contextFilter`, for each such path of a request.
  - `options.limit` of a populate applies before the hidden documents are removed, an array can have fewer documents than the limit.
  - **behaviour change:** a document populated through a `refPath` or a `ref` function is removed when a document with the same `_id` in a served model is hidden by the `contextFilter` of that model, also when it is a document of another model.
- **security:** a request can no longer remove a private or protected field it may not write by writing over the object or the array the field is in. Only the field itself was left out of a body: with `billing.card` and `logins.ip` private, `PATCH /Model/:id` with `{ "billing": null }` or `{ "logins": [] }` was written as it is, and the stored fields were gone. `$unset` of such a parent was refused already. — CWE-915.
  - on `PATCH`, `PUT` and `POST /Model/:id`, also inside `$set` with `updateOperators`, a key that writes `null`, a value or an array over a parent of an excluded field is left out, silently as the excluded fields are. The rest of the body is written.
  - a nested object is written as before: key by key with `updateDeep`, and as a whole with `updateDeep: false`, where the stored private field is lost. This is the trade-off of that option.
  - `POST /Model` is not changed, nothing is stored yet that could be removed.
  - **behaviour change:** a request that may not write a field in the elements of an array can no longer replace that array, also when it sends back the document it has read. A field of an element can be written by its position, `{ "logins.0.device": "…" }`, and elements are added and removed with `$push`, `$addToSet` and `$pull`, see the `updateOperators` option. A request with `private` access is not restricted.
- the README lists the options to set before an application goes to production: `preMiddleware`, `limit`, `maxTimeMS`, `allowRegex` and `methods`. Without them every route is open, `GET /Model` returns the whole collection, a query is not stopped and `DELETE /Model` is served. The defaults are not changed.
- **ci:** the test workflow references its actions by commit, as the publish workflow does, and its token can only read the repository. The publish job installs an exact version of npm, without install scripts.

### 9.2.0

- mongoose 9 is supported, next to mongoose 8: the range of the peer dependency is now `^8.22.1 || ^9.12.0`. Every mongoose 8 release depends on version 6 of the `mongodb` driver, for which there is no fix of [GHSA-qmhq-mh7j-xr7c](https://github.com/advisories/GHSA-qmhq-mh7j-xr7c). 9.12.0 is the first release of mongoose with a driver that has it, 9.13.0 the first with one that also has the fix of [GHSA-c5cf-gf4q-92vj](https://github.com/advisories/GHSA-c5cf-gf4q-92vj). Nothing changes for an application that stays with mongoose 8.
  - do not force earlier versions of this library to run with mongoose 9, by ignoring the peer dependency for example. Up to 9.1.1 they do not find the model an array of references names there: such a path is populated with documents that the `contextFilter` of the model hides.
  - see the [migration guide](https://mongoosejs.com/docs/migrating_to_9.html) of mongoose for what changes in schemas and models. `pre` hooks are no longer passed `next`, for one.
  - the responses differ with mongoose 9 where mongoose does:
    - the message of a cast error ends with the name of the model, `Cast to Number failed for value "x" (type string) at path "age" for model "Customer"`, and one for an ObjectId may lack the `because of "BSONError"`.
    - `PATCH`, `PUT` and `POST /Model/:id` with a key that starts with `$` in the body, `{ "$inc": { "age": 1 } }`, are answered with `400` when `updateOperators` is not set. Mongoose 8 leaves such a key out and writes the others. With `findOneAndUpdate: false` it is still left out.
    - an operator in `query` that does not exist is answered with `400` as before, but with a `MongooseError` instead of a `CastError`.
    - a `UUID` is a string like `09190f70-3d30-11e5-8814-0f4df9a59c41` in the response to a write and with `lean: false`, instead of base64.
    - a document that is created with `upsert` has a version key.
- **fix:** `POST /Model` with an array generates an `_id` for the documents whose `_id` is `null`, as it does for a single document.
- the new option `bulkCreateErrors` answers `POST /Model` with an array with the result of every document, `{ status: 201, document }` or `{ status: 400, error }`, and the status `207` when at least one was not created. Without it, which is the default, the response is the first error, although the other documents may have been created. [#369](https://github.com/florianholzapfel/express-restify-mongoose/issues/369)
- the README describes how to create several documents with `POST /Model` and to delete several with `DELETE /Model`.
- **fix:** a field of a subdocument below a nested path is no longer overwritten by its alias in the same body. The fix of 9.1.0 only covered subdocuments directly on the model: with `crew: { caller: PlayerSchema, helpers: [PlayerSchema] }`, `POST /Model` stored the old value an alias held, for both, and `POST`, `PUT` and `PATCH /Model/:id` did for those in an array.
- **fix:** `GET /Model/count` returns the count of a model with a `private` or `protected` field named `count`. The response was `{}`: the number was taken for the field and removed.
- **security:** a request for which an asynchronous `contextFilter` rejects is now answered with `500` through `onError`. The promise the filter returns was not looked at: with `contextFilter: async (model, req, done) => { … }`, a lookup that failed was an unhandled rejection, which ends the process. This holds for every route and for the `contextFilter` of a populated model. — CWE-248. [GHSA-6rj7-v5pv-9f76]
  - an error the filter rejects with after it has called `done` is reported as a warning of the process, the request goes on.
  - `access` and `modelFactory.getModel` may reject without a reason. That ended the process as well, `onError` is now called with an error that has the message `unknown_error`.

### 9.1.2

- **security:** the `contextFilter` and the private and protected fields of a model now apply to its documents whatever way a `populate` spells the path. Paths the library could not resolve were populated without the `contextFilter`, and for some of them the documents kept all their fields. — CWE-200, CWE-863. [GHSA-cx65-vp3w-7rq7]
  - a position in an array: `GET /Order?populate=lines.0.product` returned products that `GET /Product` does not return, with their private fields.
  - a `populate` below a subdocument or a nested object: so did `populate={"path":"lines","populate":{"path":"product"}}`.
  - a reference in a discriminator, of the model or of a path, in an array in an array and in an array in a map: the private fields were removed, the `contextFilter` was not applied.
  - with `lean: false`, the error of a `populate` that mongoose can not cast (`populate=products.0`) quoted the populated document, with its private fields. The default `onError` no longer sends the value and the message of such an error. A custom `onError` still gets the error as it is.
  - **behaviour change:** when discriminators declare the same path with references to different models, the conditions of the `contextFilter` of each model apply to all documents populated there. A document is left out if it does not meet those of the other models.
  - as before, the `contextFilter` is not applied where the model depends on the document (`refPath`, a `ref` function).
- **security:** `access` is now read from every place a schema can declare it. Fields marked in these places were returned, accepted in `query` and `sort`, listed by `distinct`, and written from a request body. — CWE-200, CWE-915. [GHSA-24vh-g925-j6f5]
  - the elements of an array of subdocuments, `[{ type: LineSchema, access: "private" }]`.
  - arrays in arrays, `[[{ type: String, access: "private" }]]`, and the fields of subdocuments in them, `[[LineSchema]]`.
  - the values of a map, `{ type: Map, of: { type: String, access: "private" } }`, and the fields of subdocuments in a map, `{ type: Map, of: LineSchema }`.
  - the types of a union: the field is excluded when one of its types is marked.
  - the same holds for `select: false` in these places, which makes a field private unless it has an `access`.

### 9.1.1

- **security:** a `$text` condition can no longer search private and protected fields. Such a condition does not name the fields it searches, they are those of the text index of the collection, so the check of `query` did not see them: with `notes: { type: String, access: "private" }` and `schema.index({ name: "text", notes: "text" })`, `GET /Model?query={"$text":{"$search":"zebra"}}` returned the documents whose `notes` contain the word, and `GET /Model/count` counted them. Since 9.1.0 the text score also told how well they match. — CWE-200. [GHSA-gfqv-g446-xpqj]
  - a `$text` condition, at any depth of `query` and in `populate.match`, is answered with `400` and `excluded_field_in_query` when the text index covers a field the request may not read. This holds for every route that takes a `query`, `DELETE /Model` included. With enough access, and with an index over other fields only, it works as before.
  - the text index is read from the schemas: `schema.index()` with its `weights`, `text: true` on a path, those of subdocuments and the wildcard index `$**`, which covers every field. The schemas are those of all models that use the collection on the connection, discriminators included.
  - where the model of a populated document is not known (`refPath`, a `ref` function), the condition is refused if it would be for any model the document can be of.
  - **behaviour change:** a `$text` condition is also refused when the model has fields the request may not read and no schema declares a text index. The condition then only works with an index that was created in the database, and which fields that one covers is not known. Declare the index in the schema to allow it, with `autoIndex: false` if mongoose should not create it.
  - not covered: an index in the database that differs from the one in the schema. MongoDB keeps the existing text index of a collection when a schema declares another: after a private field is removed from the declaration, drop the old index, with `Model.syncIndexes()` for example. Nor is an index that is only declared by a model on another connection that uses the same collection.

### 9.1.0

- **security:** with `modelFactory`, the private and protected fields of the model `getModel` returns are now excluded. Only those of the model passed to `serve` were known: when the returned model has other fields, the ones its schema marks with `access` were returned, could be used in `query`, `sort` and `distinct`, and were written from a request body. — CWE-200, CWE-915. [GHSA-f6jq-cpcv-c372]
  - the fields excluded on the route, with the `private` and `protected` options or by the schema of the served model, stay excluded whichever model is returned.
  - a populated path is looked up in the schema and on the connection of the returned model.
  - applications whose `getModel` returns models with the same private and protected fields as the served one, a model per connection with one schema for example, were not affected.
- **security:** private and protected fields are now removed from populated documents of a model that is not served when the model depends on the document (`refPath`, a `ref` function). Since 9.0.20 the fields excluded in any served model are removed from such documents, which left those of a model that is not served: with `target: { type: ObjectId, refPath: "targetModel" }` and `Account` not passed to `serve`, `GET /Event?populate=target` returned the fields `Account` marks with `access: "private"`. `populate.match` and `populate.options.sort` accepted them as well. — CWE-200. [GHSA-f6jq-cpcv-c372]
  - **behaviour change:** such a document, and everything populated below it, loses a field that is excluded in any model on the connections of the served models, served or not, under the same name.
  - a `ref` function that returns a model of a connection no served model is on is not covered.
- **security:** private and protected fields can no longer be written or read under the name of a mongoose alias. Request bodies, queries and responses were judged by the names of the fields alone, but mongoose applies the aliases of a schema when it builds a document. With `ssn: { type: String, alias: "social", access: "private" }`, `POST /Model` with `{ "social": "1" }` stored `ssn` for a request with public access. — CWE-915, CWE-200. [GHSA-9q6w-jf6c-m6h2]
  - written: an alias is resolved wherever a schema can declare one, in the schema of the model, of a nested path, of a subdocument, of the subdocuments in an array and of a discriminator. `POST`, and `PATCH` and `PUT` on a route with `findOneAndUpdate: false`, wrote every such field, also at a position of an array (`purchases.0.num`). With `findOneAndUpdate: true`, the default, an update wrote those of the subdocuments in an array it replaced.
  - read: a document that is converted with virtuals, `toObject: { virtuals: true }` in the schema, has the value of a field once more under its alias. Such a document is returned by `POST`, `PATCH` and `PUT`, by every route with `lean: false`, and for a populated path of such a document. The alias was not removed: `PATCH /Model/:id` with an empty body returned the private fields of the document.
  - with the `translateAliases` option of mongoose, on the schema or global, an alias reached the field in `query`, `distinct` and in the body of an update as well: `GET /Model?distinct=social` listed the values of `ssn`.
  - **behaviour change:** an alias of a field the request may not read is refused in `query`, `sort` and in `populate.match`, with `400` and `excluded_field_in_query`, as the field itself is. Without `translateAliases` such a request matched or sorted by a field that does not exist.
  - a virtual with a setter is not an alias, what it assigns can not be told: `schema.virtual("pin").set(function (v) { this.secret = v; })` still writes `secret` from a body with `pin`. List the name of such a virtual in `private` or `protected`. The same holds for a virtual with a getter that returns an excluded field.
- **security:** the fields a discriminator of a path marks with `access` are now excluded. Only the discriminators of a model were looked at: with `schema.path("events").discriminator("Clicked", new Schema({ element: { type: String, access: "private" } }))`, `element` was returned, accepted in `query` and `sort`, listed by `distinct`, and written from a request body. `distinct` on such a field now answers with an empty list, as for any other excluded field. — CWE-200, CWE-915. [GHSA-j6mf-ch36-r7ww]
- **security:** an error that is thrown while a query is built is now answered with `400` through `onError`, also when `contextFilter` calls `done` later, after a lookup for example. It was thrown outside of the request handler then, which ends the process: with such a filter, one `PATCH /Model/:id` with a body nested thousands of levels deep, which mongoose can not copy (`RangeError: Maximum call stack size exceeded`), stopped the server. — CWE-248. [GHSA-5cqx-pxwm-r83g]

  - this holds for every route and for the lookup of the document on routes with `findOneAndUpdate: false` or `findOneAndRemove: false`.
  - the depth of a body is not limited: the error is one of several that can be thrown there, and the size of a body is limited by the parser of the application.

- **behaviour change:** `mongoose` is now a peer dependency, with the same range as before, `^8.22.1`. The library uses the version the application installs, instead of bringing a copy of its own when the two differ. An application that does not list `mongoose` in its own dependencies has to add it: npm installs peer dependencies by itself, Yarn 1 does not.

- new option `updateOperators`, the update operators `PATCH /Model/:id` accepts: `$set`, `$unset`, `$inc`, `$push`, `$addToSet` and `$pull`. Without it, the default, a body is a document as before. [#224](https://github.com/florianholzapfel/express-restify-mongoose/issues/224)

  ```js
  serve(app, Customer, { updateOperators: ["$unset", "$inc", "$addToSet"] });

  // PATCH /Customer/:id
  // { "$unset": { "comment": "" }, "$inc": { "visits": 1 }, "$addToSet": { "tags": "new" } }
  ```

  - a body is either a document or made of operators. A body that mixes both, an operator that is not in the option and an operator on `POST` or `PUT /Model/:id` are answered with `400` and the message `invalid_update_operators`.
  - private and protected fields are left out as they are from a document: a path that writes one, the fields of an element that `$push` and `$addToSet` add, and for `$unset` and `$inc` a parent of one as well. `_id` and the version key are not written.
  - `$addToSet` does not add to an array whose elements have a private or protected field: the elements are compared as they are stored, and whether a value is added would tell what the field holds. `$pull` removes an element with such a field, as a document that sets the array does.
  - `$push` and `$addToSet` take a value or `$each`, none of the other modifiers. The condition of `$pull` is a value, a list of values with `$in` or the keys of an element compared to values, no other query operator, and a condition on a private or protected field is answered with `400`.
  - `$set` goes through what a document goes through, `updateDeep` included.
  - `$inc` is not checked by `runValidators`: the validators of an update do not run for it, a `min` or `max` of the schema does not hold.
  - the option needs `findOneAndUpdate`, `serve` throws without it and on an operator it does not know.

- `select` and `sort` accept the text score of a `$text` condition, to return the documents of a text search by relevance. [#286](https://github.com/florianholzapfel/express-restify-mongoose/issues/286)

  ```
  GET /Product?query={"$text":{"$search":"deli"}}&select={"score":{"$meta":"textScore"}}&sort={"score":{"$meta":"textScore"}}
  ```

  - in `select`, the score is returned under the name it is given, `score` here. With no field selected next to it, the documents are returned whole. In `sort`, it can be combined with directions: `sort={"score":{"$meta":"textScore"},"name":1}`.
  - the value is `{"$meta":"textScore"}` and nothing else. Other values of `$meta`, expressions and other objects are answered with `400` and `invalid_json_query`, as before. The sort of a `populate` does not take it.
  - a request with the score and without a `$text` condition is answered with `400`, the error of the database. This includes `GET /Model/:id`.
  - the name of a private or protected field is no way around it: the score is not returned under such a name, and a sort under it is answered with `400` and `excluded_field_in_query`.
  - a sort object can now mix the forms of a direction, `sort={"name":"desc","age":1}`, which was answered with `400`.

- `totalCountHeader` can be a function, to decide for each request whether the total count is sent. It is called with the request, once for each `GET /Model`, and returns what the option accepts otherwise: `true` for `X-Total-Count`, a string to name the header, `false` to send none. With `false` the count query is not run, which is what it is for: the count of a large collection can cost more than the page that is read.

  ```js
  serve(app, Customer, {
    // No count for requests that do not filter
    totalCountHeader: (req) => Boolean(req.erm.query?.query),
  });
  ```

  The function is not called for `distinct` queries, which never send a count.

- new option `methods`, the routes `serve` registers for a model. A route that is left out does not exist: the request is answered by the application, with `404` on express, instead of by a middleware of the route. By default all routes are registered, as before.

  - the names are `get` (`GET /Model`), `getCount` (`GET /Model/count`), `getOne` (`GET /Model/:id`), `getShallow` (`GET /Model/:id/shallow`), `post` (`POST /Model`), `postOne` (`POST /Model/:id`), `put` (`PUT /Model/:id`), `patch` (`PATCH /Model/:id`), `delete` (`DELETE /Model`) and `deleteOne` (`DELETE /Model/:id`). `serve(app, Customer, { methods: ["get", "getCount", "getOne"] })` serves a model read-only.
  - `serve` throws on a name it does not know, a name with a typo would otherwise leave out a route unnoticed. The order of the names does not matter.
  - without `getCount`, `GET /Model/count` is a request for the document with the id `count` if `getOne` is registered.

- **docs:** the `upsert` option is now documented and tested, it has been there without either. With `upsert: true`, `POST`, `PUT` and `PATCH /Model/:id` create the document if there is none with the id. Nothing changes in how it behaves:

  - the request is answered as an update, with `200`, and runs `preUpdate`, not `preCreate`. It creates documents on a server that leaves `post` out of `methods`.
  - the document is created without the required fields the request leaves out, with `runValidators` as well: the validators of an update only know the fields it sets.
  - it has no effect with `findOneAndUpdate: false`.
  - with a `contextFilter`, the document is created with the fields the filter compares for equality. A request for a document the filter hides is answered with `400` and the duplicate key error of the database.

- **fix:** a sort object with `asc`, `desc`, `ascending` or `descending` as its direction now sorts: `sort={"name":"desc"}` or `sort[name]=desc`. The query schema accepted these words, but such a request was answered with `400`.

- **fix:** an update whose body holds populated references keeps the plain ids of an array that mixes ids and populated documents, they were dropped, and accepts a populated reference below a nested path, which was answered with `400` or, with `findOneAndUpdate: false`, ignored. A `null` in an array of references no longer throws, it is stored as mongoose casts it.

- **fix:** `GET /Model/:id/shallow` works on a route served with `lean: false`, it was answered with an error. On such a route the response includes the virtuals the schema asks for in `toObject`, like `GET /Model/:id`.

- **fix:** an error an asynchronous `outputFn` rejects with is now passed to `onError`. Without `postProcess` it was not handled, which ends the process. When the response has already started, `onError` can not send another and the error is passed to `next`.

- **types:** the package now exports the types `Options`, `Access`, `Method`, `OutputFn`, `QueryOptions`, `ReadPreference` and `UpdateOperator`, and declares `req.access` and `req.erm` on the request of express. `modelFactory.getModel` may return a promise, which already worked.

- **docs:** the library is now tested against express 5 as well. Express 5 does not parse parameters in bracket notation by default, `sort[name]=1` for example is ignored: the README describes the setting that keeps them working. It also lists the mongoose versions 9.x supports correctly, which is 8.x only.

- **fix:** a field with an alias is updated when a document is read and sent back. A document that is converted with virtuals, on a route with `lean: false`, has the value of a field once more under its alias: with `startDate: { type: Date, alias: "startRound1" }`, a client that changed `startDate` sent the old value as `startRound1` along with it. The alias was assigned last, so the request was answered with `200` and the old value was kept. [#387](https://github.com/florianholzapfel/express-restify-mongoose/issues/387)
  - a body that has a field and its alias is now written with the value of the field, whatever the order of the keys. This holds for `POST /Model` and for `POST`, `PUT` and `PATCH /Model/:id`, for the aliases of nested paths and for those of subdocuments, single ones and those in an array.
  - the document itself was affected on routes with `findOneAndUpdate: false`, its subdocuments on every route.
  - a body that only has the alias is written as before.

### 9.0.21

- **security:** private and protected fields are now removed from populated documents of a model that is not served. Only the fields of served models were known, so with `author: { type: ObjectId, ref: "Account" }` and `Account` not passed to `serve`, `GET /Post?populate=author` returned the accounts as stored, including the fields their schema marks with `access: "private"`. `populate.match` and `populate.options.sort` on such a field were accepted as well. — CWE-200. [GHSA-748f-2w33-q4q4]
  - the fields a model that is not served declares with `access` in its schema are now excluded, at every level of a nested populate. Fields can only be listed in the `private` and `protected` options for a model that is served.
  - a populated path whose model name no model is registered under is treated like one whose model is not known: the fields excluded in any served model are removed.
- **security:** `contextFilter` now also applies to populated documents. It only restricted the documents of the route itself, so a request could read a document through `populate` that the route of its model would not return: with a `contextFilter` on `Customer` that hides some customers, `GET /Invoice?populate=customer` still returned them. — CWE-863. [GHSA-748f-2w33-q4q4]
  - the conditions of the `contextFilter` of the populated model are added to `populate.match`, at every level of a nested populate and on every route that takes `populate`, including create and update. They are read from the query the filter hands to `done`; a filter that hands back the model has none.
  - a model served on several routes has a `contextFilter` per route. All of them apply to its populated documents, the route they would be read on is not known.
  - a populated path whose model depends on the document (`refPath`, a `ref` function) is not restricted, and neither is one to a model that is not served.
  - **behaviour change:** a referenced document the filter hides is populated as `null` instead of the document, and is left out of a populated array. The `contextFilter` of a model is now also called, with the request, for requests to other models that populate it.
- **security:** a model served on several routes now keeps the `private` and `protected` fields of each route. There was one list per model, that of the last `serve` call: after `serve(app, User, { name: "PublicUser", private: ["email"] })` and `serve(app, User, { name: "AdminUser" })`, `GET /PublicUser` returned `email`, accepted it in `query` and `sort`, and wrote it from a request body. — CWE-200. [GHSA-mvmq-rq5j-p94g]
  - where the route is not known, for a document of the model that another model populates, the fields of all its routes are excluded.
  - the arrays passed as `private` and `protected` are no longer written to. Without these options every model shared one list, so a field marked with `access` in the schema of one model was also excluded, under the same name, in all models served without the options.
- **security:** the private and protected fields of discriminators no longer depend on the order of the `serve` calls. A base model only had the fields of the discriminators that were served before it, and a discriminator did not have the fields listed in the options of its base model. A base model now excludes the fields of all its discriminators, served or not, and a discriminator those of its base model. — CWE-200. [GHSA-w73j-g866-c4w7]
- **security:** a field with `select: false` in the schema is now private. Mongoose only leaves such a field out by default: `GET /User?select=password` and `GET /User?select=+password` returned it, and `query` and `sort` could use it. — CWE-200. [GHSA-f7vx-q4fx-7cm7]
  - **behaviour change:** such a field is removed from responses, rejected in `query`, `sort` and `distinct`, and dropped from request bodies, for requests without `private` access. Declare `access: "public"` or `access: "protected"` next to `select: false` on a field that is only hidden by default, a large one for example.
- **security:** `DELETE /Model` with `limit` or `skip` is now refused. Neither applies to a delete: `DELETE /Model?limit=1` deleted every document that matched the query, or all documents without one. — CWE-20. [GHSA-xwqg-379p-fm54]
  - **behaviour change:** such a request returns `400` and deletes nothing. The `limit` option of `serve` does not apply to `DELETE /Model`, as before.
- **security:** an error thrown or rejected by `modelFactory.getModel` is now answered with `500` through `onError`. It was not handled, which ends the process on express 4: one request for which `getModel` fails, for an unknown tenant for example, stopped the server. — CWE-248. [GHSA-69x8-m7wj-75cx]
- **security:** the default error handler now only sends the `name` and `message` of an error that is not raised by mongoose or the database. All enumerable properties were sent, apart from `stack`, `reason` and `cause`: an error rejected by `access` or passed on by a middleware reached the client with everything it carried, for an error of an HTTP client the request it made, including its `Authorization` header. — CWE-209. [GHSA-c552-c73c-ch83]
  - validation, cast and version errors of mongoose keep what describes the request: `errors`, `kind`, `path`, `value`, `stringValue`, `valueType`, `properties`, `version` and `modifiedPaths`. Database errors are unchanged.
  - **behaviour change:** other properties of an error, a `code` or `status` for example, are no longer in the response body. Pass `onError` to send them.
- **security:** the model of a populated path below a nested path is now looked up by its whole path. It was looked up by its last key first: with `owner: { ref: "Profile" }` and `audit: { owner: { ref: "Account" } }`, the documents populated at `audit.owner` were filtered with the private fields of `Profile` and kept those of `Account`. — CWE-200. [GHSA-q75r-pr3m-pg55]
- **security:** the content type of a request with a body is now compared as a media type. Any header that contained `application/json` was accepted, such as `text/plain; application/json`, which a browser sends to another origin without a preflight request. `application/json` and types with the `+json` suffix are accepted, with or without parameters. — CWE-352. [GHSA-ffw7-9fjf-jg97]
- **security:** new option `maxTimeMS`, the time in milliseconds the database may spend on a query before it is aborted. Without it, the default, nothing bounds what a query of a client costs. It applies to the queries of a route that read, update by id or delete, and to those of a populate at every level; it does not apply to the creation and saving of documents.
- **security:** a populate can be nested 10 levels deep at most. Each level runs a query, and only the length of the URL limited their number.
  - **behaviour change:** a deeper populate is rejected with `400` and the message `invalid_json_query`.
- **ci:** in the publish workflow only the job that publishes may request the token npm accepts, the test job could before. Actions are referenced by commit, and the publish job installs dependencies without running their install scripts.

### 9.0.20

- **security:** private and protected fields are now removed from populated documents whose model is not named by a `ref` string. The model of a populated path was only found for `ref: "Model"`. For a populate virtual, a `refPath`, and a `ref` given as a model or as a function, no model was found and the populated documents were returned as stored: with `editor: { type: ObjectId, refPath: "editorModel" }`, `GET /Post?populate=editor` returned the private fields of the editor, at the first level and inside a nested `populate` — CWE-200. [GHSA-x728-x9xq-c96g]
  - the model of a populate virtual and of a `ref` given as a model is now found, and its excluded fields are removed as for a `ref` string.
  - the model behind a `refPath` or a `ref` function depends on the document. The fields excluded in any served model are removed from such populated documents, and from everything populated below them.
  - only applications that populate such a path to a model with `private` or `protected` fields were affected.
  - **behaviour change:** a document populated through a `refPath` or a `ref` function loses a field that is excluded in another served model under the same name, even when it is not excluded in its own.

### 9.0.19

- **security:** `allowRegex: false` now also rejects the operators that match against a regular expression without being named `$regex`. Only the keys `$regex` and `$options` were refused, so a client could still filter by a regular expression of its choice with the aggregation operators `$regexMatch`, `$regexFind` and `$regexFindAll` inside `$expr`, for example `GET /Model?query={"$expr":{"$regexMatch":{"input":"$name","regex":"^B"}}}`, or with the `pattern` keyword of `$jsonSchema`. Such requests are now rejected with `400` and the message `invalid_json_query` — CWE-943. [GHSA-m89w-gwqp-frr8]
  - this applies to `query` and to `populate.match`, at any depth.
  - versions before 9.0.11 refused the `$expr` operators by accident: they looked for the text `$regex` in the raw query, which `$regexMatch` contains. The check on the parsed query introduced in 9.0.11 compared whole keys and let them through.
  - `$expr` without one of these operators is still accepted, and nothing changes when `allowRegex` is `true`, the default.
  - `allowRegex: false` stops regular expressions, it does not hide the value of a field: a client can still narrow it down with comparisons such as `$gte` and `$lt`. Mark a field as `private` or `protected` to keep it from being queried.
  - **behaviour change:** with `allowRegex: false`, `$jsonSchema` is rejected as a whole, its `pattern` and `patternProperties` keywords are not told apart from property names.

### 9.0.18

- **security:** `limit` and `skip` now have to be whole numbers from zero up. The `limit` option, which caps the number of documents a client can ask for, only replaced a client limit that was missing, zero or greater than the option. A negative limit is none of these and was passed on, and the MongoDB driver reads it as "one batch of that many documents": with `limit: 10`, `GET /Model?limit=-50` returned 50 documents, and a larger negative value up to 101, the default size of the first batch. Such requests are now rejected with `400` and the message `invalid_json_query` — CWE-770. [GHSA-c28p-xg8h-3g4w]
  - this applies to `limit` and `skip` in the query string and in `populate.options`.
  - the `limit` option also replaces a negative limit that reaches the query without having been validated, one set by a middleware for example.
  - `limit=0` still means the `limit` option, or no limit when the option is not set.
  - **behaviour change:** a negative or fractional `limit` or `skip` now returns `400`. Fractional values were passed on to MongoDB before.

### 9.0.17

- **security:** `populate.options` now accepts only `sort`, `limit` and `skip`. Mongoose applies every other key of that object to the populate query, and `projection`, `select` and `populate` there changed what the populated documents contain without the resource filter seeing it: `populate={"path":"author","options":{"projection":{"name":"$password"}}}` returned a private field under a public name, `{"name":"$$ROOT"}` returned the whole stored document, and `options.populate` added a level of populated documents that was not filtered at all. Such requests are now rejected with `400` and the message `invalid_json_query` — CWE-200, CWE-863. [GHSA-4qm6-pvqq-hc85]
  - a nested `populate` is now validated like the top-level one, so the same restriction applies at every level.
  - it applies to every route that takes `populate`, including create and update, where the request is refused before anything is written.
  - **behaviour change:** other keys in `populate.options` (`projection`, `select`, `lean`, …) now return `400`; use the `select` key of the populate object to pick fields. In a nested `populate`, unknown keys such as `model` are dropped and `strictPopulate` defaults to `false`, as they already were at the top level.
- **security:** private and protected fields can no longer be written through a dotted key in the request body. Excluded fields were only removed from a body that spelled them as nested objects, so `PATCH /Model/:id` with `{"settings.tier":"enterprise"}` set the private field `settings.tier` while `{"settings":{"tier":"enterprise"}}` did not. Every key of the body is now judged by its full path, and a key that writes an excluded field is dropped — CWE-915. [GHSA-5hhw-6f66-2w72]
  - this covers a dotted key at any depth (`{"settings":{"plan.level":"…"}}`), a key below an excluded field, array positions (`items.0.cost`) and the positional operators of an update (`items.$.cost`, `items.$[].cost`).
  - it applies to `POST`, `PUT` and `PATCH`, with every combination of `findOneAndUpdate` and `updateDeep`. As before, the excluded keys are removed silently and the rest of the body is written.
  - positional operators are now ignored, as array positions already were, when `query`, `sort` and `distinct` are checked for excluded fields.
- **security:** `access: "private"` and `access: "protected"` declared in a schema are now honoured inside subdocuments. Only the paths of the served schema itself were read, so the option was ignored on a field of a subdocument in an array (`items: [{ cost: { type: Number, access: "private" } }]`), on a field of a single subdocument schema, and on an array that carries it on the type of its elements (`codes: [{ type: String, access: "private" }]`). Such fields were returned, could be queried and could be written by any client — CWE-200, CWE-915.
  - the paths are collected at any depth and treated like those listed in the `private` and `protected` options, which were not affected.
  - **behaviour change:** applications that declare `access` on such a field will see it removed from responses, rejected in `query` and `sort` with `excluded_field_in_query`, and dropped from request bodies, for requests without the access to it.
- **security:** private and protected fields are now removed from the elements of an array that is not the first key of their path. With `shipping.parcels.code` excluded and `parcels` an array, the field was left in every response: when an array was met, its elements were given the path without its first key, which is only right when the array is that first key. Paths with the array first (`purchases.number`) were not affected — CWE-200.
  - this applies to paths listed in the `private` and `protected` options and to those declared with `access` in the schema, at any depth and through arrays of arrays.

### 9.0.16

- **security:** `query`, `sort`, `populate.match` and `populate.options.sort` may no longer reference a private or protected field the request has no access to. Such fields were removed from responses, but a client could still filter and sort by them and recover their values from which documents matched, for example with `GET /Model/count?query={"apiToken":{"$gte":"…"}}`. These requests are now rejected with `400` and the message `excluded_field_in_query` — CWE-200, CWE-203. [GHSA-xp96-5gg4-rm9h]
  - the check covers fields nested in `$and`, `$or`, `$nor`, `$not`, `$elemMatch` and `$all`, field references in `$expr`, and the `$$ROOT` and `$$CURRENT` variables. `$getField` and `$jsonSchema` are rejected on models that have excluded fields, the paths they read can not be told from the request.
  - it applies to `GET /Model`, `GET /Model/count`, `GET /Model/:id`, `GET /Model/:id/shallow`, `DELETE /Model` and to `populate` on create and update. For `populate`, the excluded fields of the populated model are used.
  - a parent of an excluded field can still be tested with `$elemMatch`, `$exists` and `$size` (`{"purchases":{"$elemMatch":{"item":"…"}}}` with `purchases.number` excluded), and its other children can be queried directly. Comparing or sorting by the parent as a whole is rejected.
  - **behaviour change:** clients that filtered or sorted by an excluded field without the access to read it now receive `400`. Requests with `private` access are unaffected.
- **security:** the default `onError` handler no longer sends the message of MongoDB driver errors to the client. The server writes these messages and quotes document data in them, so a failing `$expr` conversion (`{"$expr":{"$toInt":"$password"}}`) returned the value of a private field in the `400` response. The response now carries `name`, `code`, `codeName`, `ok` and the message `Database error`. Duplicate key errors (`E11000`) keep their `message`, `keyPattern` and `keyValue` — CWE-209. [GHSA-47jr-3pqf-jj96]
- **security:** private and protected fields are now removed from nested populated documents. Only the first level of `populate` was filtered, so `populate={"path":"customer","populate":{"path":"returns"}}` returned the excluded fields of the documents below it.
- **behaviour change:** the `access` function now also runs on `DELETE /Model`, where it decides which fields the delete query may filter by. It was not called on that route before.
- removed the `dot-prop` dependency, which is no longer used.

### 9.0.15

- **security:** the default `onError` handler no longer sends `reason`, `cause` or nested stack traces to the client. It removed the outer `stack` and the `reason` of each validation error, but not a top-level `reason`, so the response relied on `serialize-error` not emitting the stack of that nested error. Releases before 8.0.0 returned `reason.stack` for every query cast error (a malformed `_id`, for example), disclosing server file paths; 8.0.0 and later did not, and the handler now strips these properties explicitly — CWE-209. [GHSA-458w-52fm-563f]
- error responses for cast errors no longer contain the `reason` key, which was always empty on 9.x.

### 9.0.14

- **security:** `distinct` no longer discloses private or protected fields through overlapping paths. The check only compared the requested path verbatim, so a `distinct` on a parent of an excluded field (`distinct=contact` with `contact.phone` excluded), on a child of one, or with an array position in the path (`purchases.0.number`) returned the excluded values. Such requests now return `[]` — CWE-200. [GHSA-mw97-rqg3-p236]
- **security:** `distinct` is now ignored on `GET /Model/count` and `GET /Model/:id/shallow`. Both routes applied it without any check, which turned the query into a plain distinct and returned raw field values, private and protected ones included.
- **fix:** `DELETE /Model?distinct=…` answered 204 without deleting anything; `distinct` is now ignored there as well.
- **security:** upgrade `zod` to `^4.6.6`. Earlier versions can exhaust memory while validating oversized constrained collections, and zod validates the client-supplied query options. [GHSA-mrhx-c7xc-m3w5]
- updated dev dependencies; the integration tests no longer use the unmaintained `request` package, and TypeScript is now `^5.9.3` (required by the zod 4 type declarations).

### 9.0.13

- **ci:** drop the restify integration tests and the `restify` devDependency. restify (through v11) depends on the abandoned `spdy` → `http-deceiver`, which calls `process.binding('http_parser')` — a binding Node removed in v12 — so it cannot load on any supported Node version and was blocking the release build gate. The Express suite already runs the same integration tests. Restify support code in `src/` is unchanged.
- Note: `9.0.11` and `9.0.12` never reached npm because their release builds failed on the above issue; `9.0.13` is the first published release since `9.0.10` and carries the `9.0.11`/`9.0.12` security fixes below.

### 9.0.12

- **security:** bump `mongoose` to `^8.22.1` (lockfile relocked to 8.24.1), resolving three advisories in the runtime dependency — one critical and two high (prototype-pollution / search-injection fixes landed in 8.8.3, 8.9.5 and 8.22.1). Consumers on the previous `^8.2.1` range already resolved to a patched 8.x on fresh installs; this raises the floor and pins the committed lockfile.
- **ci:** run the publish workflow on Node 24. The release build gate and publish step previously used EOL Node versions, causing the release workflow to fail.

### 9.0.11

- **security:** block server-side JavaScript operators (`$where`, `$function`, `$accumulator`) in the user-supplied `query` parameter and in `populate.match`. Unfiltered query operators allowed an unauthenticated caller to execute JavaScript on the MongoDB server (denial of service via long-running predicates and boolean-based field exfiltration) — NoSQL injection, CWE-943/CWE-94. The check is recursive, so a `$function`/`$accumulator` nested inside `$expr` is rejected as well. [GHSA-5r4m-2pw8-7gvw]
- **security:** `allowRegex` is now enforced structurally against the parsed query object. It could previously be bypassed by sending the query as nested/bracketed parameters (`?query[field][$regex]=…`) instead of a JSON string.
- updated dependencies (rollup 3.30.0, flatted 3.4.2, picomatch 2.3.2)

### 7.0.0

> **This release requires mongoose 6.x**

- updated mongoose to version 6.x

### 6.0.0

> **This release requires mongoose ~5.8**

- updated mongoose to version 5.8

### 5.0.0

- dropped support for Node 4 and added support for Node 10
- removed query operator parsing [#285](https://github.com/florianholzapfel/express-restify-mongoose/issues/285)
- moved request query in req.erm.query [#299](https://github.com/florianholzapfel/express-restify-mongoose/issues/299) [#353](https://github.com/florianholzapfel/express-restify-mongoose/issues/353)
- removed `next` from postProcess [#334](https://github.com/florianholzapfel/express-restify-mongoose/issues/334)
- added error when skip and/or limit is not a valid integer
- removed `_id` tinkering [#326](https://github.com/florianholzapfel/express-restify-mongoose/issues/326)
- removed dependency on `async`

### 4.3.0

- added support for async `outputFn` by returning a Promise

### 4.2.2

- removed dependency on `lodash`, use specific modules and native methods when possible [#352](https://github.com/florianholzapfel/express-restify-mongoose/pull/352)

### 4.2.1

- fixed issue [#294](https://github.com/florianholzapfel/express-restify-mongoose/issues/294)

### 4.2.0

- removed `compile` step, code now runs natively on Node 4+ and `babel` is only used for coverage

### 4.1.1

- fixed `distinct` queries when `options.totalCountHeader` is enabled

### 4.1.0

- improved sync error handling in `buildQuery` by wrapping in a promise
- fixed crash when `distinct` and `sort` operators were used in the same query

### 4.0.0

- improved default error middleware by serializing error objects and removing stack traces
- fixed Mongoose async middleware error propagation
- fixed requests to always set `req.erm.statusCode`
- removed `statusCode` from error object and response body
- removed undocumented `outputFn` parameter, use `req.erm.result` and `req.erm.statusCode`

### 3.2.0

- added an option to disable regex operations ([#195](https://github.com/florianholzapfel/express-restify-mongoose/issues/195))
- fixed queries with an `idProperty` resulting in a `CastError` to return `404` instead of `400` ([#184](https://github.com/florianholzapfel/express-restify-mongoose/issues/184))
- fixed query parser to handle geospatial operators ([#187](https://github.com/florianholzapfel/express-restify-mongoose/issues/187))

### 3.1.0

- critical security fix with the `distinct` operator, see [issue #252](https://github.com/florianholzapfel/express-restify-mongoose/issues/252) for details

### 3.0.0

- ported source to ES2015, compiled and published as ES5 with Babel
- document filtering is now done right before output allowing access to the full document in post middleware
- removed `options.lowercase` and `options.plural`, use `options.name = require('inflection').pluralize('modelName').toLowerCase()`

### 2.0.0

- changed `serve` to no longer returns an Express 4 router, now returns the resource's base path (ie.: `/api/v1/Customer`)
- changed `options.private` and `options.protected` to no longer accept comma separated fields, pass an array instead
- removed `options.excluded`, use `options.private`
- removed support for querying directly with query parameters, use `url?query={"name":"hello"}`
- removed $and and $or query parameters, use `url?query={"$or":[...]}`
- removed `prereq`, use `preMiddleware` instead
- changed `postCreate`, `postUpdate`, and `postDelete` signatures to `(req, res, next)`
- deprecated `outputFn`'s `data` parameter, data now available on `req.erm.result` and `req.erm.statusCode`

### 1.0.0

> **This release requires mongoose ~4**

- updated mongoose to version 4
- removed `fullErrors`, implement a custom `onError` handler instead
- removed `strict` option, allows DELETE without id and POST with id, disallows PUT without id
- async `prereq` and `access` now use the standard `(err, data)` callback signature
- `access` will throw an exception when an unsupported value is passed
- changed `outputFn`'s signature to: `(req, res, { result: result, statusCode: statusCode })`

### 0.7.0

> **This release requires mongoose ~3**
