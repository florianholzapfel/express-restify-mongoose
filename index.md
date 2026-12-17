---
layout: default
version: 5
---

## Getting started
------------------

**package.json**

```js
{
  "dependencies": {
    "express-restify-mongoose": "^5.0.0",
    "mongoose": "^4.0.0"
  }
}
```

**From the command line**

```js
npm install express-restify-mongoose --save
```

> While the source and examples are now written in ES2015, the module is transpiled and published as ES5 using Babel and remains fully compatible with Node 0.10 and newer.

### Express 4 app

This snippet...

```js
const express = require('express')
const bodyParser = require('body-parser')
const methodOverride = require('method-override')
const mongoose = require('mongoose')
const restify = require('express-restify-mongoose')
const app = express()
const router = express.Router()

app.use(bodyParser.json())
app.use(methodOverride())

mongoose.connect('mongodb://localhost:27017/database')

restify.serve(router, mongoose.model('Customer', new mongoose.Schema({
  name: { type: String, required: true },
  comment: { type: String }
})))

app.use(router)

app.listen(3000, () => {
  console.log('Express server listening on port 3000')
})
```

...automatically generates those endpoints.

```
GET http://localhost/api/v1/Customer/count
GET http://localhost/api/v1/Customer
POST http://localhost/api/v1/Customer
DELETE http://localhost/api/v1/Customer

GET http://localhost/api/v1/Customer/:id
GET http://localhost/api/v1/Customer/:id/shallow
PUT http://localhost/api/v1/Customer/:id
POST http://localhost/api/v1/Customer/:id
PATCH http://localhost/api/v1/Customer/:id
DELETE http://localhost/api/v1/Customer/:id
```

> `PUT` and `POST http://localhost/api/v1/Customer/:id` are deprecated. Both update a document as `PATCH` does: they set the fields of the request, `PUT` does not replace the document. Use `PATCH` instead. In a future major version, `POST` to update a document will be removed and `PUT` will replace the document. With the [methods](#methods) option the two routes can be left out.

### Usage with [request](https://www.npmjs.com/package/request)

```js
const request = require('request')

request.get({
  url: '/api/v1/Model',
  qs: {
    query: JSON.stringify({
      $or: [{
        name: '~Another'
      }, {
        $and: [{
          name: '~Product'
        }, {
          price: '<=10'
        }]
      }],
      price: 20
    })
  }
})
```

## Creating and deleting several documents
-----------

`POST /Model` takes an array of documents as well as a single one. The response is an array of the documents that were created.

```sh
curl -X POST http://localhost:3000/api/v1/Customer \
  -H "Content-Type: application/json" \
  -d '[{"name":"John"},{"name":"Mike"}]'
```

> The request is not atomic. Every document is saved on its own: when one of them is invalid the response is an error, but the others may have been created. Set [bulkCreateErrors](#bulkcreateerrors) to learn which ones.

[preCreate](#precreate), [access](#access) and [postCreate](#postcreate) run once per request, not once per document. `req.body` and `req.erm.result` are arrays then, a middleware that reads them has to handle both.

`DELETE /Model` deletes all documents that match the [query](#query). The value has to be URL encoded, as `--data-urlencode` does:

```sh
curl -G -X DELETE http://localhost:3000/api/v1/Customer \
  --data-urlencode 'query={"_id":{"$in":["<id>","<id>"]}}'
```

> Without a `query`, every document the [contextFilter](#contextfilter) lets through is deleted. To not offer this route, leave `delete` out of the [methods](#methods) option.

There is no route that updates several documents, use `PATCH /Model/:id` for each of them.

## Querying
-----------

All the following parameters (sort, skip, limit, query, populate, select and distinct) support the entire mongoose feature set.

> When passing values as objects or arrays in URLs, they must be valid JSON.

### Sort

Use `1` for ascending and `-1` for descending order.

```
GET /Customer?sort=name
GET /Customer?sort=-name
GET /Customer?sort={"name":1}
GET /Customer?sort={"name":-1}
```

### Skip

```
GET /Customer?skip=10
```

### Limit

Only overrides `options.limit` if the queried limit is lower.

```
GET /Customer?limit=10
```

### Query

Supports all operators ($regex, $gt, $gte, $lt, $lte, $ne, etc.)

```
GET /Customer?query={"name":"Bob"}
GET /Customer?query={"name":{"$regex":"^(Bob)"}}
GET /Customer?query={"age":{"$gt":12}}
GET /Customer?query={"age":{"$gte":12}}
GET /Customer?query={"age":{"$lt":12}}
GET /Customer?query={"age":{"$lte":12}}
GET /Customer?query={"age":{"$ne":12}}
```

### Text search

A model with a [text index](https://www.mongodb.com/docs/manual/core/indexes/index-types/index-text/) is searched with `$text` in the query.

```js
const ProductSchema = new mongoose.Schema({
  name: String
})

ProductSchema.index({ name: 'text' })
```

```
GET /Product?query={"$text":{"$search":"deli"}}
```

The documents that match are returned in no particular order. To return them by relevance, sort by the text score, and select it to have it in the response. The value is `{"$meta":"textScore"}`, the name it is given is up to the request, `score` here.

```
GET /Product?query={"$text":{"$search":"deli"}}&sort={"score":{"$meta":"textScore"}}
GET /Product?query={"$text":{"$search":"deli"}}&select={"score":{"$meta":"textScore"}}&sort={"score":{"$meta":"textScore"}}
```

Response to the second request:

```js
[{
  _id: '5f1d7f3c2b1e4a0017a3c9d1',
  name: 'Deli deli counter',
  score: 1.5
}, {
  _id: '5f1d7f3c2b1e4a0017a3c9d2',
  name: 'Deli sandwich',
  score: 0.75
}]
```

- With the score as the only key of `select`, the documents are returned whole. Next to selected fields, `select={"name":1,"score":{"$meta":"textScore"}}`, only those are returned.
- In `sort`, the score can be followed by fields: `sort={"score":{"$meta":"textScore"},"name":1}`.
- A request with the score and without `$text` in its query is answered with `400`.
- No other value of `$meta` is accepted, and the sort of a `populate` does not take the score.
- The score is not returned under the name of a [private](#private) or [protected](#protected) field the request has no access to, and a sort under such a name is answered with `400`.

`$text` searches every field of the text index. Since 9.1.1 it is answered with `400` and `excluded_field_in_query` when the request has no access to one of them, a [private](#private) or [protected](#protected) field or one with `select: false`.

The fields are read from the index in the schema. When the model has fields the request has no access to and no schema declares a text index, `$text` is refused as well. Declare an index that was created in the database in the schema too, with the `autoIndex: false` option of the schema if mongoose should not create it.

After a field is removed from the text index in the schema, drop the old index in the database. MongoDB keeps it, and `$text` still searches the field.

### Populate

[Population](http://mongoosejs.com/docs/populate.html) is the process of automatically replacing the specified paths in the document with document(s) from other collection(s).

```js
restify.serve(router, mongoose.model('Invoice', new mongoose.Schema({
  customer: [{ type: mongoose.Schema.Types.ObjectId }],
  products: [{ type: mongoose.Schema.Types.ObjectId }]
})))
```

Works with create, read and update operations.

```
GET/POST/PUT /Invoices?populate=customer
GET/POST/PUT /Invoices?populate={"path":"customer"}
GET/POST/PUT /Invoices?populate=[{"path":"customer"},{"path":"products"}]
```

### Select

```
GET /Customer?select=name
GET /Customer?select=-name
GET /Customer?select={"name":1}
GET /Customer?select={"name":0}
```

### Distinct

If the field is private or protected and the request does not have appropriate access, an empty array is returned.

```
GET /Customer?distinct=name
```

## Reference
------------

### serve

```js
const uri = restify.serve(router, model[, options])

// uri = '/api/v1/Model'
```

**router**: `express.Router()` instance (Express 4), `app` object (Express 3) or `server` object (restify)

**model**: mongoose model

**options**: object <span class="label label-primary">type</span><span class="label label-success">default</span><span class="label label-info">version</span>

> When <span class="label label-info">version</span> is unspecified, the feature is available in the initial major release (4.0.0)

- [prefix](#prefix)
- [version](#version)
- [idProperty](#idproperty)
- [restify](#restify)
- [name](#name)
- [allowRegex](#allowregex)
- [runValidators](#runvalidators)
- [upsert](#upsert)
- [bulkCreateErrors](#bulkcreateerrors)
- [readPreference](#readpreference)
- [totalCountHeader](#totalcountheader)
- [private](#private)
- [protected](#protected)
- [lean](#lean)
- [updateOperators](#updateoperators)
- [findOneAndUpdate](#findoneandupdate)
- [findOneAndRemove](#findoneandremove)
- [updateDeep](#updatedeep)
- [methods](#methods)
- [preMiddleware](#premiddleware)
- [preCreate](#precreate)
- [preRead](#preread)
- [preUpdate](#preupdate)
- [preDelete](#predelete)
- [access](#access)
- [contextFilter](#contextfilter)
- [postCreate](#postcreate)
- [postRead](#postread)
- [postUpdate](#postupdate)
- [postDelete](#postdelete)
- [outputFn](#outputfn)
- [postProcess](#postprocess)
- [onError](#onerror)

#### prefix
<span class="label label-primary" title="type">string</span><span class="label label-success" title="default">/api</span>

Path to prefix to the REST endpoint.

#### version
<span class="label label-primary" title="type">string</span><span class="label label-success" title="default">/v1</span>

API version that will be prefixed to the rest path. If prefix or version contains `/:id`, then that will be used as the location to search for the id.

##### Example

Generates `/api/v1/Entities/:id/Model` and `/api/v1/Entities/Model` for all pertinent methods.

```js
version: '/v1/Entities/:id'
```

#### idProperty
<span class="label label-primary" title="type">string</span><span class="label label-success" title="default">_id</span>

`findById` will query on the given property.

#### restify
<span class="label label-primary" title="type">boolean</span><span class="label label-success" title="default">false</span>

Enable support for [restify](https://www.npmjs.com/package/restify) instead of [express](https://www.npmjs.com/package/express).

#### name
<span class="label label-primary" title="type">string</span><span class="label label-success" title="default">model name</span>

Endpoint name

#### allowRegex
<span class="label label-primary" title="type">boolean</span><span class="label label-success" title="default">true</span>

Whether or not regular expressions should be executed. Setting it to `true` will protect against ReDoS, see [issue #195](https://github.com/florianholzapfel/express-restify-mongoose/issues/195) for details.

#### runValidators
<span class="label label-primary" title="type">boolean</span><span class="label label-success" title="default">false</span>

Whether or not mongoose should run schema validators when using `findOneAndUpdate`. For more information, [read the mongoose docs](http://mongoosejs.com/docs/validation.html#update-validators).

#### upsert
<span class="label label-primary" title="type">boolean</span><span class="label label-success" title="default">false</span>

Whether `POST`, `PUT` and `PATCH /Model/:id` create the document if there is none with the id. This is useful for documents a client stores without knowing whether they exist, the settings of a user for example.

The document is created by the update, not as `POST /Model` creates one:

- The request is answered with `200`, not `201`, and runs [preUpdate](#preupdate), not [preCreate](#precreate).
- Required fields the request leaves out are not checked, the document is created without them. This is also the case with [runValidators](#runvalidators), which only validates the fields of the request.
- It has no effect with `findOneAndUpdate: false`.
- With a [contextFilter](#contextfilter), the document is created with the fields the filter compares for equality. A request for a document the filter hides is answered with `400`.

##### Example

```js
restify.serve(router, Settings, {
  upsert: true
})
```

Response to `PATCH /Settings/5f1d7f3c2b1e4a0017a3c9d1` with `{ "theme": "dark" }`, when there is no such document:

```js
{
  _id: '5f1d7f3c2b1e4a0017a3c9d1',
  theme: 'dark'
}
```

#### bulkCreateErrors
<span class="label label-primary" title="type">boolean</span><span class="label label-success" title="default">false</span><span class="label label-info" title="version">9.2.0</span>

Whether `POST /Model` with an array answers with the result of every document, in the order of the request. Without it the response is the first error, although the other documents may have been created. See [creating several documents](#creating-and-deleting-several-documents).

- The status of the response is `201` when all documents were created and `207` when at least one was not, also when none was.
- A single document is answered as without the option.
- In [postCreate](#postcreate), `req.erm.result` holds the created documents and `req.erm.createErrors` the `index` and `error` of the others. It is not called when no document was created. When it changes the number of documents in `req.erm.result`, that is sent as it is.
- [onError](#onerror) is not called for the error of a document. An error of the request as a whole, such as a [populate](#populate) that can not be resolved, is still answered by `onError`, after the documents were created.
- An error thrown by a `post('save')` hook is reported for its document, although that one was saved.

##### Example

```js
restify.serve(router, Customer, {
  bulkCreateErrors: true
})
```

Response to `POST /Customer` with `[{ "name": "John" }, {}]`, when `name` is required:

```js
[
  { status: 201, document: { _id: '5f1d7f3c2b1e4a0017a3c9d1', name: 'John' } },
  { status: 400, error: { name: 'ValidationError', message: '...' } }
]
```

#### readPreference
<span class="label label-primary" title="type">string</span><span class="label label-success" title="default">primary</span>

Determines the MongoDB nodes from which to read. For more information, [read the mongoose docs](http://mongoosejs.com/docs/api.html#query_Query-read).

#### totalCountHeader
<span class="label label-primary" title="type">boolean|string|function (req)</span><span class="label label-success" title="default">false</span>

When `totalCountHeader: true`, execute a count query on `GET /Model` requests ignoring limit and skip and setting the result in the a response header. It can also be set to a string to allow for a custom header. This is useful when it's necessary to know in advance how many matching documents exist.

It can also be set to a function to decide for each request. The function is called with the request, once for each `GET /Model`, and returns `true`, a string or `false`. When it returns `false`, the count query is not executed. This is useful when the count is too slow for some requests, on a large collection for example. The function is not called for `distinct` queries, which never send a count.

##### Examples

**Boolean**

```js
totalCountHeader: true
```

Response:

```js
Headers: {
  'X-Total-Count': 5
}
```

**String**

```js
totalCountHeader: 'X-Custom-Count-Header'
```

Response:

```js
Headers: {
  'X-Custom-Count-Header': 5
}
```

**Function**

```js
// No count for requests that do not filter
totalCountHeader: (req) => Boolean(req.erm.query && req.erm.query.query)
```

Response to `GET /Customer?query={"age":{"$gt":30}}`:

```js
Headers: {
  'X-Total-Count': 5
}
```

Response to `GET /Customer`: no count header, no count query.

#### private
<span class="label label-primary" title="type">array</span>

Array of fields which are only to be returned by queries that have `private` access.

##### Example

Defined in options

```js
private: ['topSecret', 'fields']
```

Defined in mongoose schema

```js
new Schema({
  topSecret: { type: String, access: 'protected' },
  fields: { type: String, access: 'protected' }
})
```

#### protected
<span class="label label-primary" title="type">array</span>

Array of fields which are only to be returned by queries that have `private` or `protected` access.

##### Examples

Defined in options

```js
protected: ['somewhatSecret', 'keys']
```

Defined in mongoose schema

```js
new Schema({
  somewhatSecret: { type: String, access: 'protected' },
  keys: { type: String, access: 'protected' }
})
```

#### lean
<span class="label label-primary" title="type">boolean</span><span class="label label-success" title="default">true</span>

Whether or not mongoose should use `.lean()` to convert results to plain old JavaScript objects. This is bad for performance, but allows returning virtuals, getters and setters.

#### updateOperators
<span class="label label-primary" title="type">array</span><span class="label label-success" title="default">[]</span>

The [update operators](https://www.mongodb.com/docs/manual/reference/operator/update/) `PATCH /Model/:id` accepts. By default there are none: the body of a request is a document, and its fields are set.

| Operator | What it does |
|---|---|
| `$set` | Sets fields, as a body without operators does |
| `$unset` | Removes fields |
| `$inc` | Adds to a number |
| `$push` | Adds a value to an array, or the values of `$each` |
| `$addToSet` | Adds a value to an array unless it is there, or the values of `$each` |
| `$pull` | Removes the elements of an array that are equal to a value, that are in the list of `$in`, or whose keys are equal to values |
{: .table}

A body is either a document or made of operators. A request is answered with `400` and the message `invalid_update_operators` when its body mixes both, uses an operator that is not in the option, uses another modifier or query operator than those above, or when it is a `POST` or `PUT`.

[private](#private) and [protected](#protected) fields are left out as they are from a document:

- A path that writes such a field is left out, and so are the fields of an element that `$push` adds.
- `$unset` and `$inc` leave out a parent of such a field as well.
- `$addToSet` does not add to an array whose elements have such a field.
- A condition of `$pull` on such a field is answered with `400`.

`$inc` is not checked by [runValidators](#runvalidators), a `min` or `max` of the schema does not hold for it.

The option needs [findOneAndUpdate](#findoneandupdate).

##### Example

```js
updateOperators: ['$unset', '$inc', '$addToSet', '$pull']
```

Request `PATCH /Customer/:id`:

```js
{
  $unset: { comment: '' },
  $inc: { visits: 1 },
  $addToSet: { tags: { $each: ['new', 'vip'] } },
  $pull: { purchases: { item: '5f1d7f3c2b1e4a0017a3c9d1' } }
}
```

#### findOneAndUpdate
<span class="label label-primary" title="type">boolean</span><span class="label label-success" title="default">true</span>

Whether to use `.findOneAndUpdate()` or `.findById()` and then `.save()`, allowing document middleware to be called. For more information regarding mongoose middleware, [read the docs](http://mongoosejs.com/docs/middleware.html).

#### findOneAndRemove
<span class="label label-primary" title="type">boolean</span><span class="label label-success" title="default">true</span>

Whether to use `.findOneAndRemove()` or `.findById()` and then `.remove()`, allowing document middleware to be called. For more information regarding mongoose middleware, [read the docs](http://mongoosejs.com/docs/middleware.html).

#### updateDeep
<span class="label label-primary" title="type">boolean</span><span class="label label-success" title="default">true</span><span class="label label-info" title="version">9.0.4</span>

Whether an update merges a nested object of the request into the stored one, or replaces it.

With `true`, the default, only the fields the request names are written. An update with `{ info: { bmi: 22 } }` writes `info.bmi` and leaves every other field of `info` as it is. A field of a nested object can not be removed this way.

With `false`, a nested object of the request replaces the stored one: the fields of `info` the request leaves out are removed. Fields at the top level of the document are not affected, they are only written if the request names them.

In both cases a key with dots, `{ "info.bmi": 22 }`, writes that one field. The option applies to `POST`, `PUT` and `PATCH /Model/:id`, with every value of [findOneAndUpdate](#findoneandupdate).

> With `updateDeep: false`, a request replaces nested objects that hold [private](#private) or [protected](#protected) fields as well. A client without access can not set such a field, it is left out of the request, but the nested object is stored without it: the value is lost. Keep the default if a nested object has private or protected fields that clients without access update.

##### Example

```js
restify.serve(router, Customer, {
  updateDeep: false
})
```

The stored document

```js
{
  name: 'Bob',
  info: {
    bmi: 33,
    weight: 100
  }
}
```

after `PATCH /Customer/:id` with `{ "info": { "bmi": 22 } }`

```js
// updateDeep: true
{
  name: 'Bob',
  info: {
    bmi: 22,
    weight: 100
  }
}

// updateDeep: false
{
  name: 'Bob',
  info: {
    bmi: 22
  }
}
```

#### methods
<span class="label label-primary" title="type">array</span><span class="label label-success" title="default">all routes</span>

The routes that are registered for the model. A route that is left out does not exist: the request is answered by the application, with a `404` on Express, instead of by a middleware of the route. By default all routes are registered.

| Name | Route |
|---|---|
| `get` | `GET /Model` |
| `getCount` | `GET /Model/count` |
| `getOne` | `GET /Model/:id` |
| `getShallow` | `GET /Model/:id/shallow` |
| `post` | `POST /Model` |
| `postOne` | `POST /Model/:id` |
| `put` | `PUT /Model/:id` |
| `patch` | `PATCH /Model/:id` |
| `delete` | `DELETE /Model` |
| `deleteOne` | `DELETE /Model/:id` |
{: .table}

`serve` throws on a name that is not in this list. The order of the names does not matter.

> Without `getCount`, `GET /Model/count` is a request for the document with the id `count` if `getOne` is registered.

##### Example

A model that can only be read

```js
methods: ['get', 'getCount', 'getOne', 'getShallow']
```

Response to `DELETE /Customer/:id`: `404`, the route does not exist.

#### preMiddleware
<span class="label label-primary" title="type">(req, res, next) => {}</span>

Middleware that runs before [preCreate](#preCreate), [preRead](#preRead), [preUpdate](#preUpdate) and [preDelete](#preDelete).

##### Example

```js
preMiddleware: (req, res, next) => {
  performAsyncLogic((err) => {
    next(err)
  })
}
```

#### preCreate
<span class="label label-primary" title="type">(req, res, next) => {}</span>

Middleware that runs before creating a resource. `req.body` is an array when the request [creates several documents](#creating-and-deleting-several-documents).

```js
preCreate: (req, res, next) => {
  performAsyncLogic((err) => {
    next(err)
  })
}
```

#### preRead
<span class="label label-primary" title="type">(req, res, next) => {}</span>

Middleware that runs before reading a resource.

```js
preRead: (req, res, next) => {
  performAsyncLogic((err) => {
    next(err)
  })
}
```

#### preUpdate
<span class="label label-primary" title="type">(req, res, next) => {}</span>

Middleware that runs before updating a resource.

```js
preUpdate: (req, res, next) => {
  performAsyncLogic((err) => {
    next(err)
  })
}
```

When `findOneAndUpdate: false`, the document is available which is useful for authorization as well as setting values.

```js
findOneAndUpdate: false,
preUpdate: (req, res, next) => {
  if (req.erm.document.user !== req.user._id) {
    return res.sendStatus(401)
  }

  req.erm.document.set('lastRequestAt', new Date())

  next()
}
```

#### preDelete
<span class="label label-primary" title="type">(req, res, next) => {}</span>

Middleware that runs before deleting a resource.

```js
preDelete: (req, res, next) => {
  performAsyncLogic((err) => {
    next(err)
  })
}
```

When `findOneAndRemove: false`, the document is available which is useful for authorization as well as performing non-destructive removals.

```js
findOneAndRemove: false,
preDelete: (req, res, next) => {
  if (req.erm.document.user !== req.user._id) {
    return res.sendStatus(401)
  }

  req.erm.document.deletedAt = new Date()
  req.erm.document.save().then((doc) => {
    res.sendStatus(204)
  }).catch((err) => {
    options.onError(err, req, res, next)
  })
}
```

#### access
<span class="label label-primary" title="type">(req[, done]) => {}</span>

Returns or yields 'private', 'protected' or 'public'. It is called on GET, POST and PUT requests and filters out the fields defined in [private](#private) and [protected](#protected).

##### Examples

Sync

```js
access: (req) => {
  if (req.isAuthenticated()) {
    return req.user.isAdmin ? 'private' : 'protected'
  } else {
    return 'public'
  }
}
```

Async

```js
access: (req, done) => {
  performAsyncLogic((err, result) => {
    done(err, result ? 'public' : 'private')
  })
}
```

#### contextFilter
<span class="label label-primary" title="type">(model, req, done) => {}</span>

Allows request specific filtering.

##### Example

```js
contextFilter: (model, req, done) => {
  done(model.find({
    user: req.user._id
  }))
}
```

#### postCreate
<span class="label label-primary" title="type">(req, res, next) => {}</span>

Middleware that runs after successfully creating a resource. The unfiltered document is available on `req.erm.result`, or an array of them when the request [creates several documents](#creating-and-deleting-several-documents).

```js
postCreate: (req, res, next) => {
  const result = req.erm.result         // unfiltered document or object
  const statusCode = req.erm.statusCode // 201, or 207 with bulkCreateErrors

  performAsyncLogic((err) => {
    next(err)
  })
}
```

#### postRead
<span class="label label-primary" title="type">(req, res, next) => {}</span>

Middleware that runs after successfully reading a resource. The unfiltered document(s), or object(s) when `lean: false`, is available on `req.erm.result`.

```js
postRead: (req, res, next) => {
  const result = req.erm.result         // unfiltered document, object or array
  const statusCode = req.erm.statusCode // 200

  performAsyncLogic((err) => {
    next(err)
  })
}
```

#### postUpdate
<span class="label label-primary" title="type">(req, res, next) => {}</span>

Middleware that runs after successfully updating a resource. The unfiltered document, or object when `lean: false`, is available on `req.erm.result`.

```js
postUpdate: (req, res, next) => {
  const result = req.erm.result         // unfiltered document or object
  const statusCode = req.erm.statusCode // 200

  performAsyncLogic((err) => {
    next(err)
  })
}
```

#### postDelete
<span class="label label-primary" title="type">(req, res, next) => {}</span>

Middleware that runs after successfully deleting a resource.

```js
postDelete: (req, res, next) => {
  const result = req.erm.result         // undefined
  const statusCode = req.erm.statusCode // 204

  performAsyncLogic((err) => {
    next(err)
  })
}
```

#### outputFn
<span class="label label-primary" title="type">(req, res) => {}</span><span class="label label-info">4.3 (Promise support)</span>

Function used to output the result. The filtered object is available on `req.erm.result`. Using the async version allows handling errors through [onError](#onerror).

##### Examples

Sync

```js
outputFn: (req, res) => {
  const result = req.erm.result         // filtered object
  const statusCode = req.erm.statusCode // 200 or 201

  res.status(statusCode).json(result)
}
```

Async (using promises)

```js
outputFn: (req, res) => {
  return performAsyncLogic().then() => {
    const result = req.erm.result         // filtered object
    const statusCode = req.erm.statusCode // 200 or 201

    return res.status(statusCode).json(result)
  })
}
```

Async (using async/await)

```js
outputFn: async (req, res) => {
  const asyncLogicResult = await performAsyncLogic()

  const result = req.erm.result         // filtered object
  const statusCode = req.erm.statusCode // 200 or 201

  return res.status(statusCode).json(result)
}
```

#### postProcess
<span class="label label-primary" title="type">(req, res) => {}</span>

Middleware that is called after output, useful for logging. The filtered object is available on `req.erm.result`.

> Not guaranteed to execute after output if async operations are performed inside `outputFn`

```js
postProcess: (req, res) => {
  const result = req.erm.result         // filtered object
  const statusCode = req.erm.statusCode // 200 or 201

  console.info(`${req.method} ${req.path} request completed with status code ${statusCode}`)
}
```

#### onError
<span class="label label-primary" title="type">(err, req, res, next) => {}</span><span class="label label-success" title="default">serialize the entire error, except stack</span>

> Leaving this as default may leak information about your database

Function used to output an error.

##### Example

```js
onError: (err, req, res, next) => {
  const statusCode = req.erm.statusCode // 400 or 404

  res.status(statusCode).json({
    message: err.message
  })
}
```

### defaults

```js
restify.defaults(options)
```

**options**: same as above, sets this object as the defaults for anything served afterwards
