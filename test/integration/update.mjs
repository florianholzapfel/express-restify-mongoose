import assert from "assert";
import mongoose from "mongoose";
import request from "./request.mjs";
import { serve } from "../../dist/express-restify-mongoose.js";

import setupDb from "./setup.mjs";

export default function (createFn, setup, dismantle) {
  const db = setupDb();

  const testPort = 30023;
  const testUrl = `http://localhost:${testPort}`;
  const invalidId = "invalid-id";
  const randomId = new mongoose.Types.ObjectId().toHexString();
  const updateMethods = ["PATCH", "POST", "PUT"];

  // Mongoose 9 names the model in the message of every cast error
  const castErrorModel = mongoose.version.startsWith("8.")
    ? ""
    : ' for model "Customer"';

  describe("Update documents", () => {
    describe("findOneAndUpdate: true", () => {
      let app = createFn();
      let server;
      let customers;
      let products;
      let invoice;

      before((done) => {
        setup((err) => {
          if (err) {
            return done(err);
          }

          serve(app, db.models.Customer, {
            findOneAndUpdate: true,
            restify: app.isRestify,
          });

          serve(app, db.models.Invoice, {
            findOneAndUpdate: true,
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

          db.models.Customer.create([
            {
              name: "Bob",
            },
            {
              name: "John",
            },
          ])
            .then((createdCustomers) => {
              customers = createdCustomers;

              return db.models.Product.create([
                {
                  name: "Bobsleigh",
                },
                {
                  name: "Jacket",
                },
              ]);
            })
            .then((createdProducts) => {
              products = createdProducts;

              return db.models.Invoice.create({
                customer: customers[0]._id,
                products: createdProducts,
                amount: 100,
              });
            })
            .then((createdInvoice) => {
              invoice = createdInvoice;

              return db.models.Customer.create({
                name: "Jane",
                purchases: [
                  {
                    item: products[0]._id,
                    number: 1,
                  },
                  {
                    item: products[1]._id,
                    number: 3,
                  },
                ],
                returns: [products[0]._id, products[1]._id],
              });
            })
            .then((customer) => {
              customers.push(customer);
            })
            .then(done)
            .catch(done);
        });
      });

      after((done) => {
        dismantle(app, server, done);
      });

      updateMethods.forEach((method) => {
        it(`${method} /Customer/:id 200 - empty body`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Customer/${customers[0]._id}`,
              json: {},
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);
              assert.equal(body.name, "Bob");
              done();
            }
          );
        });

        it(`${method} /Customer/:id 200 - created id`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Customer/${customers[0]._id}`,
              json: {
                name: "Mike",
              },
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);
              assert.equal(body.name, "Mike");
              done();
            }
          );
        });

        it(`${method} /Customer/:id 400 - cast error`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Customer/${customers[0]._id}`,
              json: {
                age: "not a number",
              },
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 400);
              assert.deepEqual(body, {
                kind: "Number",
                message: `Cast to Number failed for value "not a number" (type string) at path "age"${castErrorModel}`,
                name: "CastError",
                path: "age",
                stringValue: '"not a number"',
                value: "not a number",
                valueType: "string",
              });
              done();
            }
          );
        });

        it(`${method} /Customer/:id 400 - mongo error`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Customer/${customers[0]._id}`,
              json: {
                name: "John",
              },
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 400);
              assert.equal(body.name, "MongoServerError");
              // Remove extra whitespace and allow code 11001 for MongoDB < 3
              assert.ok(
                body.message
                  .replace(/\s+/g, " ")
                  .replace("exception: ", "")
                  .match(
                    /E11000 duplicate key error (?:index|collection): database.customers(?:\.\$| index: )name_1 dup key: { (?:name|): "John" }/
                  ) !== null
              );
              assert.ok(body.code === 11000 || body.code === 11001);
              assert.ok(!body.codeName || body.codeName === "DuplicateKey"); // codeName is optional
              assert.equal(body.ok, 0);
              done();
            }
          );
        });

        it(`${method} /Customer/:id 400 - missing content type`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Customer/${customers[0]._id}`,
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 400);
              assert.deepEqual(JSON.parse(body), {
                name: "Error",
                message: "missing_content_type",
              });
              done();
            }
          );
        });

        it(`${method} /Customer/:id 400 - invalid content type`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Customer/${customers[0]._id}`,
              formData: {},
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 400);
              assert.deepEqual(JSON.parse(body), {
                name: "Error",
                message: "invalid_content_type",
              });
              done();
            }
          );
        });

        it(`${method} /Customer/:id 404 - invalid id`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Customer/${invalidId}`,
              json: {
                name: "Mike",
              },
            },
            (err, res) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 404);
              done();
            }
          );
        });

        it(`${method} /Customer/:id 404 - random id`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Customer/${randomId}`,
              json: {
                name: "Mike",
              },
            },
            (err, res) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 404);
              done();
            }
          );
        });

        it(`${method} /Invoice/:id 200 - referencing customer and product ids as strings`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Invoice/${invoice._id}`,
              json: {
                customer: customers[1]._id.toHexString(),
                products: products[1]._id.toHexString(),
              },
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);
              assert.equal(body.customer, customers[1]._id);
              assert.equal(body.products[0], products[1]._id);
              done();
            }
          );
        });

        it(`${method} /Invoice/:id 200 - referencing customer and products ids as strings`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Invoice/${invoice._id}`,
              json: {
                customer: customers[1]._id.toHexString(),
                products: [products[1]._id.toHexString()],
              },
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);
              assert.equal(body.customer, customers[1]._id);
              assert.equal(body.products[0], products[1]._id);
              done();
            }
          );
        });

        it(`${method} /Invoice/:id 200 - referencing customer and product ids`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Invoice/${invoice._id}`,
              json: {
                customer: customers[1]._id,
                products: products[1]._id,
              },
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);
              assert.equal(body.customer, customers[1]._id);
              assert.equal(body.products[0], products[1]._id);
              done();
            }
          );
        });

        it(`${method} /Invoice/:id 200 - referencing customer and products ids`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Invoice/${invoice._id}`,
              json: {
                customer: customers[1]._id,
                products: [products[1]._id],
              },
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);
              assert.equal(body.customer, customers[1]._id);
              assert.equal(body.products[0], products[1]._id);
              done();
            }
          );
        });

        describe("populated subdocument", () => {
          it(`${method} /Invoice/:id 200 - update with populated customer`, (done) => {
            db.models.Invoice.findById(invoice._id)
              .populate("customer")
              .exec()
              .then((invoice) => {
                assert.notEqual(invoice.amount, 200);
                invoice.amount = 200;

                request(
                  {
                    method,
                    url: `${testUrl}/api/v1/Invoice/${invoice._id}`,
                    json: invoice,
                  },
                  (err, res, body) => {
                    assert.ok(!err);
                    assert.equal(res.statusCode, 200);
                    assert.equal(body.amount, 200);
                    assert.equal(body.customer, invoice.customer._id);
                    done();
                  }
                );
              })
              .catch(done);
          });

          it(`${method} /Invoice/:id 200 - update with populated products`, (done) => {
            db.models.Invoice.findById(invoice._id)
              .populate("products")
              .exec()
              .then((invoice) => {
                assert.notEqual(invoice.amount, 200);
                invoice.amount = 200;

                request(
                  {
                    method,
                    url: `${testUrl}/api/v1/Invoice/${invoice._id}`,
                    json: invoice,
                  },
                  (err, res, body) => {
                    assert.ok(!err);
                    assert.equal(res.statusCode, 200);
                    assert.equal(body.amount, 200);
                    assert.deepEqual(body.products, [
                      invoice.products[0]._id.toHexString(),
                      invoice.products[1]._id.toHexString(),
                    ]);
                    done();
                  }
                );
              })
              .catch(done);
          });

          it(`${method} /Invoice/:id?populate=customer,products 200 - update with populated customer`, (done) => {
            db.models.Invoice.findById(invoice._id)
              .populate("customer products")
              .exec()
              .then((invoice) => {
                request(
                  {
                    method,
                    url: `${testUrl}/api/v1/Invoice/${invoice._id}`,
                    qs: {
                      populate: "customer,products",
                    },
                    json: invoice,
                  },
                  (err, res, body) => {
                    assert.ok(!err);
                    assert.equal(res.statusCode, 200);
                    assert.ok(body.customer);
                    assert.equal(body.customer._id, invoice.customer._id);
                    assert.equal(body.customer.name, invoice.customer.name);
                    assert.ok(body.products);
                    assert.equal(
                      body.products[0]._id,
                      invoice.products[0]._id.toHexString()
                    );
                    assert.equal(
                      body.products[0].name,
                      invoice.products[0].name
                    );
                    assert.equal(
                      body.products[1]._id,
                      invoice.products[1]._id.toHexString()
                    );
                    assert.equal(
                      body.products[1].name,
                      invoice.products[1].name
                    );
                    done();
                  }
                );
              })
              .catch(done);
          });

          it(`${method} /Customer/:id 200 - update with reduced count of populated returns`, (done) => {
            db.models.Customer.findOne({ name: "Jane" })
              .populate("purchases returns")
              .exec()
              .then((customer) => {
                customer.returns = [customer.returns[1]];
                request(
                  {
                    method,
                    url: `${testUrl}/api/v1/Customer/${customer._id}`,
                    qs: {
                      populate: "returns,purchases.item",
                    },
                    json: customer,
                  },
                  (err, res, body) => {
                    assert.ok(!err);
                    assert.equal(res.statusCode, 200);
                    assert.ok(body.returns);
                    assert.equal(body.returns.length, 1);
                    assert.equal(body.returns[0]._id, products[1]._id);
                    done();
                  }
                );
              })
              .catch(done);
          });

          it(`${method} /Customer/:id 200 - keeps the ids next to populated returns`, (done) => {
            const customer = customers[2];

            request(
              {
                method,
                url: `${testUrl}/api/v1/Customer/${customer._id}`,
                json: {
                  returns: [
                    products[0]._id.toHexString(),
                    { _id: products[1]._id.toHexString(), name: "Jacket" },
                  ],
                },
              },
              (err, res, body) => {
                assert.ok(!err);
                assert.equal(res.statusCode, 200);
                assert.deepEqual(body.returns, [
                  products[0]._id.toHexString(),
                  products[1]._id.toHexString(),
                ]);
                done();
              }
            );
          });

          it(`${method} /Customer/:id 200 - update with a populated nested reference`, (done) => {
            const customer = customers[0];

            request(
              {
                method,
                url: `${testUrl}/api/v1/Customer/${customer._id}`,
                json: {
                  favorites: {
                    purchase: {
                      item: {
                        _id: products[1]._id.toHexString(),
                        name: "Jacket",
                      },
                      number: 2,
                    },
                  },
                },
              },
              (err, res, body) => {
                assert.ok(!err);
                assert.equal(res.statusCode, 200);
                assert.equal(
                  body.favorites.purchase.item,
                  products[1]._id.toHexString()
                );
                assert.equal(body.favorites.purchase.number, 2);
                done();
              }
            );
          });

          it(`${method} /Customer/:id 200 - a null in an array of references`, (done) => {
            const customer = customers[2];

            request(
              {
                method,
                url: `${testUrl}/api/v1/Customer/${customer._id}`,
                json: {
                  returns: [null, products[1]._id.toHexString()],
                },
              },
              (err, res, body) => {
                assert.ok(!err);
                assert.equal(res.statusCode, 200);
                assert.deepEqual(body.returns, [
                  null,
                  products[1]._id.toHexString(),
                ]);
                done();
              }
            );
          });
        });
      });

      it("PATCH /Customer 404 (Express), 405 (Restify)", (done) => {
        request.patch(
          {
            url: `${testUrl}/api/v1/Customer`,
            json: {},
          },
          (err, res) => {
            assert.ok(!err);
            if (app.isRestify) {
              assert.equal(res.statusCode, 405);
            } else {
              assert.equal(res.statusCode, 404);
            }
            done();
          }
        );
      });

      it("PUT /Customer 404 (Express), 405 (Restify)", (done) => {
        request.put(
          {
            url: `${testUrl}/api/v1/Customer`,
            json: {},
          },
          (err, res) => {
            assert.ok(!err);
            if (app.isRestify) {
              assert.equal(res.statusCode, 405);
            } else {
              assert.equal(res.statusCode, 404);
            }
            done();
          }
        );
      });
    });

    describe("findOneAndUpdate: false", () => {
      let app = createFn();
      let server;
      let customers;
      let products;
      let invoice;

      before((done) => {
        setup((err) => {
          if (err) {
            return done(err);
          }

          serve(app, db.models.Customer, {
            findOneAndUpdate: false,
            restify: app.isRestify,
          });

          serve(app, db.models.Invoice, {
            findOneAndUpdate: false,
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

          db.models.Customer.create([
            {
              name: "Bob",
            },
            {
              name: "John",
            },
          ])
            .then((createdCustomers) => {
              customers = createdCustomers;

              return db.models.Product.create([
                {
                  name: "Bobsleigh",
                },
                {
                  name: "Jacket",
                },
              ]);
            })
            .then((createdProducts) => {
              products = createdProducts;

              return db.models.Invoice.create({
                customer: customers[0]._id,
                products: createdProducts,
                amount: 100,
              });
            })
            .then((createdInvoice) => {
              invoice = createdInvoice;

              return db.models.Customer.create({
                name: "Jane",
                purchases: [
                  {
                    item: products[0]._id,
                    number: 1,
                  },
                  {
                    item: products[1]._id,
                    number: 3,
                  },
                ],
                returns: [products[0]._id, products[1]._id],
              });
            })
            .then((customer) => {
              customers.push(customer);
            })
            .then(done)
            .catch(done);
        });
      });

      after((done) => {
        dismantle(app, server, done);
      });

      updateMethods.forEach((method) => {
        it(`${method} /Customer/:id 200 - empty body`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Customer/${customers[0]._id}`,
              json: {},
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);
              assert.equal(body.name, "Bob");
              done();
            }
          );
        });

        it(`${method} /Customer/:id 200 - created id`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Customer/${customers[0]._id}`,
              json: {
                name: "Mike",
              },
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);
              assert.equal(body.name, "Mike");
              done();
            }
          );
        });

        it(`${method} /Customer/:id 400 - validation error`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Customer/${customers[0]._id}`,
              json: {
                age: "not a number",
              },
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 400);
              assert.deepEqual(body, {
                name: "ValidationError",
                _message: "Customer validation failed",
                message: `Customer validation failed: age: Cast to Number failed for value "not a number" (type string) at path "age"${castErrorModel}`,
                errors: {
                  age: {
                    kind: "Number",
                    message: `Cast to Number failed for value "not a number" (type string) at path "age"${castErrorModel}`,
                    name: "CastError",
                    path: "age",
                    stringValue: '"not a number"',
                    value: "not a number",
                    valueType: "string",
                  },
                },
              });
              done();
            }
          );
        });

        it(`${method} /Customer/:id 400 - mongo error`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Customer/${customers[0]._id}`,
              json: {
                name: "John",
              },
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 400);
              // Remove extra whitespace, allow 6, 8, or 9 keys and code 11001 for MongoDB < 3
              assert.equal(body.name, "MongoServerError");
              assert.ok(
                body.message
                  .replace(/\s+/g, " ")
                  .replace("exception: ", "")
                  .match(
                    /E11000 duplicate key error (?:index|collection): database.customers(?:\.\$| index: )name_1 dup key: { (?:name|): "John" }/
                  ) !== null
              );
              assert.ok(body.code === 11000 || body.code === 11001);
              assert.ok(!body.writeErrors || body.writeErrors.length === 1);
              done();
            }
          );
        });

        it(`${method} /Customer/:id 400 - missing content type`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Customer/${customers[0]._id}`,
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 400);
              assert.deepEqual(JSON.parse(body), {
                name: "Error",
                message: "missing_content_type",
              });
              done();
            }
          );
        });

        it(`${method} /Customer/:id 400 - invalid content type`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Customer/${customers[0]._id}`,
              formData: {
                name: "Mike",
              },
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 400);
              assert.deepEqual(JSON.parse(body), {
                name: "Error",
                message: "invalid_content_type",
              });
              done();
            }
          );
        });

        it(`${method} /Customer/:id 404 - invalid id`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Customer/${invalidId}`,
              json: {
                name: "Mike",
              },
            },
            (err, res) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 404);
              done();
            }
          );
        });

        it(`${method} /Customer/:id 404 - random id`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Customer/${randomId}`,
              json: {
                name: "Mike",
              },
            },
            (err, res) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 404);
              done();
            }
          );
        });

        it(`${method} /Invoice/:id 200 - referencing customer and product ids as strings`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Invoice/${invoice._id}`,
              json: {
                customer: customers[1]._id.toHexString(),
                products: products[1]._id.toHexString(),
              },
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);
              assert.equal(body.customer, customers[1]._id);
              assert.equal(body.products[0], products[1]._id);
              done();
            }
          );
        });

        it(`${method} /Invoice/:id 200 - referencing customer and products ids as strings`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Invoice/${invoice._id}`,
              json: {
                customer: customers[1]._id.toHexString(),
                products: [products[1]._id.toHexString()],
              },
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);
              assert.equal(body.customer, customers[1]._id);
              assert.equal(body.products[0], products[1]._id);
              done();
            }
          );
        });

        it(`${method} /Invoice/:id 200 - referencing customer and product ids`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Invoice/${invoice._id}`,
              json: {
                customer: customers[1]._id,
                products: products[1]._id,
              },
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);
              assert.equal(body.customer, customers[1]._id);
              assert.equal(body.products[0], products[1]._id);
              done();
            }
          );
        });

        it(`${method} /Invoice/:id 200 - referencing customer and products ids`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Invoice/${invoice._id}`,
              json: {
                customer: customers[1]._id,
                products: [products[1]._id],
              },
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);
              assert.equal(body.customer, customers[1]._id);
              assert.equal(body.products[0], products[1]._id);
              done();
            }
          );
        });

        describe("populated subdocument", () => {
          it(`${method} /Invoice/:id 200 - update with populated customer`, (done) => {
            db.models.Invoice.findById(invoice._id)
              .populate("customer")
              .exec()
              .then((invoice) => {
                assert.notEqual(invoice.amount, 200);
                invoice.amount = 200;

                request(
                  {
                    method,
                    url: `${testUrl}/api/v1/Invoice/${invoice._id}`,
                    json: invoice,
                  },
                  (err, res, body) => {
                    assert.ok(!err);
                    assert.equal(res.statusCode, 200);
                    assert.equal(body.amount, 200);
                    assert.equal(body.customer, invoice.customer._id);
                    done();
                  }
                );
              })
              .catch(done);
          });

          it(`${method} /Invoice/:id 200 - update with populated products`, (done) => {
            db.models.Invoice.findById(invoice._id)
              .populate("products")
              .exec()
              .then((invoice) => {
                assert.notEqual(invoice.amount, 200);
                invoice.amount = 200;

                request(
                  {
                    method,
                    url: `${testUrl}/api/v1/Invoice/${invoice._id}`,
                    json: invoice,
                  },
                  (err, res, body) => {
                    assert.ok(!err);
                    assert.equal(res.statusCode, 200);
                    assert.equal(body.amount, 200);
                    assert.deepEqual(body.products, [
                      invoice.products[0]._id.toHexString(),
                      invoice.products[1]._id.toHexString(),
                    ]);
                    done();
                  }
                );
              })
              .catch(done);
          });

          it(`${method} /Invoice/:id?populate=customer,products 200 - update with populated customer`, (done) => {
            db.models.Invoice.findById(invoice._id)
              .populate("customer products")
              .exec()
              .then((invoice) => {
                request(
                  {
                    method,
                    url: `${testUrl}/api/v1/Invoice/${invoice._id}`,
                    qs: {
                      populate: "customer,products",
                    },
                    json: invoice,
                  },
                  (err, res, body) => {
                    assert.ok(!err);
                    assert.equal(res.statusCode, 200);
                    assert.ok(body.customer);
                    assert.equal(body.customer._id, invoice.customer._id);
                    assert.equal(body.customer.name, invoice.customer.name);
                    assert.ok(body.products);
                    assert.equal(
                      body.products[0]._id,
                      invoice.products[0]._id.toHexString()
                    );
                    assert.equal(
                      body.products[0].name,
                      invoice.products[0].name
                    );
                    assert.equal(
                      body.products[1]._id,
                      invoice.products[1]._id.toHexString()
                    );
                    assert.equal(
                      body.products[1].name,
                      invoice.products[1].name
                    );
                    done();
                  }
                );
              })
              .catch(done);
          });

          it(`${method} /Customer/:id 200 - update with reduced count of populated returns`, (done) => {
            db.models.Customer.findOne({ name: "Jane" })
              .populate("purchases returns")
              .exec()
              .then((customer) => {
                customer.returns = [customer.returns[1]];
                request(
                  {
                    method,
                    url: `${testUrl}/api/v1/Customer/${customer._id}`,
                    qs: {
                      populate: "returns,purchases.item",
                    },
                    json: customer,
                  },
                  (err, res, body) => {
                    assert.ok(!err);
                    assert.equal(res.statusCode, 200);
                    assert.ok(body.returns);
                    assert.equal(body.returns.length, 1);
                    assert.equal(body.returns[0]._id, products[1]._id);
                    done();
                  }
                );
              })
              .catch(done);
          });

          it(`${method} /Customer/:id 200 - keeps the ids next to populated returns`, (done) => {
            const customer = customers[2];

            request(
              {
                method,
                url: `${testUrl}/api/v1/Customer/${customer._id}`,
                json: {
                  returns: [
                    products[0]._id.toHexString(),
                    { _id: products[1]._id.toHexString(), name: "Jacket" },
                  ],
                },
              },
              (err, res, body) => {
                assert.ok(!err);
                assert.equal(res.statusCode, 200);
                assert.deepEqual(body.returns, [
                  products[0]._id.toHexString(),
                  products[1]._id.toHexString(),
                ]);
                done();
              }
            );
          });

          it(`${method} /Customer/:id 200 - update with a populated nested reference`, (done) => {
            const customer = customers[0];

            request(
              {
                method,
                url: `${testUrl}/api/v1/Customer/${customer._id}`,
                json: {
                  favorites: {
                    purchase: {
                      item: {
                        _id: products[1]._id.toHexString(),
                        name: "Jacket",
                      },
                      number: 2,
                    },
                  },
                },
              },
              (err, res, body) => {
                assert.ok(!err);
                assert.equal(res.statusCode, 200);
                assert.equal(
                  body.favorites.purchase.item,
                  products[1]._id.toHexString()
                );
                assert.equal(body.favorites.purchase.number, 2);
                done();
              }
            );
          });
        });
      });

      it("PATCH /Customer 404 (Express), 405 (Restify)", (done) => {
        request.patch(
          {
            url: `${testUrl}/api/v1/Customer`,
            json: {},
          },
          (err, res) => {
            assert.ok(!err);
            if (app.isRestify) {
              assert.equal(res.statusCode, 405);
            } else {
              assert.equal(res.statusCode, 404);
            }
            done();
          }
        );
      });

      it("PUT /Customer 404 (Express), 405 (Restify)", (done) => {
        request.put(
          {
            url: `${testUrl}/api/v1/Customer`,
            json: {},
          },
          (err, res) => {
            assert.ok(!err);
            if (app.isRestify) {
              assert.equal(res.statusCode, 405);
            } else {
              assert.equal(res.statusCode, 404);
            }
            done();
          }
        );
      });
    });

    describe("optimisticConcurrency", () => {
      const VersionedCustomer =
        mongoose.models.VersionedCustomer ||
        mongoose.model(
          "VersionedCustomer",
          new mongoose.Schema(
            { name: String },
            { optimisticConcurrency: true, versionKey: "version" }
          )
        );
      let app = createFn();
      let server;
      let customer;

      before((done) => {
        setup((err) => {
          if (err) {
            return done(err);
          }

          serve(app, VersionedCustomer, {
            findOneAndUpdate: false,
            optimisticConcurrency: true,
            restify: app.isRestify,
          });

          server = app.listen(testPort, done);
        });
      });

      beforeEach((done) => {
        VersionedCustomer.deleteMany({})
          .then(() => VersionedCustomer.create({ name: "Bob" }))
          .then((created) => {
            customer = created;
            done();
          })
          .catch(done);
      });

      after((done) => {
        dismantle(app, server, done);
      });

      updateMethods.forEach((method) => {
        it(`${method} /VersionedCustomer/:id 400 - stale version`, (done) => {
          VersionedCustomer.findByIdAndUpdate(customer._id, {
            $set: { name: "Current" },
            $inc: { version: 1 },
          })
            .then(() => {
              request(
                {
                  method,
                  url: `${testUrl}/api/v1/VersionedCustomer/${customer._id}`,
                  json: { name: "Stale", version: customer.get("version") },
                },
                (err, res, body) => {
                  assert.ok(!err);
                  assert.equal(res.statusCode, 400);
                  assert.equal(body.name, "VersionError");
                  VersionedCustomer.findById(customer._id)
                    .then((document) => {
                      assert.equal(document.name, "Current");
                      assert.equal(document.get("version"), 1);
                      done();
                    })
                    .catch(done);
                }
              );
            })
            .catch(done);
        });

        it(`${method} /VersionedCustomer/:id 200 - current version`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/VersionedCustomer/${customer._id}`,
              json: { name: "Updated", version: customer.get("version") },
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);
              assert.equal(body.name, "Updated");
              assert.equal(body.version, customer.get("version") + 1);
              done();
            }
          );
        });
      });

      it("PATCH /VersionedCustomer/:id 200 - no version sent", (done) => {
        request.patch(
          {
            url: `${testUrl}/api/v1/VersionedCustomer/${customer._id}`,
            json: { name: "Updated" },
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.name, "Updated");
            assert.equal(body.version, customer.get("version") + 1);
            done();
          }
        );
      });

      it("PATCH /VersionedCustomer/:id 200 - null is no version", (done) => {
        request.patch(
          {
            url: `${testUrl}/api/v1/VersionedCustomer/${customer._id}`,
            json: { name: "Updated", version: null },
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.name, "Updated");
            assert.equal(body.version, customer.get("version") + 1);
            done();
          }
        );
      });

      it("PATCH /VersionedCustomer/:id 400 - version ahead of the document", (done) => {
        request.patch(
          {
            url: `${testUrl}/api/v1/VersionedCustomer/${customer._id}`,
            json: { name: "Ahead", version: 999 },
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 400);
            assert.equal(body.name, "VersionError");
            VersionedCustomer.findById(customer._id)
              .then((document) => {
                assert.equal(document.name, "Bob");
                assert.equal(document.get("version"), 0);
                done();
              })
              .catch(done);
          }
        );
      });

      it("PATCH /VersionedCustomer/:id 400 - version that is no number", (done) => {
        request.patch(
          {
            url: `${testUrl}/api/v1/VersionedCustomer/${customer._id}`,
            json: { name: "Cast", version: { $gt: 0 } },
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 400);
            assert.equal(body.name, "CastError");
            VersionedCustomer.findById(customer._id)
              .then((document) => {
                assert.equal(document.name, "Bob");
                assert.equal(document.get("version"), 0);
                done();
              })
              .catch(done);
          }
        );
      });
    });

    // The version of a request is compared, it is never written: mongoose
    // writes a version that was set on a document where it checks none
    describe("optimisticConcurrency - version is not written", () => {
      function model(name, definition, schemaOptions) {
        return (
          mongoose.models[name] ||
          mongoose.model(
            name,
            new mongoose.Schema(definition, {
              versionKey: "version",
              ...schemaOptions,
            })
          )
        );
      }

      // Checked for the updates that modify status
      const ListedCustomer = model(
        "VersionedListedCustomer",
        { name: String, status: String },
        { optimisticConcurrency: ["status"] }
      );
      const HiddenCustomer = model(
        "VersionedHiddenCustomer",
        { name: String, version: { type: Number, select: false } },
        { optimisticConcurrency: true }
      );
      const PlainCustomer = model(
        "VersionedPlainCustomer",
        { name: String },
        {}
      );
      const models = [ListedCustomer, HiddenCustomer, PlainCustomer];
      let app = createFn();
      let server;

      before((done) => {
        setup((err) => {
          if (err) {
            return done(err);
          }

          models.forEach((Model) => {
            serve(app, Model, {
              findOneAndUpdate: false,
              optimisticConcurrency: true,
              restify: app.isRestify,
            });
          });

          server = app.listen(testPort, done);
        });
      });

      beforeEach((done) => {
        Promise.all(models.map((Model) => Model.deleteMany({})))
          .then(() => done())
          .catch(done);
      });

      after((done) => {
        dismantle(app, server, done);
      });

      // Creates a document with the version 3, sends the body and hands the
      // response and the stored document to check
      function patch(Model, json, check, done) {
        Model.create({ name: "Bob", status: "new" })
          .then((created) =>
            Model.findByIdAndUpdate(created._id, { $set: { version: 3 } })
          )
          .then((created) => {
            request.patch(
              {
                url: `${testUrl}/api/v1/${Model.modelName}/${created._id}`,
                json,
              },
              (err, res, body) => {
                assert.ok(!err);
                Model.findById(created._id)
                  .select("+version")
                  .then((stored) => {
                    check(res, body, stored);
                    done();
                  })
                  .catch(done);
              }
            );
          })
          .catch(done);
      }

      [2, 999].forEach((version) => {
        it(`PATCH 200 - schema lists paths, another path, version ${version} is not written`, (done) => {
          patch(
            ListedCustomer,
            { name: "Updated", version },
            (res, body, stored) => {
              assert.equal(res.statusCode, 200);
              assert.equal(stored.name, "Updated");
              assert.equal(stored.get("version"), 3);
            },
            done
          );
        });
      });

      it("PATCH 200 - schema lists paths, only a version is not written", (done) => {
        patch(
          ListedCustomer,
          { version: 999 },
          (res, body, stored) => {
            assert.equal(res.statusCode, 200);
            assert.equal(stored.get("version"), 3);
          },
          done
        );
      });

      it("PATCH 400 - schema lists paths, listed path, stale version", (done) => {
        patch(
          ListedCustomer,
          { status: "stale", version: 2 },
          (res, body, stored) => {
            assert.equal(res.statusCode, 400);
            assert.equal(body.name, "VersionError");
            assert.equal(stored.status, "new");
            assert.equal(stored.get("version"), 3);
          },
          done
        );
      });

      it("PATCH 200 - schema lists paths, listed path, current version", (done) => {
        patch(
          ListedCustomer,
          { status: "current", version: 3 },
          (res, body, stored) => {
            assert.equal(res.statusCode, 200);
            assert.equal(stored.status, "current");
            assert.equal(stored.get("version"), 4);
          },
          done
        );
      });

      it("PATCH 200 - version is not selected, it is not written", (done) => {
        patch(
          HiddenCustomer,
          { name: "Updated", version: 999 },
          (res, body, stored) => {
            assert.equal(res.statusCode, 200);
            assert.equal(stored.name, "Updated");
            assert.equal(stored.get("version"), 3);
          },
          done
        );
      });

      it("PATCH 200 - schema without optimisticConcurrency, version is ignored", (done) => {
        patch(
          PlainCustomer,
          { name: "Updated", version: 999 },
          (res, body, stored) => {
            assert.equal(res.statusCode, 200);
            assert.equal(stored.name, "Updated");
            assert.equal(stored.get("version"), 3);
          },
          done
        );
      });
    });
  });
}
