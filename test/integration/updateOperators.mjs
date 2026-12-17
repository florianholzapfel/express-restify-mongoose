import assert from "assert";
import mongoose from "mongoose";
import request from "./request.mjs";
import { serve } from "../../dist/express-restify-mongoose.js";

import setupDb from "./setup.mjs";

export default function (createFn, setup, dismantle) {
  const db = setupDb();

  const testPort = 30023;
  const testUrl = `http://localhost:${testPort}`;

  function send(method, id, json, headers) {
    return new Promise((resolve, reject) => {
      request(
        {
          method,
          url: `${testUrl}/api/v1/Customer/${id}`,
          json,
          headers,
        },
        (err, res, body) => (err ? reject(err) : resolve({ res, body }))
      );
    });
  }

  const patch = (id, json, headers) => send("PATCH", id, json, headers);
  const stored = (id) => db.models.Customer.findById(id).lean();

  function start(app, options, done) {
    return (err) => {
      if (err) {
        return done(err);
      }

      serve(app, db.models.Customer, {
        ...options,
        restify: app.isRestify,
      });

      done();
    };
  }

  describe("updateOperators", () => {
    describe("with all operators", () => {
      let app = createFn();
      let server;
      let customer;
      let products;

      before((done) => {
        setup(
          start(
            app,
            {
              updateOperators: [
                "$set",
                "$unset",
                "$inc",
                "$push",
                "$addToSet",
                "$pull",
              ],
              // ssn is private and creditCard protected in the schema
              private: ["purchases.number"],
              protected: ["favorites.color"],
              access: (req) => req.headers["x-access"] || "public",
            },
            (err) => (err ? done(err) : (server = app.listen(testPort, done)))
          )
        );
      });

      beforeEach(async () => {
        await db.models.Customer.deleteMany({});
        await db.models.Product.deleteMany({});

        products = await db.models.Product.create([
          { name: "Bobsleigh" },
          { name: "Jacket" },
          { name: "Helmet" },
        ]);

        customer = await db.models.Customer.create({
          name: "Bob",
          comment: "Boo",
          age: 12,
          ssn: "123-45-6789",
          creditCard: "4111",
          favorites: { animal: "Boar", color: "Black" },
          purchases: [
            { item: products[0]._id, number: 1 },
            { item: products[1]._id, number: 2 },
          ],
          returns: [products[0]._id, products[1]._id],
        });
      });

      after((done) => {
        dismantle(app, server, done);
      });

      it("PATCH /Customer/:id 200 - $inc adds to a number", async () => {
        const { res, body } = await patch(customer._id, { $inc: { age: 3 } });

        assert.equal(res.statusCode, 200);
        assert.equal(body.age, 15);
        assert.equal((await stored(customer._id)).age, 15);
      });

      it("PATCH /Customer/:id 200 - $unset removes a field", async () => {
        const { res, body } = await patch(customer._id, {
          $unset: { comment: "" },
        });

        assert.equal(res.statusCode, 200);
        assert.equal(body.comment, undefined);
        assert.ok(!("comment" in (await stored(customer._id))));
      });

      it("PATCH /Customer/:id 200 - $unset removes a nested field", async () => {
        const { res } = await patch(customer._id, {
          $unset: { "favorites.animal": "" },
        });

        assert.equal(res.statusCode, 200);
        assert.deepEqual((await stored(customer._id)).favorites, {
          color: "Black",
        });
      });

      it("PATCH /Customer/:id 200 - $push adds an element", async () => {
        const { res } = await patch(customer._id, {
          $push: { returns: products[0]._id },
        });

        assert.equal(res.statusCode, 200);
        assert.deepEqual(
          (await stored(customer._id)).returns.map(String),
          [products[0]._id, products[1]._id, products[0]._id].map(String)
        );
      });

      it("PATCH /Customer/:id 200 - $push adds the elements of $each", async () => {
        const { res } = await patch(customer._id, {
          $push: { returns: { $each: [products[2]._id, products[2]._id] } },
        });

        assert.equal(res.statusCode, 200);
        assert.equal((await stored(customer._id)).returns.length, 4);
      });

      it("PATCH /Customer/:id 200 - $addToSet adds an element once", async () => {
        await patch(customer._id, { $addToSet: { returns: products[2]._id } });

        const { res } = await patch(customer._id, {
          $addToSet: { returns: { $each: [products[2]._id, products[0]._id] } },
        });

        assert.equal(res.statusCode, 200);
        assert.deepEqual(
          (await stored(customer._id)).returns.map(String),
          products.map((product) => String(product._id))
        );
      });

      it("PATCH /Customer/:id 200 - $pull removes the elements equal to a value", async () => {
        const { res } = await patch(customer._id, {
          $pull: { returns: products[0]._id },
        });

        assert.equal(res.statusCode, 200);
        assert.deepEqual((await stored(customer._id)).returns.map(String), [
          String(products[1]._id),
        ]);
      });

      it("PATCH /Customer/:id 200 - $pull removes the elements in a list", async () => {
        const { res } = await patch(customer._id, {
          $pull: { returns: { $in: [products[0]._id, products[1]._id] } },
        });

        assert.equal(res.statusCode, 200);
        assert.deepEqual((await stored(customer._id)).returns, []);
      });

      it("PATCH /Customer/:id 200 - $pull removes the elements with a key equal to a value", async () => {
        const { res } = await patch(customer._id, {
          $pull: { purchases: { item: products[0]._id } },
        });

        assert.equal(res.statusCode, 200);

        const { purchases } = await stored(customer._id);

        assert.equal(purchases.length, 1);
        assert.equal(String(purchases[0].item), String(products[1]._id));
      });

      it("PATCH /Customer/:id 200 - applies several operators at once", async () => {
        const { res } = await patch(customer._id, {
          $set: { comment: "Updated", favorites: { animal: "Bear" } },
          $inc: { age: 1 },
          $push: { returns: products[2]._id },
        });

        assert.equal(res.statusCode, 200);

        const document = await stored(customer._id);

        assert.equal(document.comment, "Updated");
        assert.equal(document.age, 13);
        assert.equal(document.returns.length, 3);
        // $set goes through updateDeep as a body without operators does
        assert.deepEqual(document.favorites, {
          animal: "Bear",
          color: "Black",
        });
      });

      it("PATCH /Customer/:id 200 - a body without operators is a document", async () => {
        const { res } = await patch(customer._id, { age: 30 });

        assert.equal(res.statusCode, 200);
        assert.equal((await stored(customer._id)).age, 30);
      });

      describe("excluded fields", () => {
        it("PATCH /Customer/:id 200 - $unset does not remove a private field", async () => {
          const { res } = await patch(customer._id, {
            $unset: { ssn: "", comment: "" },
          });

          assert.equal(res.statusCode, 200);

          const document = await stored(customer._id);

          assert.equal(document.ssn, "123-45-6789");
          assert.ok(!("comment" in document));
        });

        it("PATCH /Customer/:id 200 - $unset does not remove the parent of a protected field", async () => {
          const { res } = await patch(customer._id, {
            $unset: { favorites: "" },
          });

          assert.equal(res.statusCode, 200);
          assert.deepEqual((await stored(customer._id)).favorites, {
            animal: "Boar",
            color: "Black",
          });
        });

        it("PATCH /Customer/:id 200 - $unset does not remove an array with a private field", async () => {
          const { res } = await patch(customer._id, {
            $unset: { purchases: "" },
          });

          assert.equal(res.statusCode, 200);
          assert.equal((await stored(customer._id)).purchases.length, 2);
        });

        it("PATCH /Customer/:id 200 - $set does not write a private field", async () => {
          const { res } = await patch(customer._id, {
            $set: { ssn: "000", "favorites.color": "Blue", comment: "Set" },
          });

          assert.equal(res.statusCode, 200);

          const document = await stored(customer._id);

          assert.equal(document.ssn, "123-45-6789");
          assert.equal(document.favorites.color, "Black");
          assert.equal(document.comment, "Set");
        });

        it("PATCH /Customer/:id 200 - $inc does not write a private field", async () => {
          const { res } = await patch(customer._id, {
            $inc: { "purchases.0.number": 10, "purchases.$[].number": 10 },
          });

          assert.equal(res.statusCode, 200);
          assert.deepEqual(
            (await stored(customer._id)).purchases.map(({ number }) => number),
            [1, 2]
          );
        });

        it("PATCH /Customer/:id 200 - $push does not write a private field of an element", async () => {
          const { res } = await patch(customer._id, {
            $push: {
              purchases: {
                $each: [
                  { item: products[2]._id, number: 100 },
                  { item: products[2]._id, number: 200 },
                ],
              },
            },
          });

          assert.equal(res.statusCode, 200);

          const { purchases } = await stored(customer._id);

          assert.equal(purchases.length, 4);
          assert.equal(String(purchases[2].item), String(products[2]._id));
          assert.equal(purchases[2].number, undefined);
          assert.equal(purchases[3].number, undefined);
        });

        // The elements are compared as they are stored: whether one is added
        // would tell what their private fields hold
        it("PATCH /Customer/:id 200 - $addToSet does not add to an array with a private field", async () => {
          for (const purchases of [
            { item: products[2]._id },
            { item: products[0]._id, number: 1 },
            { $each: [{ item: products[2]._id }] },
          ]) {
            const { res } = await patch(customer._id, {
              $addToSet: { purchases },
            });

            assert.equal(res.statusCode, 200);
            assert.equal((await stored(customer._id)).purchases.length, 2);
          }
        });

        it("PATCH /Customer/:id 200 - private access adds to an array with a private field", async () => {
          const { res } = await patch(
            customer._id,
            { $addToSet: { purchases: { item: products[2]._id, number: 3 } } },
            { "x-access": "private" }
          );

          assert.equal(res.statusCode, 200);

          const { purchases } = await stored(customer._id);

          assert.equal(purchases.length, 3);
          assert.equal(purchases[2].number, 3);
        });

        // As a document that sets the array without the element does
        it("PATCH /Customer/:id 200 - $pull removes an element with a private field", async () => {
          const { res, body } = await patch(customer._id, {
            $pull: { purchases: { item: products[1]._id } },
          });

          assert.equal(res.statusCode, 200);
          assert.equal(body.purchases.length, 1);
          assert.equal(body.purchases[0].number, undefined);
          assert.deepEqual(
            (await stored(customer._id)).purchases.map(({ number }) => number),
            [1]
          );
        });

        it("PATCH /Customer/:id 400 - $pull does not compare a private field", async () => {
          const { res, body } = await patch(customer._id, {
            $pull: { purchases: { number: 2 } },
          });

          assert.equal(res.statusCode, 400);
          assert.equal(body.message, "invalid_update_operators");
          assert.equal((await stored(customer._id)).purchases.length, 2);
        });

        it("PATCH /Customer/:id 200 - private access writes private fields", async () => {
          const { res } = await patch(
            customer._id,
            {
              $unset: { ssn: "" },
              $inc: { "purchases.0.number": 10 },
            },
            { "x-access": "private" }
          );

          assert.equal(res.statusCode, 200);

          const document = await stored(customer._id);

          assert.ok(!("ssn" in document));
          assert.deepEqual(
            document.purchases.map(({ number }) => number),
            [11, 2]
          );
        });

        it("PATCH /Customer/:id 200 - private access compares private fields in $pull", async () => {
          const { res } = await patch(
            customer._id,
            { $pull: { purchases: { number: 2 } } },
            { "x-access": "private" }
          );

          assert.equal(res.statusCode, 200);
          assert.deepEqual(
            (await stored(customer._id)).purchases.map(({ number }) => number),
            [1]
          );
        });

        it("PATCH /Customer/:id 200 - protected access writes protected fields only", async () => {
          const { res } = await patch(
            customer._id,
            { $unset: { ssn: "", "favorites.color": "" } },
            { "x-access": "protected" }
          );

          assert.equal(res.statusCode, 200);

          const document = await stored(customer._id);

          assert.equal(document.ssn, "123-45-6789");
          assert.deepEqual(document.favorites, { animal: "Boar" });
        });

        it("PATCH /Customer/:id 200 - does not write _id and the version key", async () => {
          const { res } = await patch(customer._id, {
            $inc: { __v: 5, age: 1 },
            $unset: { __v: "", _id: "" },
          });

          assert.equal(res.statusCode, 200);

          const document = await stored(customer._id);

          assert.equal(document.__v, 0);
          assert.equal(document.age, 13);
        });
      });

      describe("refused bodies", () => {
        const refused = {
          "an operator that is not supported": () => ({
            $rename: { ssn: "comment" },
          }),
          "an operator next to a field": () => ({
            age: 1,
            $inc: { age: 1 },
          }),
          "an operator without paths": () => ({ $inc: 1 }),
          "$inc by a value that is no number": () => ({
            $inc: { age: "1" },
          }),
          "$push with a modifier other than $each": () => ({
            $push: { returns: { $each: [products[2]._id], $position: 0 } },
          }),
          "$addToSet with a modifier on an array with a private field": () => ({
            $addToSet: { purchases: { $each: [], $position: 0 } },
          }),
          "$push with $sort": () => ({
            $push: { purchases: { $each: [], $sort: { number: 1 } } },
          }),
          "$pull with a query operator": () => ({
            $pull: { purchases: { item: { $ne: null } } },
          }),
          "$pull with $in next to another operator": () => ({
            $pull: { returns: { $in: [], $nin: [] } },
          }),
          "$pull with a nested condition": () => ({
            $pull: { purchases: { item: { _id: products[0]._id } } },
          }),
          "a path with a key that starts with $": () => ({
            $unset: { "favorites.$where": "" },
          }),
          "an empty path": () => ({ $unset: { "": "" } }),
          // JSON.parse makes __proto__ a key of its own, as a body parser does
          "a path that is __proto__": () =>
            JSON.parse('{"$push":{"__proto__":{"ssn":"000"},"returns":"x"}}'),
          "a path below __proto__": () =>
            JSON.parse('{"$unset":{"favorites.__proto__.animal":""}}'),
          "a condition on __proto__": () =>
            JSON.parse('{"$pull":{"purchases":{"__proto__":1}}}'),
        };

        for (const [name, getBody] of Object.entries(refused)) {
          it(`PATCH /Customer/:id 400 - ${name}`, async () => {
            const before = await stored(customer._id);
            const { res, body } = await patch(customer._id, getBody());

            assert.equal(res.statusCode, 400);
            assert.equal(body.message, "invalid_update_operators");
            assert.deepEqual(await stored(customer._id), before);
          });
        }

        for (const method of ["POST", "PUT"]) {
          it(`${method} /Customer/:id 400 - operators are for PATCH`, async () => {
            const { res, body } = await send(method, customer._id, {
              $inc: { age: 1 },
            });

            assert.equal(res.statusCode, 400);
            assert.equal(body.message, "invalid_update_operators");
            assert.equal((await stored(customer._id)).age, 12);
          });
        }
      });
    });

    describe("with some operators", () => {
      let app = createFn();
      let server;
      let customer;

      before((done) => {
        setup(
          start(app, { updateOperators: ["$inc"] }, (err) => {
            if (err) {
              return done(err);
            }

            db.models.Customer.create({ name: "Bob", age: 12, comment: "Boo" })
              .then((createdCustomer) => {
                customer = createdCustomer;
                server = app.listen(testPort, done);
              })
              .catch(done);
          })
        );
      });

      after((done) => {
        dismantle(app, server, done);
      });

      it("PATCH /Customer/:id 200 - applies an operator of the option", async () => {
        const { res } = await patch(customer._id, { $inc: { age: 1 } });

        assert.equal(res.statusCode, 200);
        assert.equal((await stored(customer._id)).age, 13);
      });

      for (const operator of [
        "$set",
        "$unset",
        "$push",
        "$addToSet",
        "$pull",
      ]) {
        it(`PATCH /Customer/:id 400 - refuses ${operator}, which is not in the option`, async () => {
          const { res, body } = await patch(customer._id, {
            [operator]: { comment: "" },
          });

          assert.equal(res.statusCode, 400);
          assert.equal(body.message, "invalid_update_operators");
          assert.equal((await stored(customer._id)).comment, "Boo");
        });
      }
    });

    describe("without the option", () => {
      let app = createFn();
      let server;
      let customer;

      before((done) => {
        setup(
          start(app, {}, (err) => {
            if (err) {
              return done(err);
            }

            db.models.Customer.create({ name: "Bob", age: 12, comment: "Boo" })
              .then((createdCustomer) => {
                customer = createdCustomer;
                server = app.listen(testPort, done);
              })
              .catch(done);
          })
        );
      });

      after((done) => {
        dismantle(app, server, done);
      });

      // As before the option: the keys are no paths of the schema. Mongoose 8
      // leaves them out of the update, mongoose 9 refuses the update.
      it("PATCH /Customer/:id - does not apply operators", async () => {
        const { res, body } = await patch(customer._id, {
          $inc: { age: 1 },
          $unset: { comment: "" },
        });

        if (mongoose.version.startsWith("8.")) {
          assert.equal(res.statusCode, 200);
        } else {
          assert.equal(res.statusCode, 400);
          assert.equal(body.name, "MongooseError");
        }

        const document = await stored(customer._id);

        assert.equal(document.age, 12);
        assert.equal(document.comment, "Boo");
      });
    });

    describe("serve", () => {
      it("throws on an operator that is not supported", () => {
        assert.throws(
          () =>
            serve(createFn(), db.models.Customer, {
              updateOperators: ["$rename"],
            }),
          /unknown operator "\$rename"/
        );
      });

      it("throws when the option is not an array", () => {
        assert.throws(
          () =>
            serve(createFn(), db.models.Customer, { updateOperators: "$inc" }),
          /must be an array/
        );
      });

      it("throws without findOneAndUpdate", () => {
        assert.throws(
          () =>
            serve(createFn(), db.models.Customer, {
              updateOperators: ["$inc"],
              findOneAndUpdate: false,
            }),
          /needs findOneAndUpdate/
        );
      });
    });
  });
}
