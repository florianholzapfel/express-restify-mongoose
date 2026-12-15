import assert from "assert";
import request from "./request.mjs";
import sinon from "sinon";
import { serve } from "../../dist/express-restify-mongoose.js";

import setupDb from "./setup.mjs";

export default function (createFn, setup, dismantle) {
  const db = setupDb();

  const testPort = 30023;
  const testUrl = `http://localhost:${testPort}`;
  const updateMethods = ["PATCH", "POST", "PUT"];

  describe("no options", () => {
    let app = createFn();
    let server;

    before((done) => {
      setup((err) => {
        if (err) {
          return done(err);
        }

        serve(
          app,
          db.models.Customer,
          app.isRestify
            ? {
                restify: app.isRestify,
              }
            : undefined
        );

        server = app.listen(testPort, done);
      });
    });

    after((done) => {
      dismantle(app, server, done);
    });

    it("GET /Customer 200", (done) => {
      request.get(
        {
          url: `${testUrl}/api/v1/Customer`,
        },
        (err, res) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          done();
        }
      );
    });
  });

  describe("defaults - version set in defaults", () => {
    let app = createFn();
    let server;

    before((done) => {
      setup((err) => {
        if (err) {
          return done(err);
        }

        const defaults = {
          version: "/custom",
        };

        serve(app, db.models.Customer, {
          ...defaults,
          restify: app.isRestify,
        });

        serve(app, db.models.Invoice, {
          ...defaults,
          restify: app.isRestify,
        });

        server = app.listen(testPort, done);
      });
    });

    after((done) => {
      dismantle(app, server, done);
    });

    it("GET /Customer 200", (done) => {
      request.get(
        {
          url: `${testUrl}/api/custom/Customer`,
        },
        (err, res) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          done();
        }
      );
    });

    it("GET /Invoice 200", (done) => {
      request.get(
        {
          url: `${testUrl}/api/custom/Invoice`,
        },
        (err, res) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          done();
        }
      );
    });
  });

  describe("totalCountHeader - boolean (default header)", () => {
    let app = createFn();
    let server;

    before((done) => {
      setup((err) => {
        if (err) {
          return done(err);
        }

        serve(app, db.models.Customer, {
          totalCountHeader: true,
          restify: app.isRestify,
        });

        db.models.Customer.create([
          {
            name: "Bob",
          },
          {
            name: "John",
          },
          {
            name: "Mike",
          },
        ])
          .then(() => {
            server = app.listen(testPort, done);
          })
          .catch(done);
      });
    });

    after((done) => {
      dismantle(app, server, done);
    });

    it("GET /Customer?limit=1 200", (done) => {
      request.get(
        {
          url: `${testUrl}/api/v1/Customer`,
          qs: {
            limit: 1,
          },
          json: true,
        },
        (err, res, body) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          assert.equal(res.headers["x-total-count"], 3);
          assert.equal(body.length, 1);
          done();
        }
      );
    });

    it("GET /Customer?skip=1 200", (done) => {
      request.get(
        {
          url: `${testUrl}/api/v1/Customer`,
          qs: {
            skip: 1,
          },
          json: true,
        },
        (err, res, body) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          assert.equal(res.headers["x-total-count"], 3);
          assert.equal(body.length, 2);
          done();
        }
      );
    });

    it("GET /Customer?limit=1&skip=1 200", (done) => {
      request.get(
        {
          url: `${testUrl}/api/v1/Customer`,
          qs: {
            limit: 1,
            skip: 1,
          },
          json: true,
        },
        (err, res, body) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          assert.equal(res.headers["x-total-count"], 3);
          assert.equal(body.length, 1);
          done();
        }
      );
    });

    it("GET /Customer?distinct=name 200 - ignore total count header", (done) => {
      request.get(
        {
          url: `${testUrl}/api/v1/Customer`,
          qs: {
            distinct: "name",
          },
          json: true,
        },
        (err, res, body) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          assert.equal(body.length, 3);
          assert.equal(res.headers["x-total-count"], undefined);
          assert.equal(body[0], "Bob");
          assert.equal(body[1], "John");
          assert.equal(body[2], "Mike");
          done();
        }
      );
    });
  });

  describe("totalCountHeader - boolean (default header) + contextFilter", () => {
    let app = createFn();
    let server;

    before((done) => {
      setup((err) => {
        if (err) {
          return done(err);
        }

        serve(app, db.models.Customer, {
          totalCountHeader: true,
          contextFilter: (model, req, done) => done(model.find()),
          restify: app.isRestify,
        });

        db.models.Customer.create([
          {
            name: "Bob",
          },
          {
            name: "John",
          },
          {
            name: "Mike",
          },
        ])
          .then(() => {
            server = app.listen(testPort, done);
          })
          .catch(done);
      });
    });

    after((done) => {
      dismantle(app, server, done);
    });

    it("GET /Customer?limit=1 200", (done) => {
      request.get(
        {
          url: `${testUrl}/api/v1/Customer`,
          qs: {
            limit: 1,
          },
          json: true,
        },
        (err, res, body) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          assert.equal(res.headers["x-total-count"], 3);
          assert.equal(body.length, 1);
          done();
        }
      );
    });
  });

  describe("totalCountHeader - string (custom header)", () => {
    let app = createFn();
    let server;

    before((done) => {
      setup((err) => {
        if (err) {
          return done(err);
        }

        serve(app, db.models.Customer, {
          totalCountHeader: "X-Custom-Count",
          restify: app.isRestify,
        });

        db.models.Customer.create([
          {
            name: "Bob",
          },
          {
            name: "John",
          },
          {
            name: "Mike",
          },
        ])
          .then(() => {
            server = app.listen(testPort, done);
          })
          .catch(done);
      });
    });

    after((done) => {
      dismantle(app, server, done);
    });

    it("GET /Customer?limit=1 200", (done) => {
      request.get(
        {
          url: `${testUrl}/api/v1/Customer`,
          qs: {
            limit: 1,
          },
          json: true,
        },
        (err, res, body) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          assert.equal(res.headers["x-custom-count"], 3);
          assert.equal(body.length, 1);
          done();
        }
      );
    });
  });

  describe("totalCountHeader - function (per request)", () => {
    let app = createFn();
    let server;
    let totalCountHeader = sinon.spy((req) => {
      if (req.headers["x-count"] === "none") {
        return false;
      }

      return req.headers["x-count"] === "custom" ? "X-Custom-Count" : true;
    });
    let countDocuments;

    before((done) => {
      setup((err) => {
        if (err) {
          return done(err);
        }

        serve(app, db.models.Customer, {
          totalCountHeader,
          restify: app.isRestify,
        });

        db.models.Customer.create([
          {
            name: "Bob",
          },
          {
            name: "John",
          },
          {
            name: "Mike",
          },
        ])
          .then(() => {
            server = app.listen(testPort, done);
          })
          .catch(done);
      });
    });

    beforeEach(() => {
      totalCountHeader.resetHistory();
      countDocuments = sinon.spy(db.models.Customer, "countDocuments");
    });

    afterEach(() => {
      countDocuments.restore();
    });

    after((done) => {
      dismantle(app, server, done);
    });

    it("GET /Customer?limit=1 200 - true sends the default header", (done) => {
      request.get(
        {
          url: `${testUrl}/api/v1/Customer`,
          qs: {
            limit: 1,
          },
          json: true,
        },
        (err, res, body) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          assert.equal(res.headers["x-total-count"], 3);
          assert.equal(body.length, 1);
          sinon.assert.calledOnce(totalCountHeader);
          sinon.assert.calledOnce(countDocuments);
          done();
        }
      );
    });

    it("GET /Customer?limit=1 200 - a string names the header", (done) => {
      request.get(
        {
          url: `${testUrl}/api/v1/Customer`,
          qs: {
            limit: 1,
          },
          headers: {
            "x-count": "custom",
          },
          json: true,
        },
        (err, res, body) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          assert.equal(res.headers["x-custom-count"], 3);
          assert.equal(res.headers["x-total-count"], undefined);
          assert.equal(body.length, 1);
          sinon.assert.calledOnce(totalCountHeader);
          sinon.assert.calledOnce(countDocuments);
          done();
        }
      );
    });

    it("GET /Customer?limit=1 200 - false runs no count query", (done) => {
      request.get(
        {
          url: `${testUrl}/api/v1/Customer`,
          qs: {
            limit: 1,
          },
          headers: {
            "x-count": "none",
          },
          json: true,
        },
        (err, res, body) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          assert.equal(res.headers["x-total-count"], undefined);
          assert.equal(res.headers["x-custom-count"], undefined);
          assert.equal(body.length, 1);
          sinon.assert.calledOnce(totalCountHeader);
          sinon.assert.notCalled(countDocuments);
          done();
        }
      );
    });

    it("GET /Customer?distinct=name 200 - is not called for distinct", (done) => {
      request.get(
        {
          url: `${testUrl}/api/v1/Customer`,
          qs: {
            distinct: "name",
          },
          json: true,
        },
        (err, res, body) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          assert.equal(res.headers["x-total-count"], undefined);
          assert.equal(body.length, 3);
          sinon.assert.notCalled(totalCountHeader);
          sinon.assert.notCalled(countDocuments);
          done();
        }
      );
    });
  });

  describe("limit", () => {
    let app = createFn();
    let server;

    before((done) => {
      setup((err) => {
        if (err) {
          return done(err);
        }

        serve(app, db.models.Customer, {
          limit: 2,
          restify: app.isRestify,
        });

        db.models.Customer.create([
          {
            name: "Bob",
          },
          {
            name: "John",
          },
          {
            name: "Mike",
          },
        ])
          .then(() => {
            server = app.listen(testPort, done);
          })
          .catch(done);
      });
    });

    after((done) => {
      dismantle(app, server, done);
    });

    it("GET /Customer 200", (done) => {
      request.get(
        {
          url: `${testUrl}/api/v1/Customer`,
          json: true,
        },
        (err, res, body) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          assert.equal(body.length, 2);
          done();
        }
      );
    });

    it("GET /Customer 200 - override limit in options (query.limit === 0)", (done) => {
      request.get(
        {
          url: `${testUrl}/api/v1/Customer`,
          qs: {
            limit: 0,
          },
          json: true,
        },
        (err, res, body) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          assert.equal(body.length, 2);
          done();
        }
      );
    });

    it("GET /Customer 200 - override limit in options (query.limit < options.limit)", (done) => {
      request.get(
        {
          url: `${testUrl}/api/v1/Customer`,
          qs: {
            limit: 1,
          },
          json: true,
        },
        (err, res, body) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          assert.equal(body.length, 1);
          done();
        }
      );
    });

    it("GET /Customer 200 - override limit in query (options.limit < query.limit)", (done) => {
      request.get(
        {
          url: `${testUrl}/api/v1/Customer`,
          qs: {
            limit: 3,
          },
          json: true,
        },
        (err, res, body) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          assert.equal(body.length, 2);
          done();
        }
      );
    });

    for (const [name, qs] of [
      ["negative limit", { limit: -3 }],
      ["fractional limit", { limit: 1.5 }],
      ["negative skip", { skip: -1 }],
      [
        "negative limit in populate options",
        { populate: JSON.stringify({ path: "favorites", options: { limit: -3 } }) },
      ],
    ]) {
      it(`GET /Customer 400 - ${name}`, (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer`,
            qs,
            json: true,
          },
          (err, res) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 400);
            done();
          }
        );
      });
    }

    it("GET /Customer/count 200 - ignore limit", (done) => {
      request.get(
        {
          url: `${testUrl}/api/v1/Customer/count`,
          json: true,
        },
        (err, res, body) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          assert.equal(body.count, 3);
          done();
        }
      );
    });
  });

  describe("name", () => {
    let app = createFn();
    let server;

    before((done) => {
      setup((err) => {
        if (err) {
          return done(err);
        }

        serve(app, db.models.Customer, {
          name: "Client",
          restify: app.isRestify,
        });

        server = app.listen(testPort, done);
      });
    });

    after((done) => {
      dismantle(app, server, done);
    });

    it("GET /Client 200", (done) => {
      request.get(
        {
          url: `${testUrl}/api/v1/Client`,
        },
        (err, res) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          done();
        }
      );
    });
  });

  describe("prefix", () => {
    let app = createFn();
    let server;

    before((done) => {
      setup((err) => {
        if (err) {
          return done(err);
        }

        serve(app, db.models.Customer, {
          prefix: "/applepie",
          restify: app.isRestify,
        });

        server = app.listen(testPort, done);
      });
    });

    after((done) => {
      dismantle(app, server, done);
    });

    it("GET /applepie/v1/Customer 200", (done) => {
      request.get(
        {
          url: `${testUrl}/applepie/v1/Customer`,
        },
        (err, res) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          done();
        }
      );
    });
  });

  describe("version", () => {
    describe("v8", () => {
      let app = createFn();
      let server;

      before((done) => {
        setup((err) => {
          if (err) {
            return done(err);
          }

          serve(app, db.models.Customer, {
            version: "/v8",
            restify: app.isRestify,
          });

          server = app.listen(testPort, done);
        });
      });

      after((done) => {
        dismantle(app, server, done);
      });

      it("GET /v8/Customer 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v8/Customer`,
          },
          (err, res) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            done();
          }
        );
      });
    });

    describe("custom id location", () => {
      let app = createFn();
      let server;
      let customer;

      before((done) => {
        setup((err) => {
          if (err) {
            return done(err);
          }

          serve(app, db.models.Customer, {
            version: "/v8/Entities/:id",
            restify: app.isRestify,
          });

          db.models.Customer.create({
            name: "Bob",
          })
            .then((createdCustomer) => {
              customer = createdCustomer;
              server = app.listen(testPort, done);
            })
            .catch(done);
        });
      });

      after((done) => {
        dismantle(app, server, done);
      });

      it("GET /v8/Entities/Customer 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v8/Entities/Customer`,
          },
          (err, res) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            done();
          }
        );
      });

      it("GET /v8/Entities/:id/Customer 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v8/Entities/${customer._id}/Customer`,
          },
          (err, res) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            done();
          }
        );
      });

      it("GET /v8/Entities/:id/Customer/shallow 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v8/Entities/${customer._id}/Customer/shallow`,
          },
          (err, res) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            done();
          }
        );
      });

      it("GET /v8/Entities/Customer/count 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v8/Entities/Customer/count`,
          },
          (err, res) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            done();
          }
        );
      });
    });
  });

  describe("defaults - preUpdate with falsy findOneAndUpdate", () => {
    let app = createFn();
    let server;
    let customer;
    let options = {
      findOneAndUpdate: false,
      preUpdate: [
        sinon.spy((req, res, next) => {
          next();
        }),
        sinon.spy((req, res, next) => {
          next();
        }),
      ],
    };

    before((done) => {
      setup((err) => {
        if (err) {
          return done(err);
        }

        serve(app, db.models.Product, {
          ...options,
          restify: app.isRestify,
        });

        // order is important, test the second attached model to potentially reproduce the error.
        serve(app, db.models.Customer, {
          ...options,
          restify: app.isRestify,
        });

        db.models.Customer.create({
          name: "Bob",
        })
          .then((createdCustomer) => {
            customer = createdCustomer;
            server = app.listen(testPort, done);
          })
          .catch(done);
      });
    });

    after((done) => {
      dismantle(app, server, done);
    });

    updateMethods.forEach((method) => {
      it(`${method} /Customer/:id 200`, (done) => {
        request(
          {
            method,
            url: `${testUrl}/api/v1/Customer/${customer._id}`,
            json: {
              age: 12,
            },
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.name, "Bob");
            assert.equal(body.age, 12);
            assert.equal(options.preUpdate.length, 2);
            sinon.assert.calledOnce(options.preUpdate[0]);
            sinon.assert.calledOnce(options.preUpdate[1]);

            options.preUpdate[0].resetHistory();
            options.preUpdate[1].resetHistory();

            done();
          }
        );
      });
    });
  });

  describe("defaults - preDelete with falsy findOneAndRemove", () => {
    let app = createFn();
    let server;
    let customer;
    let options = {
      findOneAndRemove: false,
      preDelete: [
        sinon.spy((req, res, next) => {
          next();
        }),
        sinon.spy((req, res, next) => {
          next();
        }),
      ],
    };

    before((done) => {
      setup((err) => {
        if (err) {
          return done(err);
        }

        serve(app, db.models.Product, {
          ...options,
          restify: app.isRestify,
        });

        // order is important, test the second attached model to potentially reproduce the error.
        serve(app, db.models.Customer, {
          ...options,
          restify: app.isRestify,
        });

        db.models.Customer.create({
          name: "Bob",
        })
          .then((createdCustomer) => {
            customer = createdCustomer;
            server = app.listen(testPort, done);
          })
          .catch(done);
      });
    });

    after((done) => {
      dismantle(app, server, done);
    });

    it("DELETE /Customer/:id 204", (done) => {
      request.del(
        {
          url: `${testUrl}/api/v1/Customer/${customer._id}`,
        },
        (err, res) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 204);
          assert.equal(options.preDelete.length, 2);
          sinon.assert.calledOnce(options.preDelete[0]);
          sinon.assert.calledOnce(options.preDelete[1]);
          done();
        }
      );
    });
  });

  describe("idProperty", () => {
    let app = createFn();
    let server;
    let customer;

    before((done) => {
      setup((err) => {
        if (err) {
          return done(err);
        }

        serve(app, db.models.Customer, {
          idProperty: "name",
          restify: app.isRestify,
        });

        db.models.Customer.create({
          name: "Bob",
        })
          .then((createdCustomer) => {
            customer = createdCustomer;
            server = app.listen(testPort, done);
          })
          .catch(done);
      });
    });

    after((done) => {
      dismantle(app, server, done);
    });

    it("GET /Customer/:name 200", (done) => {
      request.get(
        {
          url: `${testUrl}/api/v1/Customer/${customer.name}`,
          json: true,
        },
        (err, res, body) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          assert.equal(body.name, "Bob");
          done();
        }
      );
    });

    updateMethods.forEach((method) => {
      it(`${method} /Customer/:name 200`, (done) => {
        request(
          {
            method,
            url: `${testUrl}/api/v1/Customer/${customer.name}`,
            json: {
              age: 12,
            },
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.name, "Bob");
            assert.equal(body.age, 12);
            done();
          }
        );
      });
    });

    it("DELETE /Customer/:name 204", (done) => {
      request.del(
        {
          url: `${testUrl}/api/v1/Customer/${customer.name}`,
        },
        (err, res) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 204);
          done();
        }
      );
    });
  });

  describe("methods", () => {
    let app = createFn();
    let server;
    let customer;

    before((done) => {
      setup((err) => {
        if (err) {
          return done(err);
        }

        // getOne before getCount: the order of the option is not the order
        // the routes are registered in
        serve(app, db.models.Customer, {
          methods: ["getOne", "getCount", "get"],
          restify: app.isRestify,
        });

        db.models.Customer.create({
          name: "Bob",
        })
          .then((createdCustomer) => {
            customer = createdCustomer;
            server = app.listen(testPort, done);
          })
          .catch(done);
      });
    });

    after((done) => {
      dismantle(app, server, done);
    });

    const notFound = () => (app.isRestify ? 405 : 404);

    it("GET /Customer 200", (done) => {
      request.get(
        {
          url: `${testUrl}/api/v1/Customer`,
          json: true,
        },
        (err, res, body) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          assert.equal(body.length, 1);
          done();
        }
      );
    });

    it("GET /Customer/count 200", (done) => {
      request.get(
        {
          url: `${testUrl}/api/v1/Customer/count`,
          json: true,
        },
        (err, res, body) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          assert.deepEqual(body, { count: 1 });
          done();
        }
      );
    });

    it("GET /Customer/:id 200", (done) => {
      request.get(
        {
          url: `${testUrl}/api/v1/Customer/${customer._id}`,
          json: true,
        },
        (err, res, body) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          assert.equal(body.name, "Bob");
          done();
        }
      );
    });

    it("GET /Customer/:id/shallow 404", (done) => {
      request.get(
        {
          url: `${testUrl}/api/v1/Customer/${customer._id}/shallow`,
        },
        (err, res) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 404);
          done();
        }
      );
    });

    it("POST /Customer 404", (done) => {
      request.post(
        {
          url: `${testUrl}/api/v1/Customer`,
          json: {
            name: "Alice",
          },
        },
        (err, res) => {
          assert.ok(!err);
          assert.equal(res.statusCode, notFound());
          done();
        }
      );
    });

    updateMethods.forEach((method) => {
      it(`${method} /Customer/:id 404`, (done) => {
        request(
          {
            method,
            url: `${testUrl}/api/v1/Customer/${customer._id}`,
            json: {
              name: "Alice",
            },
          },
          (err, res) => {
            assert.ok(!err);
            assert.equal(res.statusCode, notFound());
            done();
          }
        );
      });
    });

    it("DELETE /Customer 404", (done) => {
      request.del(
        {
          url: `${testUrl}/api/v1/Customer`,
        },
        (err, res) => {
          assert.ok(!err);
          assert.equal(res.statusCode, notFound());
          done();
        }
      );
    });

    it("DELETE /Customer/:id 404", (done) => {
      request.del(
        {
          url: `${testUrl}/api/v1/Customer/${customer._id}`,
        },
        (err, res) => {
          assert.ok(!err);
          assert.equal(res.statusCode, notFound());
          done();
        }
      );
    });

    it("leaves the documents as they are", async () => {
      const customers = await db.models.Customer.find().lean();

      assert.equal(customers.length, 1);
      assert.equal(customers[0].name, "Bob");
    });

    it("throws on an unknown method", () => {
      assert.throws(
        () => serve(createFn(), db.models.Customer, { methods: ["getone"] }),
        /unknown method "getone"/
      );
    });

    it("throws when the option is not an array", () => {
      assert.throws(
        () => serve(createFn(), db.models.Customer, { methods: "get" }),
        /must be an array/
      );
    });
  });

  describe("allowRegex", () => {
    let app = createFn();
    let server;

    before((done) => {
      setup((err) => {
        if (err) {
          return done(err);
        }

        serve(app, db.models.Customer, {
          allowRegex: false,
          restify: app.isRestify,
        });

        db.models.Customer.create({
          name: "Bob",
        })
          .then(() => {
            server = app.listen(testPort, done);
          })
          .catch(done);
      });
    });

    after((done) => {
      dismantle(app, server, done);
    });

    it("GET /Customer 200", (done) => {
      request.get(
        {
          url: `${testUrl}/api/v1/Customer`,
          qs: {
            query: JSON.stringify({
              name: { $regex: "^B" },
            }),
          },
          json: true,
        },
        (err, res, body) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 400);
          assert.deepEqual(body, {
            message: "invalid_json_query",
            name: "Error",
          });
          done();
        }
      );
    });

    // GHSA-m89w-gwqp-frr8: operators that match against a regular expression
    // without being named $regex
    for (const [name, query] of [
      [
        "$regexMatch in $expr",
        { $expr: { $regexMatch: { input: "$name", regex: "^B" } } },
      ],
      [
        "$regexFind in $expr",
        { $expr: { $ne: [{ $regexFind: { input: "$name", regex: "^B" } }, null] } },
      ],
      [
        "$regexFindAll in $expr",
        {
          $expr: {
            $gt: [{ $size: { $regexFindAll: { input: "$name", regex: "^B" } } }, 0],
          },
        },
      ],
      ["$jsonSchema", { $jsonSchema: { properties: { name: { pattern: "^B" } } } }],
    ]) {
      it(`GET /Customer 400 - ${name} in query`, (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer`,
            qs: {
              query: JSON.stringify(query),
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 400);
            assert.deepEqual(body, {
              message: "invalid_json_query",
              name: "Error",
            });
            done();
          }
        );
      });

      it(`GET /Customer 400 - ${name} in populate match`, (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer`,
            qs: {
              populate: JSON.stringify({ path: "account", match: query }),
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 400);
            assert.deepEqual(body, {
              message: "invalid_json_query",
              name: "Error",
            });
            done();
          }
        );
      });
    }

    it("GET /Customer 200 - $expr without a regular expression", (done) => {
      request.get(
        {
          url: `${testUrl}/api/v1/Customer`,
          qs: {
            query: JSON.stringify({
              $expr: { $eq: ["$name", "Bob"] },
            }),
          },
          json: true,
        },
        (err, res, body) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          assert.equal(body.length, 1);
          assert.equal(body[0].name, "Bob");
          done();
        }
      );
    });
  });
}
