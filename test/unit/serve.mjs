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
});
