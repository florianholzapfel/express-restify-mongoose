import assert from "assert";
import sinon from "sinon";
import { getPrepareOutputHandler } from "../../../dist/middleware/prepareOutput.js";

describe("prepareOutput", () => {
  let onError = sinon.spy();
  let outputFn = sinon.spy();
  let outputFnPromise = sinon.spy(() => {
    return Promise.resolve();
  });
  let postProcess = sinon.spy();
  let next = sinon.spy();

  afterEach(() => {
    onError.resetHistory();
    outputFn.resetHistory();
    outputFnPromise.resetHistory();
    next.resetHistory();
    postProcess.resetHistory();
  });

  it("calls outputFn with default options and no post* middleware", () => {
    let req = {
      method: "GET",
      erm: {},
    };

    let options = {
      onError: onError,
      outputFn: outputFn,
    };

    getPrepareOutputHandler(options)(req, {}, next);

    sinon.assert.calledOnce(outputFn);
    sinon.assert.calledWithExactly(outputFn, req, {});
    sinon.assert.notCalled(onError);
    sinon.assert.notCalled(next);
  });

  it("calls outputFn with default options and no post* middleware (async)", () => {
    let req = {
      method: "GET",
      erm: {},
    };

    let options = {
      onError: onError,
      outputFn: outputFnPromise,
    };

    getPrepareOutputHandler(options)(req, {}, next);

    sinon.assert.calledOnce(outputFnPromise);
    sinon.assert.calledWithExactly(outputFnPromise, req, {});
    sinon.assert.notCalled(onError);
    sinon.assert.notCalled(next);
  });

  it("calls postProcess with default options and no post* middleware", () => {
    let req = {
      method: "GET",
      erm: {},
    };

    let options = {
      onError: onError,
      outputFn: outputFn,
      postProcess: postProcess,
    };

    getPrepareOutputHandler(options)(req, {}, next);

    sinon.assert.calledOnce(outputFn);
    sinon.assert.calledWithExactly(outputFn, req, {});
    sinon.assert.calledOnce(postProcess);
    sinon.assert.calledWithExactly(postProcess, req, {});
    sinon.assert.notCalled(onError);
    sinon.assert.notCalled(next);
  });

  it("calls postProcess with default options and no post* middleware (async outputFn)", async () => {
    let req = {
      method: "GET",
      erm: {},
    };

    let options = {
      onError: onError,
      outputFn: outputFnPromise,
      postProcess: postProcess,
    };

    getPrepareOutputHandler(options)(req, {}, next);

    await new Promise((resolve) => setImmediate(resolve));

    sinon.assert.calledOnce(outputFnPromise);
    sinon.assert.calledWithExactly(outputFnPromise, req, {});
    sinon.assert.calledOnce(postProcess);
    sinon.assert.calledWithExactly(postProcess, req, {});
    sinon.assert.notCalled(onError);
    sinon.assert.notCalled(next);
  });

  it("calls onError when an async outputFn rejects", async () => {
    let err = new Error("output failed");
    let req = {
      method: "GET",
      erm: {},
    };

    let options = {
      onError: onError,
      outputFn: () => Promise.reject(err),
    };

    getPrepareOutputHandler(options)(req, {}, next);

    await new Promise((resolve) => setImmediate(resolve));

    sinon.assert.calledOnce(onError);
    sinon.assert.calledWith(onError, err, req);
    assert.equal(req.erm.statusCode, 400);
    sinon.assert.notCalled(next);
  });

  it("passes the error to next when the response has already started", async () => {
    let err = new Error("output failed");
    let req = {
      method: "GET",
      erm: {},
    };
    let res = { headersSent: true };

    let options = {
      onError: onError,
      outputFn: () => Promise.reject(err),
    };

    getPrepareOutputHandler(options)(req, res, next);

    await new Promise((resolve) => setImmediate(resolve));

    sinon.assert.notCalled(onError);
    sinon.assert.calledOnce(next);
    sinon.assert.calledWithExactly(next, err);
  });
});
