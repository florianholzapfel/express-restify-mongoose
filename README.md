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
| >= 9.0.14    | 8.x         | 5.x - 8.x   | >=22
| >= 9.0.0     | 8.x         | 3.6.x - 7.x | >=16
| >= 8.0.0     | 6.x         | 3.6.x - 6.x | >=18
| >= 7.0.0     | 6.x         | 3.6.x - 6.x | >=14
| >= 6.0.0     | 5.8.0 - 6.x | 3.6.x - 6.x | >=6
| >= 1.0.0     | 4.x         | 2.4 - 3.4   | >=0.10
| 0.7.5        | 3.x         | 2.4 - 3.0   | *

### Express 5

Express 5 no longer parses query parameters in bracket notation by default. `sort[name]=1` or `select[0]=name` are not read as an object or an array, and are ignored. Set the query parser that Express 4 uses to keep them working:

```js
app.set("query parser", "extended");
```

Parameters sent as JSON, such as `sort={"name":1}`, work with both parsers.

## Contributing

Found a bug or have a suggestion to make? Have a look at [issues or open a new one](https://github.com/florianholzapfel/express-restify-mongoose/issues).

Found a security problem? Please read the [security policy](SECURITY.md) first. Advisories from accounts with an empty profile are closed without review.

Everyone is welcome to contribute code by [creating a pull request](https://github.com/florianholzapfel/express-restify-mongoose/pulls). The code is checked with ESLint and formatted with [Prettier](https://prettier.io/), with its default options.

### Development

You need Node.js 22 or later, [Yarn](https://classic.yarnpkg.com/) 1.x and, for the integration tests, a running MongoDB.

```sh
yarn --frozen-lockfile
yarn lint
yarn tsc
yarn build
yarn test
```

- The tests import the compiled code from `dist/`: run `yarn build` again after a change in `src/`.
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
