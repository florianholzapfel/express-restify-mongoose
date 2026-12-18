# express-restify-mongoose

Easily create a flexible REST interface for mongoose models.

[![Build Status](https://github.com/florianholzapfel/express-restify-mongoose/actions/workflows/node.js.yml/badge.svg)](https://github.com/florianholzapfel/express-restify-mongoose/actions/workflows/node.js.yml)
[![npm version](https://badge.fury.io/js/express-restify-mongoose.svg)](https://badge.fury.io/js/express-restify-mongoose)

## Getting started

```sh
npm install express-restify-mongoose mongoose --save
```

`mongoose` is a peer dependency: the library uses the version your application installs. See [Compatibility](#compatibility) for the supported versions.

## Documentation

[https://florianholzapfel.github.io/express-restify-mongoose/](https://florianholzapfel.github.io/express-restify-mongoose/)

## Compatibility

| This library |  Mongoose   |   MongoDB   |  NodeJS
| ------------ | ----------- | ----------- | --------
| >= 9.2.0     | 8.x, 9.x    | 5.x - 8.x   | >=22
| >= 9.0.14    | 8.x         | 5.x - 8.x   | >=22
| >= 9.0.0     | 8.x         | 3.6.x - 7.x | >=16
| >= 8.0.0     | 6.x         | 3.6.x - 6.x | >=18
| >= 7.0.0     | 6.x         | 3.6.x - 6.x | >=14
| >= 6.0.0     | 5.8.0 - 6.x | 3.6.x - 6.x | >=6
| >= 1.0.0     | 4.x         | 2.4 - 3.4   | >=0.10
| 0.7.5        | 3.x         | 2.4 - 3.0   | *

### Mongoose 9

Mongoose 8.22.1 and later and 9.12.0 and later are supported. Earlier releases of mongoose 9 depend on a version of the `mongodb` driver with a critical vulnerability, and so do all releases of mongoose 8. Use 9.13.0 or later if you can: 9.12 still has a driver with a vulnerability of medium severity, [GHSA-c5cf-gf4q-92vj](https://github.com/advisories/GHSA-c5cf-gf4q-92vj).

Versions of this library up to 9.1.1 must not be used with mongoose 9: they populate arrays of references with documents that a `contextFilter` hides.

Some responses differ between mongoose 8 and 9, the messages of cast errors for example. They are listed in the [changelog](CHANGELOG.md).

### Express 5

Express 5 no longer parses query parameters in bracket notation by default. `sort[name]=1` or `select[0]=name` are not read as an object or an array, and are ignored. Set the query parser that Express 4 uses to keep them working:

```js
app.set("query parser", "extended");
```

Parameters sent as JSON, such as `sort={"name":1}`, work with both parsers.

## Creating and deleting several documents

`POST /Model` takes an array of documents as well as a single one. The response is an array of the documents that were created:

```sh
curl -X POST http://localhost:3000/api/v1/Customer \
  -H "Content-Type: application/json" \
  -d '[{"name":"John"},{"name":"Mike"}]'
```

- The request is not atomic. Every document is saved on its own: when one of them is invalid the response is an error, but the others may have been created. Set `bulkCreateErrors` to learn which ones, see below.
- `preCreate`, `access` and `postCreate` run once per request, not once per document. `req.body` and `req.erm.result` are arrays then, a middleware that reads them has to handle both.

With the option `bulkCreateErrors: true` the response tells what became of each document, in the order of the request:

```js
restify.serve(router, Customer, { bulkCreateErrors: true });
```

```json
[
  { "status": 201, "document": { "_id": "<id>", "name": "John" } },
  { "status": 400, "error": { "name": "ValidationError", "message": "..." } }
]
```

- The status of the response is `201` when all documents were created and `207` when at least one was not, also when none was.
- A single document is answered as without the option.
- `req.erm.result` holds the created documents in `postCreate`, and `req.erm.createErrors` the `index` and `error` of the others. `postCreate` is not called when no document was created. When it changes the number of documents in `req.erm.result`, that is sent as it is.
- `onError` is not called for the error of a document. An error of the request as a whole, such as a `populate` that can not be resolved, is still answered by `onError`, after the documents were created.
- An error thrown by a `post("save")` hook is reported for its document, although that one was saved.

`DELETE /Model` deletes all documents that match the `query`. The value has to be URL encoded, as `--data-urlencode` does:

```sh
curl -G -X DELETE http://localhost:3000/api/v1/Customer \
  --data-urlencode 'query={"_id":{"$in":["<id>","<id>"]}}'
```

Without a `query`, every document the `contextFilter` lets through is deleted.

There is no route that updates several documents, use `PATCH /Model/:id` for each of them.

## Before going to production

`serve(router, Model)` without options is meant to get started. It registers every route, for everyone, and puts no bound on what a request costs:

- `GET /Model` returns all documents of the collection in one response.
- a `query` runs for as long as MongoDB takes, also one with `$regex` or `$expr` that reads every document.
- `DELETE /Model` without a `query` deletes all documents.

The options that restrict this are all off by default. Set them for every model that is reachable by clients you do not trust:

```js
restify.serve(router, Customer, {
  // Who the request is from, before anything is read or written
  preMiddleware: authenticate,
  // The most documents a response contains, whatever `limit` the request asks for
  limit: 100,
  // The time a query may take, in milliseconds, also those of a `populate`
  maxTimeMS: 2000,
  // No `$regex` and no other operator that matches a regular expression
  allowRegex: false,
  // Only the routes the application needs, here without `DELETE /Model`
  methods: ["get", "getCount", "getOne", "post", "patch", "deleteOne"],
});
```

| Option          | Default    | Without it                                                              |
| --------------- | ---------- | ----------------------------------------------------------------------- |
| `preMiddleware` | none       | every route is open to everyone                                         |
| `limit`         | none       | a response has as many documents as the query matches                   |
| `maxTimeMS`     | none       | a query is not stopped                                                  |
| `allowRegex`    | `true`     | a request can match fields against a regular expression of its choosing |
| `methods`       | all routes | `DELETE /Model` and the deprecated `POST /Model/:id` are served         |

- Which documents a request may read, change and delete is decided by `contextFilter`, and which fields by `private`, `protected` and `access`. Without them every document is returned with all its fields.
- The size of a request body is bounded by the body parser of the application, not by this library.

## Contributing

Found a bug or have a suggestion to make? Have a look at [issues or open a new one](https://github.com/florianholzapfel/express-restify-mongoose/issues).

Found a security problem? Please read the [security policy](SECURITY.md) first. Advisories from accounts with an empty profile are closed without review.

Everyone is welcome to contribute code by [creating a pull request](https://github.com/florianholzapfel/express-restify-mongoose/pulls). The code is checked with ESLint and formatted with [Prettier](https://prettier.io/), with its default options.

### Development

You need Node.js 22 or later, [Yarn](https://classic.yarnpkg.com/) 1.x and, for the integration tests, a running MongoDB.

```sh
yarn --frozen-lockfile
yarn lint
yarn format:check
yarn tsc
yarn build
yarn test
```

- `yarn format` formats the code.
- The tests import the compiled code from `dist/`. Every test script compiles it first; `yarn build` also writes the type declarations.
- `yarn test:unit` needs no database.
- `yarn test:express` and `yarn test:filter` connect to `mongodb://localhost/database`, or to the URI in the environment variable `MONGO_URL`.
- `yarn test` runs all three.

Many thanks to all [contributors](https://github.com/florianholzapfel/express-restify-mongoose/graphs/contributors)!

## License (MIT)

```
Copyright (C) 2013 by Florian Holzapfel

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```
