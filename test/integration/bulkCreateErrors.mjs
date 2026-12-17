import assert from "assert";
import { serve } from "../../dist/express-restify-mongoose.js";

import setupDb from "./setup.mjs";

export default function (createFn, setup, dismantle) {
  const db = setupDb();

  const testPort = 30023;
  const testUrl = `http://localhost:${testPort}/api/v1`;

  async function post(path, body) {
    const res = await fetch(`${testUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    return { status: res.status, body: await res.json() };
  }

  describe("bulkCreateErrors", () => {
    const app = createFn();
    let server;
    let calls;
    let replaceResult;

    before((done) => {
      setup((err) => {
        if (err) {
          return done(err);
        }

        serve(app, db.models.Customer, {
          restify: app.isRestify,
          bulkCreateErrors: true,
          postCreate: (req, res, next) => {
            calls.push({
              hook: "postCreate",
              names: [].concat(req.erm.result).map(({ name }) => name),
              indexes: req.erm.createErrors?.map(({ index }) => index),
            });

            if (replaceResult) {
              req.erm.result = replaceResult;
            }

            next();
          },
          postUpdate: (req, res, next) => {
            calls.push({ hook: "postUpdate" });
            next();
          },
          onError: (err, req, res) => {
            calls.push({ hook: "onError" });
            res.status(req.erm.statusCode).json({ custom: true });
          },
        });

        serve(app, db.models.Hook, {
          restify: app.isRestify,
          bulkCreateErrors: true,
        });

        serve(app, db.models.Product, {
          restify: app.isRestify,
        });

        // The duplicates are found by the unique index
        db.models.Customer.init().then(() => {
          server = app.listen(testPort, done);
        }, done);
      });
    });

    beforeEach((done) => {
      calls = [];
      replaceResult = undefined;
      db.reset(done);
    });

    after((done) => {
      dismantle(app, server, done);
    });

    it("201 - all documents are created", async () => {
      const { status, body } = await post("/Customer", [
        { name: "John" },
        { name: "Mike" },
      ]);

      assert.equal(status, 201);
      assert.deepEqual(
        body.map((item) => [item.status, item.document.name]),
        [
          [201, "John"],
          [201, "Mike"],
        ]
      );
      assert.deepEqual(calls, [
        { hook: "postCreate", names: ["John", "Mike"], indexes: [] },
      ]);
    });

    it("207 - results are in the order of the request", async () => {
      const { status, body } = await post("/Customer", [
        {},
        { name: "John" },
        { name: "Bob", age: "old" },
        null,
        { name: "Mike" },
        {},
      ]);

      assert.equal(status, 207);
      assert.deepEqual(
        body.map((item) => item.status),
        [400, 201, 400, 400, 201, 400]
      );
      assert.equal(body[0].error.name, "ValidationError");
      assert.equal(body[0].error.errors.name.kind, "required");
      assert.equal(body[1].document.name, "John");
      assert.equal(body[2].error.errors.age.name, "CastError");
      assert.equal(body[4].document.name, "Mike");
      assert.ok(!JSON.stringify(body).includes('"stack"'));
      assert.deepEqual(calls, [
        {
          hook: "postCreate",
          names: ["John", "Mike"],
          indexes: [0, 2, 3, 5],
        },
      ]);

      const saved = await db.models.Customer.find().sort("name");
      assert.deepEqual(
        saved.map(({ name }) => name),
        ["John", "Mike"]
      );
    });

    it("207 - reports a duplicate key without its internals", async () => {
      await db.models.Customer.create({ name: "John" });

      const { status, body } = await post("/Customer", [
        { name: "John" },
        { name: "Mike" },
      ]);

      assert.equal(status, 207);
      assert.equal(body[0].error.code, 11000);
      assert.deepEqual(body[0].error.keyValue, { name: "John" });
      assert.deepEqual(Object.keys(body[0].error).sort(), [
        "code",
        "keyPattern",
        "keyValue",
        "message",
        "name",
      ]);
      assert.equal(body[1].document.name, "Mike");
    });

    it("207 - no document is created, no post middleware runs", async () => {
      const { status, body } = await post("/Customer", [{}, {}]);

      assert.equal(status, 207);
      assert.deepEqual(
        body.map((item) => item.status),
        [400, 400]
      );
      assert.deepEqual(calls, []);
    });

    it("207 - reports the error of a save hook", async () => {
      const { status, body } = await post("/Hook", [
        { preSaveError: true },
        { preSaveError: false },
      ]);

      assert.equal(status, 207);
      assert.deepEqual(body[0], {
        status: 400,
        error: { name: "Error", message: "AsyncPreSaveError" },
      });
      assert.equal(body[1].status, 201);
    });

    it("removes excluded fields, of populated documents as well", async () => {
      const friend = await db.models.Customer.create({
        name: "Friend",
        ssn: "1",
        creditCard: "2",
      });

      const { status, body } = await post("/Customer?populate=referredBy", [
        {},
        { name: "John", ssn: "3", creditCard: "4", referredBy: friend._id },
      ]);

      assert.equal(status, 207);
      assert.equal(body[1].document.referredBy.name, "Friend");
      assert.ok(!/"(ssn|creditCard)"/.test(JSON.stringify(body)));
    });

    it("201 - creates a discriminator", async () => {
      const { status, body } = await post("/Customer", [
        { __t: "RepeatCustomer", name: "John", visits: 2 },
      ]);

      assert.equal(status, 201);
      assert.equal(body[0].document.visits, 2);
    });

    it("201 - empty array", async () => {
      const { status, body } = await post("/Customer", []);

      assert.equal(status, 201);
      assert.deepEqual(body, []);
    });

    it("sends what postCreate replaced the documents with", async () => {
      replaceResult = { replaced: true };

      const { status, body } = await post("/Customer", [{}, { name: "John" }]);

      assert.equal(status, 207);
      assert.deepEqual(body, { replaced: true });
    });

    it("answers a single document as without the option", async () => {
      const created = await post("/Customer", { name: "John" });

      assert.equal(created.status, 201);
      assert.equal(created.body.name, "John");

      const failed = await post("/Customer", {});

      assert.equal(failed.status, 400);
      assert.deepEqual(failed.body, { custom: true });
    });

    it("400 - the first error without the option", async () => {
      const { status, body } = await post("/Product", [{}, { name: "Bob" }]);

      assert.equal(status, 400);
      assert.equal(body.name, "ValidationError");
    });
  });
}
