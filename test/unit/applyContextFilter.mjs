import assert from "assert";
import express from "express";
import mongoose, { Schema } from "mongoose";
import sinon from "sinon";
import { getApplyContextFilter } from "../../dist/applyContextFilter.js";
import { serve } from "../../dist/express-restify-mongoose.js";

// Long enough for a rejection to be handled
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

describe("applyContextFilter", () => {
  const apply = (contextFilter) => {
    const callback = sinon.spy();
    const onError = sinon.spy();
    const req = { erm: {}, params: {} };

    getApplyContextFilter({ contextFilter, onError })(
      "model",
      req,
      {},
      () => undefined,
      callback
    );

    return { callback, onError, req };
  };

  it("hands over what an async filter passes to done", async () => {
    const { callback, onError } = apply(async (model, req, done) => {
      await settle();
      done("context");
    });

    await settle();
    await settle();

    sinon.assert.calledOnceWithExactly(callback, "context");
    sinon.assert.notCalled(onError);
  });

  it("passes the rejection of an async filter to onError with 500", async () => {
    const err = new Error("lookup failed");

    const { callback, onError, req } = apply(async () => {
      throw err;
    });

    await settle();

    sinon.assert.calledOnce(onError);
    assert.equal(onError.firstCall.args[0], err);
    assert.equal(req.erm.statusCode, 500);
    sinon.assert.notCalled(callback);
  });

  it("ignores done after the filter has rejected", async () => {
    let later;

    const { callback, onError } = apply(async (model, req, done) => {
      later = done;
      throw new Error("lookup failed");
    });

    await settle();
    later("context");

    sinon.assert.calledOnce(onError);
    sinon.assert.notCalled(callback);
  });

  it("warns about a rejection after done, and does not answer again", async () => {
    const emitWarning = sinon.stub(process, "emitWarning");

    try {
      const { callback, onError, req } = apply(async (model, req, done) => {
        done("context");
        throw new Error("too late");
      });

      await settle();

      sinon.assert.calledOnce(callback);
      sinon.assert.notCalled(onError);
      sinon.assert.calledOnce(emitWarning);
      assert.equal(req.erm.statusCode, undefined);
    } finally {
      emitWarning.restore();
    }
  });

  it("does not run a query the filter returns", async () => {
    const query = new mongoose.Query();
    const then = sinon.stub(query, "then");
    const { onError } = apply(() => query);

    await settle();

    sinon.assert.notCalled(then);
    sinon.assert.notCalled(onError);
  });

  // The filter fails before a query is run, so these need no database
  describe("routes", () => {
    const id = "507f1f77bcf86cd799439011";

    const reject = async () => {
      throw new Error("lookup failed");
    };

    let server;
    let baseUrl;

    before((done) => {
      const Owner = mongoose.model(
        "ContextFilterOwner",
        new Schema({ name: String })
      );

      const Pet = mongoose.model(
        "ContextFilterPet",
        new Schema({
          name: String,
          owner: { type: Schema.Types.ObjectId, ref: "ContextFilterOwner" },
        })
      );

      const app = express();

      app.use(express.json());

      serve(app, Owner, { name: "Owner", contextFilter: reject });
      serve(app, Owner, {
        name: "OwnerDocument",
        contextFilter: reject,
        findOneAndUpdate: false,
        findOneAndRemove: false,
      });
      serve(app, Pet, { name: "Pet" });
      serve(app, Pet, { name: "Denied", access: () => Promise.reject() });

      server = app.listen(0, () => {
        baseUrl = `http://localhost:${server.address().port}/api/v1`;
        done();
      });
    });

    after((done) => {
      mongoose.deleteModel(/^ContextFilter/);
      server.close(done);
      server.closeAllConnections();
    });

    const send = async (method, path) => {
      const response = await fetch(`${baseUrl}/${path}`, {
        method,
        headers: { "content-type": "application/json" },
        ...(method === "PATCH" ? { body: "{}" } : {}),
        signal: AbortSignal.timeout(1000),
      });

      return { status: response.status, body: await response.json() };
    };

    [
      ["GET", "Owner"],
      ["GET", "Owner/count"],
      ["GET", `Owner/${id}`],
      ["GET", `Owner/${id}/shallow`],
      ["PATCH", `Owner/${id}`],
      ["DELETE", "Owner"],
      ["DELETE", `Owner/${id}`],
      ["PATCH", `OwnerDocument/${id}`],
      ["DELETE", `OwnerDocument/${id}`],
      ["GET", "Pet?populate=owner"],
    ].forEach(([method, path]) => {
      it(`${method} /${path} 500 - answers when an async contextFilter rejects`, async () => {
        const { status, body } = await send(method, path);

        assert.equal(status, 500);
        assert.equal(body.message, "lookup failed");
      });
    });

    it("GET /Denied 400 - answers when access rejects without a reason", async () => {
      const { status, body } = await send("GET", "Denied");

      assert.equal(status, 400);
      assert.equal(body.message, "unknown_error");
    });
  });
});
