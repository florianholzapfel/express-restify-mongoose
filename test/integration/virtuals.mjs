import assert from "assert";
import request from "./request.mjs";
import { serve } from "../../dist/express-restify-mongoose.js";

import setupDb from "./setup.mjs";

export default function (createFn, setup, dismantle) {
  const db = setupDb();

  const testPort = 30023;
  const testUrl = `http://localhost:${testPort}`;

  describe("virtuals", () => {
    describe("lean: true", () => {
      let app = createFn();
      let server;

      before((done) => {
        setup((err) => {
          if (err) {
            return done(err);
          }

          serve(app, db.models.Customer, {
            lean: true,
            restify: app.isRestify,
          });

          server = app.listen(testPort, done);
        });
      });

      beforeEach((done) => {
        db.reset((err) => {
          if (err) {
            return done(err);
          }

          db.models.Customer.create({
            name: "Bob",
          })
            .then(() => done())
            .catch(done);
        });
      });

      after((done) => {
        dismantle(app, server, done);
      });

      it("GET /Customer 200 - unavailable", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer`,
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.length, 1);
            assert.equal(body[0].info, undefined);
            done();
          }
        );
      });
    });

    describe("lean: false", () => {
      let app = createFn();
      let server;

      before((done) => {
        setup((err) => {
          if (err) {
            return done(err);
          }

          serve(app, db.models.Customer, {
            lean: false,
            restify: app.isRestify,
          });

          server = app.listen(testPort, done);
        });
      });

      beforeEach((done) => {
        db.reset((err) => {
          if (err) {
            return done(err);
          }

          db.models.Customer.create({
            name: "Bob",
          })
            .then(() => done())
            .catch(done);
        });
      });

      after((done) => {
        dismantle(app, server, done);
      });

      it("GET /Customer 200 - available", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer`,
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.length, 1);
            assert.equal(body[0].info, "Bob is awesome");
            done();
          }
        );
      });

      it("GET /Customer/:id/shallow 200", (done) => {
        db.models.Customer.findOne({ name: "Bob" })
          .then((customer) => {
            request.get(
              {
                url: `${testUrl}/api/v1/Customer/${customer._id}/shallow`,
                json: true,
              },
              (err, res, body) => {
                assert.ok(!err);
                assert.equal(res.statusCode, 200);
                assert.equal(body.name, "Bob");
                assert.equal(body._id, customer._id.toHexString());
                assert.equal(body.purchases, true);
                assert.equal(body.info, "Bob is awesome");
                done();
              }
            );
          })
          .catch(done);
      });
    });

    describe("readPreference: secondary", () => {
      let app = createFn();
      let server;

      before((done) => {
        setup((err) => {
          if (err) {
            return done(err);
          }

          serve(app, db.models.Customer, {
            readPreference: "secondary",
            restify: app.isRestify,
          });

          server = app.listen(testPort, done);
        });
      });

      beforeEach((done) => {
        db.reset((err) => {
          if (err) {
            return done(err);
          }

          db.models.Customer.create({
            name: "Bob",
          })
            .then(() => done())
            .catch(done);
        });
      });

      after((done) => {
        dismantle(app, server, done);
      });

      it("GET /Customer 200 - available", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer`,
            json: true,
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
}
