import assert from "assert";
import mongoose, { Schema } from "mongoose";
import { serve } from "../../dist/express-restify-mongoose.js";

const noop = () => undefined;

// Records the routes `serve` registers, without a server
function fakeApp() {
  const routes = [];
  const register =
    (method) =>
    (path, ...handlers) =>
      routes.push({ method, path, handlers: handlers.flat() });

  return {
    routes,
    get: register("get"),
    post: register("post"),
    put: register("put"),
    patch: register("patch"),
    delete: register("delete"),
  };
}

// Runs a result through the last handler of the list route, which removes
// the excluded fields before it calls outputFn
function filterThroughListRoute(app, path, result) {
  const route = app.routes.find(
    (route) => route.method === "get" && route.path === path
  );
  const prepareOutput = route.handlers[route.handlers.length - 1];
  const req = { method: "GET", erm: { result, statusCode: 200 } };

  prepareOutput(req, { header: noop }, noop);

  return req.erm.result;
}

describe("serve", () => {
  describe("count", () => {
    const WithCount = mongoose.model(
      "ServeUnitWithCount",
      new Schema({
        name: String,
        count: { type: Number, access: "private" },
        ssn: { type: String, access: "private" },
      })
    );

    // Runs a result through the last handler of the count route
    async function outputCount(options, result) {
      const app = fakeApp();

      return new Promise((resolve, reject) => {
        serve(app, WithCount, {
          ...options,
          onError: reject,
          outputFn: (req) => resolve(req.erm.result),
        });

        const route = app.routes.find(
          (route) => route.path === "/api/v1/ServeUnitWithCount/count"
        );

        route.handlers[route.handlers.length - 1](
          { method: "GET", erm: { result, statusCode: 200 } },
          { header: noop },
          reject
        );
      });
    }

    it("is not removed by an excluded field of the same name", async () => {
      assert.deepEqual(await outputCount({}, { count: 3 }), { count: 3 });
      assert.deepEqual(await outputCount({}, { count: 0 }), { count: 0 });
    });

    it("is the number a postRead changes it to", async () => {
      const postRead = (req, res, next) => {
        req.erm.result.count = 5;
        next();
      };

      assert.deepEqual(await outputCount({ postRead }, { count: 3 }), {
        count: 5,
      });
    });

    it("removes excluded fields a postRead adds", async () => {
      const postRead = (req, res, next) => {
        req.erm.result.ssn = "1";
        req.erm.result.note = "a";
        next();
      };

      assert.deepEqual(await outputCount({ postRead }, { count: 3 }), {
        count: 3,
        note: "a",
      });
    });

    it("removes excluded fields of a result a postRead replaces", async () => {
      const postRead = (req, res, next) => {
        req.erm.result = { name: "a", count: 7 };
        next();
      };

      assert.deepEqual(await outputCount({ postRead }, { count: 3 }), {
        name: "a",
      });
    });

    it("does not let the field through on the list route", () => {
      const app = fakeApp();

      serve(app, WithCount, { outputFn: noop });

      assert.deepEqual(
        filterThroughListRoute(app, "/api/v1/ServeUnitWithCount", [
          { name: "a", count: 7 },
        ]),
        [{ name: "a" }]
      );
    });
  });

  describe("private and protected options", () => {
    const WithAccess = mongoose.model(
      "ServeUnitWithAccess",
      new Schema({
        name: String,
        email: { type: String, access: "protected" },
        ssn: { type: String, access: "private" },
      })
    );

    const WithoutAccess = mongoose.model(
      "ServeUnitWithoutAccess",
      new Schema({ name: String, email: String, ssn: String })
    );

    it("removes the fields the schema of the served model excludes", () => {
      const app = fakeApp();

      serve(app, WithAccess, { outputFn: noop });

      assert.deepEqual(
        filterThroughListRoute(app, "/api/v1/ServeUnitWithAccess", [
          { name: "a", email: "a@example.com", ssn: "1" },
        ]),
        [{ name: "a" }]
      );
    });

    it("does not apply them to a model served afterwards", () => {
      const app = fakeApp();

      serve(app, WithAccess, { outputFn: noop });
      serve(app, WithoutAccess, { outputFn: noop });

      assert.deepEqual(
        filterThroughListRoute(app, "/api/v1/ServeUnitWithoutAccess", [
          { name: "b", email: "b@example.com", ssn: "2" },
        ]),
        [{ name: "b", email: "b@example.com", ssn: "2" }]
      );
    });

    it("does not change the arrays of the caller", () => {
      const options = {
        private: ["name"],
        protected: [],
        outputFn: noop,
      };

      serve(fakeApp(), WithAccess, options);

      assert.deepEqual(options.private, ["name"]);
      assert.deepEqual(options.protected, []);
    });
  });

  describe("optimisticConcurrency", () => {
    const WithOptimistic = mongoose.model(
      "ServeUnitWithOptimistic",
      new Schema(
        { name: String },
        { optimisticConcurrency: true, versionKey: "version" }
      )
    );

    it("throws unless findOneAndUpdate is false", () => {
      assert.throws(
        () =>
          serve(fakeApp(), WithOptimistic, {
            optimisticConcurrency: true,
            outputFn: noop,
          }),
        /optimisticConcurrency option needs findOneAndUpdate: false/
      );
    });

    it("accepts findOneAndUpdate: false", () => {
      assert.doesNotThrow(() =>
        serve(fakeApp(), WithOptimistic, {
          findOneAndUpdate: false,
          optimisticConcurrency: true,
          outputFn: noop,
        })
      );
    });
  });
});
