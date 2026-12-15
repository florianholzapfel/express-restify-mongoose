import assert from "assert";
import mongoose from "mongoose";
import sinon from "sinon";
import { getOnErrorHandler } from "../../../dist/middleware/onError.js";

describe("onError", () => {
  const req = {
    erm: {
      statusCode: 500,
    },
  };

  let res = {
    setHeader: () => undefined,
    status: function () {
      return this;
    },
    send: () => undefined,
  };

  let setHeader = sinon.spy(res, "setHeader");
  let status = sinon.spy(res, "status");
  let send = sinon.spy(res, "send");
  let next = sinon.spy();

  afterEach(() => {
    setHeader.resetHistory();
    status.resetHistory();
    send.resetHistory();
    next.resetHistory();
  });

  it("with express", () => {
    getOnErrorHandler(true)(new Error("An error occurred"), req, res, next);

    sinon.assert.calledOnce(setHeader);
    sinon.assert.calledWithExactly(
      setHeader,
      "Content-Type",
      "application/json"
    );
    sinon.assert.calledOnce(status);
    sinon.assert.calledWithExactly(status, 500);
    sinon.assert.calledOnce(send);
    sinon.assert.calledWithExactly(send, {
      message: "An error occurred",
      name: "Error",
    });
    sinon.assert.notCalled(next);
  });

  it("with restify", () => {
    getOnErrorHandler(false)(new Error("An error occurred"), req, res, next);

    sinon.assert.calledOnce(setHeader);
    sinon.assert.calledWithExactly(
      setHeader,
      "Content-Type",
      "application/json"
    );
    sinon.assert.notCalled(status);
    sinon.assert.calledOnce(send);
    sinon.assert.calledWithExactly(send, 500, {
      message: "An error occurred",
      name: "Error",
    });
    sinon.assert.notCalled(next);
  });
  describe("internal details", () => {
    // what the client receives: the body as JSON
    function sent(err) {
      getOnErrorHandler(true)(err, req, res, next);

      return JSON.parse(JSON.stringify(send.firstCall.args[0]));
    }

    function assertNoStack(value, path = "body") {
      if (typeof value !== "object" || value === null) {
        return;
      }

      for (const key of Object.keys(value)) {
        assert.ok(
          !(key === "stack" && typeof value[key] === "string"),
          `${path}.${key} must not be sent`
        );
        assertNoStack(value[key], `${path}.${key}`);
      }
    }

    it("removes the reason of a CastError", () => {
      let reason;

      try {
        new mongoose.Types.ObjectId("not-an-object-id");
      } catch (err) {
        reason = err;
      }

      const body = sent(
        new mongoose.Error.CastError(
          "ObjectId",
          "not-an-object-id",
          "_id",
          reason
        )
      );

      assert.equal(body.name, "CastError");
      assert.equal(body.path, "_id");
      assert.ok(!("reason" in body));
      assertNoStack(body);
    });

    it("removes a reason that carries an enumerable stack", () => {
      // the shape serialize-error 7 produced for a nested error
      const err = new Error("An error occurred");
      err.reason = {
        name: "BSONError",
        message: "invalid input",
        stack:
          "BSONError: invalid input\n    at /srv/app/node_modules/bson/x.js:1:1",
      };

      assert.deepEqual(sent(err), {
        message: "An error occurred",
        name: "Error",
      });
    });

    it("removes the cause", () => {
      const err = new Error("An error occurred");
      err.cause = new Error("internal");

      assert.deepEqual(sent(err), {
        message: "An error occurred",
        name: "Error",
      });
    });

    it("removes reason, cause and stack from validation errors", () => {
      const err = new mongoose.Error.ValidationError();
      const nested = new mongoose.Error.CastError(
        "Number",
        "abc",
        "age",
        new Error("internal")
      );
      nested.cause = new Error("internal");
      err.addError("age", nested);

      const body = sent(err);

      assert.equal(body.name, "ValidationError");
      assert.equal(body.errors.age.name, "CastError");
      assert.equal(body.errors.age.path, "age");
      assert.ok(!("reason" in body.errors.age));
      assert.ok(!("cause" in body.errors.age));
      assertNoStack(body);
    });

    it("only sends the name and message of an error that is not from mongoose", () => {
      const err = new Error("An error occurred");
      err.config = { headers: { Authorization: "Bearer token" } };
      err.code = "ERR_BAD_REQUEST";
      err.path = "/srv/app/secrets.json";
      err.errors = { inner: new Error("internal") };

      assert.deepEqual(sent(err), {
        message: "An error occurred",
        name: "Error",
      });
    });

    it("only sends the name and message of a thrown object", () => {
      assert.deepEqual(sent({ message: "denied", token: "token" }), {
        message: "denied",
      });
    });

    it("sends what a validation error says about the request", () => {
      const err = new mongoose.Error.ValidationError();
      const nested = new mongoose.Error.ValidatorError({
        message: "Path `name` is required.",
        type: "required",
        path: "name",
      });
      nested.internal = "internal";
      err.addError("name", nested);
      err.internal = "internal";

      assert.deepEqual(sent(err), {
        name: "ValidationError",
        message: "Validation failed: name: Path `name` is required.",
        _message: "Validation failed",
        errors: {
          name: {
            name: "ValidatorError",
            message: "Path `name` is required.",
            kind: "required",
            path: "name",
            properties: {
              message: "Path `name` is required.",
              type: "required",
              path: "name",
            },
          },
        },
      });
    });

    it("recognizes an error of another copy of mongoose by its name", () => {
      const err = new Error("Cast to Number failed");
      err.name = "CastError";
      err.kind = "Number";
      err.path = "age";
      err.value = "abc";
      err.internal = "internal";

      assert.deepEqual(sent(err), {
        name: "CastError",
        message: "Cast to Number failed",
        kind: "Number",
        path: "age",
        value: "abc",
      });
    });

    it("removes stacks at any depth", () => {
      const err = new mongoose.Error.ValidationError();
      const nested = new mongoose.Error.ValidatorError({
        message: "invalid",
        type: "user defined",
        path: "name",
        value: [{ stack: "Error: x\n    at /srv/app/index.js:1:1", ok: true }],
      });
      err.addError("name", nested);

      const body = sent(err);

      assert.deepEqual(body.errors.name.value, [{ ok: true }]);
      assertNoStack(body);
    });
  });

  // GHSA-47jr-3pqf-jj96
  describe("database errors", () => {
    function sent(err) {
      getOnErrorHandler(true)(err, req, res, next);

      return JSON.parse(JSON.stringify(send.firstCall.args[0]));
    }

    const errmsg =
      "Executor error during find command: database.customers :: caused by :: Failed to parse number 'alice-password' in $convert with no onError value: Did not consume whole string.";

    it("does not send the message of a server error", () => {
      const body = sent(
        new mongoose.mongo.MongoServerError({
          ok: 0,
          errmsg,
          code: 241,
          codeName: "ConversionFailure",
        })
      );

      assert.deepEqual(body, {
        name: "MongoServerError",
        message: "Database error",
        code: 241,
        codeName: "ConversionFailure",
        ok: 0,
      });
    });

    it("recognizes an error of another copy of the driver by its name", () => {
      const err = new Error(errmsg);
      err.name = "MongoServerError";
      err.errmsg = errmsg;
      err.errorResponse = { errmsg };
      err.code = 241;

      const body = sent(err);

      assert.deepEqual(body, {
        name: "MongoServerError",
        message: "Database error",
        code: 241,
      });
    });

    it("keeps the details of a duplicate key error", () => {
      const message =
        'E11000 duplicate key error collection: database.customers index: name_1 dup key: { name: "John" }';

      const body = sent(
        new mongoose.mongo.MongoServerError({
          ok: 0,
          errmsg: message,
          code: 11000,
          codeName: "DuplicateKey",
          keyPattern: { name: 1 },
          keyValue: { name: "John" },
        })
      );

      assert.deepEqual(body, {
        name: "MongoServerError",
        message,
        code: 11000,
        codeName: "DuplicateKey",
        ok: 0,
        keyPattern: { name: 1 },
        keyValue: { name: "John" },
      });
    });

    it("leaves mongoose errors alone", () => {
      const body = sent(new mongoose.Error("buffering timed out"));

      assert.equal(body.name, "MongooseError");
      assert.equal(body.message, "buffering timed out");
    });
  });
});
