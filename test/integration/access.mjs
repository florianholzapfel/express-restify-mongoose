import assert from "assert";
import request from "./request.mjs";
import { serve } from "../../dist/express-restify-mongoose.js";

import setupDb from "./setup.mjs";

export default function (createFn, setup, dismantle) {
  const db = setupDb();

  const testPort = 30023;
  const testUrl = `http://localhost:${testPort}`;
  const updateMethods = ["PATCH", "POST", "PUT"];

  describe("access", () => {
    describe("private - include private and protected fields", () => {
      let app = createFn();
      let server;
      let product;
      let customer;
      let invoice;
      let account;
      let repeatCustomer;
      let repeatCustomerInvoice;

      before((done) => {
        setup((err) => {
          if (err) {
            return done(err);
          }

          serve(app, db.models.RepeatCustomer, {
            private: ["job"],
            protected: ["status"],
            access: () => {
              return "private";
            },
            restify: app.isRestify,
          });

          serve(app, db.models.Customer, {
            private: [
              "age",
              "favorites.animal",
              "favorites.purchase.number",
              "purchases.number",
              "privateDoes.notExist",
            ],
            protected: ["comment", "favorites.color", "protectedDoes.notExist"],
            access: () => {
              return Promise.resolve("private");
            },
            restify: app.isRestify,
          });

          serve(app, db.models.Invoice, {
            private: ["amount"],
            protected: ["receipt"],
            access: () => {
              return "private";
            },
            restify: app.isRestify,
          });

          serve(app, db.models.Product, {
            private: ["department.code"],
            protected: ["price"],
            access: () => {
              return "private";
            },
            restify: app.isRestify,
          });

          serve(app, db.models.Account, {
            private: ["accountNumber"],
            protected: ["points"],
            access: () => {
              return "private";
            },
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

          db.models.Product.create({
            name: "Bobsleigh",
            price: 42,
            department: {
              code: 51,
            },
          })
            .then((createdProduct) => {
              product = createdProduct;

              return db.models.Customer.create({
                name: "Bob",
                age: 12,
                comment: "Boo",
                favorites: {
                  animal: "Boar",
                  color: "Black",
                  purchase: {
                    item: product._id,
                    number: 1,
                  },
                },
                purchases: [
                  {
                    item: product._id,
                    number: 2,
                  },
                ],
                returns: [product._id],
              });
            })
            .then((createdCustomer) => {
              customer = createdCustomer;

              return db.models.Invoice.create({
                customer: customer._id,
                amount: 100,
                receipt: "A",
              });
            })
            .then((createdInvoice) => {
              invoice = createdInvoice;

              return db.models.Account.create({
                accountNumber: "123XYZ",
                points: 244,
              });
            })
            .then((createdAccount) => {
              account = createdAccount;

              return db.models.RepeatCustomer.create({
                account: account._id,
                name: "Mike",
                visits: 24,
                status: "Awesome",
                job: "Hunter",
              });
            })
            .then((createdRepeatCustomer) => {
              repeatCustomer = createdRepeatCustomer;

              return db.models.Invoice.create({
                customer: repeatCustomer._id,
                amount: 200,
                receipt: "B",
              });
            })
            .then((createdRepeatCustomerInvoice) => {
              repeatCustomerInvoice = createdRepeatCustomerInvoice;
            })
            .then(done)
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
            assert.equal(body[0].name, "Bob");
            assert.equal(body[0].age, 12);
            assert.equal(body[0].comment, "Boo");
            assert.equal(body[0].purchases.length, 1);
            assert.deepEqual(body[0].favorites, {
              animal: "Boar",
              color: "Black",
              purchase: {
                item: product._id.toHexString(),
                number: 1,
              },
            });
            done();
          }
        );
      });

      it("GET /Customer?query&sort 200 - may filter and sort by private fields", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer`,
            qs: {
              query: JSON.stringify({ age: 12, comment: "Boo" }),
              sort: "-age",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.length, 1);
            assert.equal(body[0].age, 12);
            done();
          }
        );
      });

      it("GET /Customer?distinct=age 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer`,
            qs: {
              distinct: "age",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.length, 1);
            assert.equal(body[0], 12);
            done();
          }
        );
      });

      it("GET /Customer?distinct=comment 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer`,
            qs: {
              distinct: "comment",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.length, 1);
            assert.equal(body[0], "Boo");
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
            assert.equal(body.age, 12);
            assert.equal(body.comment, "Boo");
            assert.equal(body.purchases.length, 1);
            assert.deepEqual(body.favorites, {
              animal: "Boar",
              color: "Black",
              purchase: {
                item: product._id.toHexString(),
                number: 1,
              },
            });
            done();
          }
        );
      });

      it("GET /Customer/:id?distinct=age 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer/${customer._id}`,
            qs: {
              distinct: "age",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.length, 1);
            assert.equal(body[0], 12);
            done();
          }
        );
      });

      it("GET /Customer/:id?distinct=comment 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer/${customer._id}`,
            qs: {
              distinct: "comment",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.length, 1);
            assert.equal(body[0], "Boo");
            done();
          }
        );
      });

      it("GET /Customer?populate=favorites.purchase.item,purchases.item,returns 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer`,
            qs: {
              populate: "favorites.purchase.item,purchases.item,returns",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.length, 2);
            assert.equal(body[0].name, "Bob");
            assert.equal(body[0].age, 12);
            assert.equal(body[0].comment, "Boo");
            assert.deepEqual(body[0].favorites, {
              animal: "Boar",
              color: "Black",
              purchase: {
                item: {
                  __v: 0,
                  _id: product._id.toHexString(),
                  name: "Bobsleigh",
                  price: 42,
                  department: {
                    code: 51,
                  },
                },
                number: 1,
              },
            });
            assert.equal(body[0].purchases.length, 1);
            assert.ok(body[0].purchases[0].item);
            assert.equal(
              body[0].purchases[0].item._id,
              product._id.toHexString()
            );
            assert.equal(body[0].purchases[0].item.name, "Bobsleigh");
            assert.equal(body[0].purchases[0].item.price, 42);
            assert.deepEqual(body[0].purchases[0].item.department, {
              code: 51,
            });
            assert.equal(body[0].purchases[0].number, 2);
            assert.equal(body[0].returns.length, 1);
            assert.equal(body[0].returns[0].name, "Bobsleigh");
            assert.equal(body[0].returns[0].price, 42);
            assert.deepEqual(body[0].returns[0].department, {
              code: 51,
            });
            done();
          }
        );
      });

      it("GET /Customer/:id?populate=favorites.purchase.item,purchases.item,returns 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer/${customer._id}`,
            qs: {
              populate: "favorites.purchase.item,purchases.item,returns",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.name, "Bob");
            assert.equal(body.age, 12);
            assert.equal(body.comment, "Boo");
            assert.deepEqual(body.favorites, {
              animal: "Boar",
              color: "Black",
              purchase: {
                item: {
                  __v: 0,
                  _id: product._id.toHexString(),
                  name: "Bobsleigh",
                  price: 42,
                  department: {
                    code: 51,
                  },
                },
                number: 1,
              },
            });
            assert.equal(body.purchases.length, 1);
            assert.ok(body.purchases[0].item);
            assert.equal(body.purchases[0].item._id, product._id.toHexString());
            assert.equal(body.purchases[0].item.name, "Bobsleigh");
            assert.equal(body.purchases[0].item.price, 42);
            assert.deepEqual(body.purchases[0].item.department, {
              code: 51,
            });
            assert.equal(body.purchases[0].number, 2);
            assert.equal(body.returns.length, 1);
            assert.equal(body.returns[0].name, "Bobsleigh");
            assert.equal(body.returns[0].price, 42);
            assert.deepEqual(body.returns[0].department, {
              code: 51,
            });
            done();
          }
        );
      });

      it("GET /Invoice?populate=customer 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Invoice`,
            qs: {
              populate: "customer",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.length, 2);
            assert.ok(body[0].customer);
            assert.equal(body[0].amount, 100);
            assert.equal(body[0].receipt, "A");
            assert.equal(body[0].customer.name, "Bob");
            assert.equal(body[0].customer.age, 12);
            assert.equal(body[0].customer.comment, "Boo");
            assert.equal(body[0].customer.purchases.length, 1);
            assert.deepEqual(body[0].customer.favorites, {
              animal: "Boar",
              color: "Black",
              purchase: {
                item: product._id.toHexString(),
                number: 1,
              },
            });
            done();
          }
        );
      });

      it("GET /Invoice/:id?populate=customer 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Invoice/${invoice._id}`,
            qs: {
              populate: "customer",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.ok(body.customer);
            assert.equal(body.amount, 100);
            assert.equal(body.receipt, "A");
            assert.equal(body.customer.name, "Bob");
            assert.equal(body.customer.age, 12);
            assert.equal(body.customer.comment, "Boo");
            assert.equal(body.customer.purchases.length, 1);
            assert.deepEqual(body.customer.favorites, {
              animal: "Boar",
              color: "Black",
              purchase: {
                item: product._id.toHexString(),
                number: 1,
              },
            });
            done();
          }
        );
      });

      updateMethods.forEach((method) => {
        it(`${method} /Customer/:id - saves all fields`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Customer/${customer._id}`,
              json: {
                name: "John",
                age: 24,
                comment: "Jumbo",
                favorites: {
                  animal: "Jaguar",
                  color: "Jade",
                  purchase: {
                    number: 2,
                  },
                },
              },
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);
              assert.equal(body.name, "John");
              assert.equal(body.age, 24);
              assert.equal(body.comment, "Jumbo");
              assert.equal(body.purchases.length, 1);
              assert.deepEqual(body.favorites, {
                animal: "Jaguar",
                color: "Jade",
                purchase: {
                  item: product._id.toHexString(),
                  number: 2,
                },
              });
              done();
            }
          );
        });

        it(`${method} /Customer/:id - saves all fields (falsy values)`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Customer/${customer._id}`,
              json: {
                age: 0,
                comment: "",
                favorites: {
                  animal: "",
                  color: "",
                  purchase: {
                    number: 0,
                  },
                },
              },
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);
              assert.equal(body.name, "Bob");
              assert.equal(body.age, 0);
              assert.equal(body.comment, "");
              assert.equal(body.purchases.length, 1);
              assert.deepEqual(body.favorites, {
                animal: "",
                color: "",
                purchase: {
                  item: product._id.toHexString(),
                  number: 0,
                },
              });
              done();
            }
          );
        });
      });

      it("GET /RepeatCustomer 200 - discriminator", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/RepeatCustomer`,
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.length, 1);
            assert.equal(body[0].account, account._id.toHexString());
            assert.equal(body[0].name, "Mike");
            assert.equal(body[0].visits, 24);
            assert.equal(body[0].status, "Awesome");
            assert.equal(body[0].job, "Hunter");
            done();
          }
        );
      });

      it("GET /RepeatCustomer/:id?populate=account 200 - populate discriminator field from base schema", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/RepeatCustomer/${repeatCustomer._id}`,
            qs: {
              populate: "account",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.ok(body.account);
            assert.equal(body.account._id, account._id.toHexString());
            assert.equal(body.account.accountNumber, "123XYZ");
            assert.equal(body.account.points, 244);
            assert.equal(body.name, "Mike");
            assert.equal(body.visits, 24);
            assert.equal(body.status, "Awesome");
            assert.equal(body.job, "Hunter");
            done();
          }
        );
      });

      it("GET /Invoice/:id?populate=customer 200 - populated discriminator", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Invoice/${repeatCustomerInvoice._id}`,
            qs: {
              populate: "customer",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.ok(body.customer);
            assert.equal(body.amount, 200);
            assert.equal(body.receipt, "B");
            assert.equal(body.customer.name, "Mike");
            assert.equal(body.customer.visits, 24);
            assert.equal(body.customer.status, "Awesome");
            assert.equal(body.customer.job, "Hunter");
            done();
          }
        );
      });
    });

    describe("protected - exclude private fields and include protected fields", () => {
      let app = createFn();
      let server;
      let product;
      let customer;
      let invoice;
      let account;
      let repeatCustomer;
      let repeatCustomerInvoice;

      before((done) => {
        setup((err) => {
          if (err) {
            return done(err);
          }

          serve(app, db.models.RepeatCustomer, {
            private: ["job"],
            protected: ["status"],
            access: () => {
              return "protected";
            },
            restify: app.isRestify,
          });

          serve(app, db.models.Customer, {
            private: [
              "age",
              "favorites.animal",
              "favorites.purchase.number",
              "purchases.number",
              "privateDoes.notExist",
            ],
            protected: ["comment", "favorites.color", "protectedDoes.notExist"],
            access: () => {
              return Promise.resolve("protected");
            },
            restify: app.isRestify,
          });

          serve(app, db.models.Invoice, {
            private: ["amount"],
            protected: ["receipt"],
            access: () => {
              return "protected";
            },
            restify: app.isRestify,
          });

          serve(app, db.models.Product, {
            private: ["department.code"],
            protected: ["price"],
            access: () => {
              return "protected";
            },
            restify: app.isRestify,
          });

          serve(app, db.models.Account, {
            private: ["accountNumber"],
            protected: ["points"],
            access: () => {
              return "protected";
            },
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

          db.models.Product.create({
            name: "Bobsleigh",
            price: 42,
            department: {
              code: 51,
            },
          })
            .then((createdProduct) => {
              product = createdProduct;

              return db.models.Customer.create({
                name: "Bob",
                age: 12,
                comment: "Boo",
                favorites: {
                  animal: "Boar",
                  color: "Black",
                  purchase: {
                    item: product._id,
                    number: 1,
                  },
                },
                purchases: [
                  {
                    item: product._id,
                    number: 2,
                  },
                ],
                returns: [product._id],
              });
            })
            .then((createdCustomer) => {
              customer = createdCustomer;

              return db.models.Invoice.create({
                customer: customer._id,
                amount: 100,
                receipt: "A",
              });
            })
            .then((createdInvoice) => {
              invoice = createdInvoice;

              return db.models.Account.create({
                accountNumber: "123XYZ",
                points: 244,
              });
            })
            .then((createdAccount) => {
              account = createdAccount;

              return db.models.RepeatCustomer.create({
                account: account._id,
                name: "Mike",
                visits: 24,
                status: "Awesome",
                job: "Hunter",
              });
            })
            .then((createdRepeatCustomer) => {
              repeatCustomer = createdRepeatCustomer;

              return db.models.Invoice.create({
                customer: repeatCustomer._id,
                amount: 200,
                receipt: "B",
              });
            })
            .then((createdRepeatCustomerInvoice) => {
              repeatCustomerInvoice = createdRepeatCustomerInvoice;
            })
            .then(done)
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
            assert.equal(body[0].name, "Bob");
            assert.equal(body[0].age, undefined);
            assert.equal(body[0].comment, "Boo");
            assert.deepEqual(body[0].favorites, {
              color: "Black",
              purchase: {
                item: product._id.toHexString(),
              },
            });
            done();
          }
        );
      });

      // GHSA-5hhw-6f66-2w72: with protected access, a dotted key in the body
      // wrote a private field
      describe("excluded fields in a request body", () => {
        ["PATCH", "PUT"].forEach((method) => {
          it(`${method} /Customer/:id 200 - writes protected, not private fields in dotted form`, (done) => {
            request(
              {
                method,
                url: `${testUrl}/api/v1/Customer/${customer._id}`,
                json: {
                  "favorites.animal": "Jaguar",
                  "favorites.color": "Jade",
                  "purchases.0.number": 9,
                },
              },
              (err, res) => {
                assert.ok(!err);
                assert.equal(res.statusCode, 200);

                db.models.Customer.findById(customer._id)
                  .lean()
                  .then((found) => {
                    assert.equal(found.favorites.animal, "Boar");
                    assert.equal(found.favorites.color, "Jade");
                    assert.equal(found.purchases[0].number, 2);
                    done();
                  })
                  .catch(done);
              }
            );
          });
        });
      });

      // GHSA-4qm6-pvqq-hc85: with protected access, a projection in the
      // populate options returned private fields
      describe("populate options", () => {
        it("GET /Invoice 400 - projection of a private field in populate options", (done) => {
          request.get(
            {
              url: `${testUrl}/api/v1/Invoice`,
              qs: {
                populate: JSON.stringify({
                  path: "customer",
                  options: { projection: { name: "$age" } },
                }),
              },
              json: true,
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 400);
              assert.deepEqual(body, {
                name: "Error",
                message: "invalid_json_query",
              });
              done();
            }
          );
        });

        it("GET /Invoice 200 - populate keeps protected and removes private fields", (done) => {
          request.get(
            {
              url: `${testUrl}/api/v1/Invoice`,
              qs: {
                populate: JSON.stringify({
                  path: "customer",
                  options: { sort: "name", limit: 1 },
                }),
              },
              json: true,
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);

              const { customer } = body.find(
                (item) => item.customer && item.customer.name === "Bob"
              );

              assert.equal(customer.comment, "Boo");
              assert.equal(customer.age, undefined);
              done();
            }
          );
        });
      });

      it("GET /Customer?distinct=age 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer`,
            qs: {
              distinct: "age",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.length, 0);
            done();
          }
        );
      });

      it("GET /Customer?distinct=comment 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer`,
            qs: {
              distinct: "comment",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.length, 1);
            assert.equal(body[0], "Boo");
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
            assert.equal(body.age, undefined);
            assert.equal(body.comment, "Boo");
            assert.deepEqual(body.favorites, {
              color: "Black",
              purchase: {
                item: product._id.toHexString(),
              },
            });
            done();
          }
        );
      });

      it("GET /Customer/:id?distinct=age 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer/${customer._id}`,
            qs: {
              distinct: "age",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.length, 0);
            done();
          }
        );
      });

      it("GET /Customer/:id?distinct=comment 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer/${customer._id}`,
            qs: {
              distinct: "comment",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.length, 1);
            assert.equal(body[0], "Boo");
            done();
          }
        );
      });

      it("GET /Customer?populate=favorites.purchase.item,purchases.item,returns 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer`,
            qs: {
              populate: "favorites.purchase.item,purchases.item,returns",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.length, 2);
            assert.equal(body[0].name, "Bob");
            assert.equal(body[0].age, undefined);
            assert.equal(body[0].comment, "Boo");
            assert.deepEqual(body[0].favorites, {
              color: "Black",
              purchase: {
                item: {
                  __v: 0,
                  _id: product._id.toHexString(),
                  name: "Bobsleigh",
                  price: 42,
                  department: {},
                },
              },
            });
            assert.equal(body[0].purchases.length, 1);
            assert.ok(body[0].purchases[0].item);
            assert.equal(
              body[0].purchases[0].item._id,
              product._id.toHexString()
            );
            assert.equal(body[0].purchases[0].item.name, "Bobsleigh");
            assert.equal(body[0].purchases[0].item.price, 42);
            assert.deepEqual(body[0].purchases[0].item.department, {});
            assert.equal(body[0].purchases[0].number, undefined);
            assert.equal(body[0].returns.length, 1);
            assert.equal(body[0].returns[0].name, "Bobsleigh");
            assert.equal(body[0].returns[0].price, 42);
            assert.deepEqual(body[0].returns[0].department, {});
            done();
          }
        );
      });

      it("GET /Customer/:id?populate=favorites.purchase.item,purchases.item,returns 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer/${customer._id}`,
            qs: {
              populate: "favorites.purchase.item,purchases.item,returns",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.name, "Bob");
            assert.equal(body.age, undefined);
            assert.equal(body.comment, "Boo");
            assert.deepEqual(body.favorites, {
              color: "Black",
              purchase: {
                item: {
                  __v: 0,
                  _id: product._id.toHexString(),
                  name: "Bobsleigh",
                  price: 42,
                  department: {},
                },
              },
            });
            assert.equal(body.purchases.length, 1);
            assert.ok(body.purchases[0].item);
            assert.equal(body.purchases[0].item._id, product._id.toHexString());
            assert.equal(body.purchases[0].item.name, "Bobsleigh");
            assert.equal(body.purchases[0].item.price, 42);
            assert.deepEqual(body.purchases[0].item.department, {});
            assert.equal(body.purchases[0].number, undefined);
            assert.equal(body.returns.length, 1);
            assert.equal(body.returns[0].name, "Bobsleigh");
            assert.equal(body.returns[0].price, 42);
            assert.deepEqual(body.returns[0].department, {});
            done();
          }
        );
      });

      it("GET /Invoice?populate=customer 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Invoice`,
            qs: {
              populate: "customer",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.length, 2);
            assert.ok(body[0].customer);
            assert.equal(body[0].amount, undefined);
            assert.equal(body[0].receipt, "A");
            assert.equal(body[0].customer.name, "Bob");
            assert.equal(body[0].customer.age, undefined);
            assert.equal(body[0].customer.comment, "Boo");
            assert.deepEqual(body[0].customer.favorites, {
              color: "Black",
              purchase: {
                item: product._id.toHexString(),
              },
            });
            done();
          }
        );
      });

      it("GET /Invoice/:id?populate=customer 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Invoice/${invoice._id}`,
            qs: {
              populate: "customer",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.ok(body.customer);
            assert.equal(body.amount, undefined);
            assert.equal(body.receipt, "A");
            assert.equal(body.customer.name, "Bob");
            assert.equal(body.customer.age, undefined);
            assert.equal(body.customer.comment, "Boo");
            assert.deepEqual(body.customer.favorites, {
              color: "Black",
              purchase: {
                item: product._id.toHexString(),
              },
            });
            done();
          }
        );
      });

      updateMethods.forEach((method) => {
        it(`${method} /Customer/:id - saves protected and public fields`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Customer/${customer._id}`,
              json: {
                name: "John",
                age: 24,
                comment: "Jumbo",
                favorites: {
                  animal: "Jaguar",
                  color: "Jade",
                  purchase: {
                    number: 2,
                  },
                },
              },
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);
              assert.equal(body.name, "John");
              assert.equal(body.age, undefined);
              assert.equal(body.comment, "Jumbo");
              assert.deepEqual(body.favorites, {
                color: "Jade",
                purchase: {
                  item: product._id.toHexString(),
                },
              });

              db.models.Customer.findById(customer._id)
                .then((customer) => {
                  assert.equal(customer.age, 12);
                  assert.deepEqual(customer.favorites.toObject(), {
                    animal: "Boar",
                    color: "Jade",
                    purchase: {
                      item: product._id,
                      number: 1,
                    },
                  });
                  done();
                })
                .catch(done);
            }
          );
        });

        it(`${method} /Customer/:id - saves protected and public fields (falsy values)`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Customer/${customer._id}`,
              json: {
                age: 0,
                comment: "",
                favorites: {
                  animal: "",
                  color: "",
                  purchase: {
                    number: 0,
                  },
                },
              },
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);
              assert.equal(body.name, "Bob");
              assert.equal(body.age, undefined);
              assert.equal(body.comment, "");
              assert.deepEqual(body.favorites, {
                color: "",
                purchase: {
                  item: product._id.toHexString(),
                },
              });

              db.models.Customer.findById(customer._id)
                .then((foundCustomer) => {
                  assert.equal(foundCustomer.age, 12);
                  assert.deepEqual(foundCustomer.favorites.toObject(), {
                    animal: "Boar",
                    color: "",
                    purchase: {
                      item: product._id,
                      number: 1,
                    },
                  });
                  done();
                })
                .catch(done);
            }
          );
        });
      });

      it("GET /RepeatCustomer 200 - discriminator", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/RepeatCustomer`,
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body[0].name, "Mike");
            assert.equal(body[0].visits, 24);
            assert.equal(body[0].status, "Awesome");
            assert.equal(body[0].job, undefined);
            done();
          }
        );
      });

      it("GET /RepeatCustomer/:id?populate=account 200 - populate discriminator field from base schema", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/RepeatCustomer/${repeatCustomer._id}`,
            qs: {
              populate: "account",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.ok(body.account);
            assert.equal(body.account._id, account._id.toHexString());
            assert.equal(body.account.accountNumber, undefined);
            assert.equal(body.account.points, 244);
            assert.equal(body.name, "Mike");
            assert.equal(body.visits, 24);
            assert.equal(body.status, "Awesome");
            assert.equal(body.job, undefined);
            done();
          }
        );
      });

      it("GET /Invoice/:id?populate=customer 200 - populated discriminator", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Invoice/${repeatCustomerInvoice._id}`,
            qs: {
              populate: "customer",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.ok(body.customer);
            assert.equal(body.amount, undefined);
            assert.equal(body.receipt, "B");
            assert.equal(body.customer.name, "Mike");
            assert.equal(body.customer.visits, 24);
            assert.equal(body.customer.status, "Awesome");
            assert.equal(body.customer.job, undefined);
            done();
          }
        );
      });
    });

    describe("public - exclude private and protected fields", () => {
      let app = createFn();
      let server;
      let product;
      let customer;
      let invoice;
      let account;
      let repeatCustomer;
      let repeatCustomerInvoice;

      before((done) => {
        setup((err) => {
          if (err) {
            return done(err);
          }

          serve(app, db.models.RepeatCustomer, {
            private: ["job"],
            protected: ["status"],
            restify: app.isRestify,
          });

          serve(app, db.models.Customer, {
            private: [
              "age",
              "favorites.animal",
              "favorites.purchase.number",
              "purchases.number",
              "privateDoes.notExist",
            ],
            protected: ["comment", "favorites.color", "protectedDoes.notExist"],
            restify: app.isRestify,
          });

          serve(app, db.models.Invoice, {
            private: ["amount"],
            protected: ["receipt"],
            restify: app.isRestify,
          });

          serve(app, db.models.Product, {
            private: ["department.code"],
            protected: ["price"],
            restify: app.isRestify,
          });

          serve(app, db.models.Account, {
            private: ["accountNumber"],
            protected: ["points"],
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

          db.models.Product.create({
            name: "Bobsleigh",
            price: 42,
            department: {
              code: 51,
            },
          })
            .then((createdProduct) => {
              product = createdProduct;

              return db.models.Customer.create({
                name: "Bob",
                age: 12,
                comment: "Boo",
                favorites: {
                  animal: "Boar",
                  color: "Black",
                  purchase: {
                    item: product._id,
                    number: 1,
                  },
                },
                purchases: [
                  {
                    item: product._id,
                    number: 2,
                  },
                ],
                returns: [product._id],
              });
            })
            .then((createdCustomer) => {
              customer = createdCustomer;

              return db.models.Invoice.create({
                customer: customer._id,
                amount: 100,
                receipt: "A",
              });
            })
            .then((createdInvoice) => {
              invoice = createdInvoice;

              return db.models.Account.create({
                accountNumber: "123XYZ",
                points: 244,
              });
            })
            .then((createdAccount) => {
              account = createdAccount;

              return db.models.RepeatCustomer.create({
                account: account._id,
                name: "Mike",
                visits: 24,
                status: "Awesome",
                job: "Hunter",
              });
            })
            .then((createdRepeatCustomer) => {
              repeatCustomer = createdRepeatCustomer;

              return db.models.Invoice.create({
                customer: repeatCustomer._id,
                amount: 200,
                receipt: "B",
              });
            })
            .then((createdRepeatCustomerInvoice) => {
              repeatCustomerInvoice = createdRepeatCustomerInvoice;
            })
            .then(done)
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
            assert.equal(body[0].name, "Bob");
            assert.equal(body[0].age, undefined);
            assert.equal(body[0].comment, undefined);
            assert.equal(body[0].purchases.length, 1);
            assert.deepEqual(body[0].favorites, {
              purchase: {
                item: product._id.toHexString(),
              },
            });
            done();
          }
        );
      });

      [
        { path: "customer", populate: { path: "returns" } },
        { path: "customer", populate: { path: "purchases.item" } },
        { path: "customer", populate: { path: "returns purchases.item" } },
      ].forEach((populate) => {
        it(`GET /Invoice?populate=${JSON.stringify(
          populate
        )} 200 - filters nested populate`, (done) => {
          request.get(
            {
              url: `${testUrl}/api/v1/Invoice`,
              qs: {
                populate: JSON.stringify(populate),
              },
              json: true,
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);

              const { customer } = body.find(
                (item) => item.customer.name === "Bob"
              );

              assert.equal(customer.age, undefined);
              assert.equal(customer.comment, undefined);
              assert.equal(customer.purchases[0].number, undefined);

              const products = [];

              if (populate.populate.path.includes("returns")) {
                products.push(customer.returns[0]);
              }

              if (populate.populate.path.includes("purchases.item")) {
                products.push(customer.purchases[0].item);
              }

              assert.ok(products.length > 0);

              products.forEach((item) => {
                assert.equal(item.name, "Bobsleigh");
                assert.equal(item.price, undefined);
                assert.deepEqual(item.department, {});
              });

              done();
            }
          );
        });
      });

      // GHSA-xp96-5gg4-rm9h, GHSA-47jr-3pqf-jj96: filtering or sorting by an
      // excluded field discloses it, one bit or one error message at a time
      describe("excluded fields in query options", () => {
        const rejected = [
          ["/Customer", { query: { age: 12 } }],
          ["/Customer", { query: { age: { $gte: 1 } } }],
          ["/Customer", { query: { comment: { $regex: "^B" } } }],
          ["/Customer", { query: { "favorites.animal": "Boar" } }],
          ["/Customer", { query: { favorites: { animal: "Boar" } } }],
          ["/Customer", { query: { "purchases.0.number": 2 } }],
          [
            "/Customer",
            { query: { purchases: { $elemMatch: { number: 2 } } } },
          ],
          ["/Customer", { query: { $or: [{ name: "x" }, { age: 12 }] } }],
          ["/Customer", { query: { $expr: { $gt: ["$age", 1] } } }],
          ["/Customer", { query: { $expr: { $toInt: "$comment" } } }],
          [
            "/Customer",
            {
              query: {
                $expr: { $toInt: { $objectToArray: "$$ROOT" } },
              },
            },
          ],
          ["/Customer", { query: { $expr: { $toInt: "$$CURRENT.comment" } } }],
          [
            "/Customer",
            { query: { $expr: { $toInt: { $getField: "comment" } } } },
          ],
          [
            "/Customer",
            {
              query: {
                $jsonSchema: { properties: { comment: { pattern: "^B" } } },
              },
            },
          ],
          ["/Customer", { sort: "age" }],
          ["/Customer", { sort: "name -age" }],
          ["/Customer", { sort: { comment: -1 } }],
          ["/Customer/count", { query: { age: { $gte: 1 } } }],
          ["/Invoice", { populate: { path: "customer", match: { age: 12 } } }],
          [
            "/Invoice",
            {
              populate: {
                path: "customer",
                match: { $expr: { $toInt: "$comment" } },
              },
            },
          ],
          [
            "/Invoice",
            { populate: { path: "customer", options: { sort: "-age" } } },
          ],
        ];

        const qs = (options) =>
          Object.fromEntries(
            Object.entries(options).map(([key, value]) => [
              key,
              typeof value === "string" ? value : JSON.stringify(value),
            ])
          );

        rejected.forEach(([path, options]) => {
          it(`GET ${path}?${JSON.stringify(options)} 400`, (done) => {
            request.get(
              {
                url: `${testUrl}/api/v1${path}`,
                qs: qs(options),
                json: true,
              },
              (err, res, body) => {
                assert.ok(!err);
                assert.equal(res.statusCode, 400);
                assert.deepEqual(body, {
                  name: "Error",
                  message: "excluded_field_in_query",
                });
                done();
              }
            );
          });
        });

        ["", "/shallow"].forEach((suffix) => {
          it(`GET /Customer/:id${suffix}?query={"age":12} 400`, (done) => {
            request.get(
              {
                url: `${testUrl}/api/v1/Customer/${customer._id}${suffix}`,
                qs: qs({ query: { age: 12 } }),
                json: true,
              },
              (err, res, body) => {
                assert.ok(!err);
                assert.equal(res.statusCode, 400);
                assert.equal(body.message, "excluded_field_in_query");
                done();
              }
            );
          });
        });

        it('DELETE /Customer?query={"age":12} 400 - deletes nothing', (done) => {
          request.del(
            {
              url: `${testUrl}/api/v1/Customer`,
              qs: qs({ query: { age: 12 } }),
              json: true,
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 400);
              assert.equal(body.message, "excluded_field_in_query");

              db.models.Customer.countDocuments({ name: "Bob" })
                .then((count) => {
                  assert.equal(count, 1);
                  done();
                })
                .catch(done);
            }
          );
        });

        it("GET /Customer 200 - may filter and sort by other fields", (done) => {
          request.get(
            {
              url: `${testUrl}/api/v1/Customer`,
              qs: qs({
                query: {
                  name: "Bob",
                  "purchases.item": String(product._id),
                  $expr: { $eq: ["$name", "Bob"] },
                },
                sort: "-name",
              }),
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

        it("GET /Customer 400 - database error does not quote document values", (done) => {
          request.get(
            {
              url: `${testUrl}/api/v1/Customer`,
              qs: qs({ query: { $expr: { $toInt: "$name" } } }),
              json: true,
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 400);
              assert.equal(body.name, "MongoServerError");
              assert.equal(body.message, "Database error");
              assert.equal(body.code, 241);
              assert.ok(!JSON.stringify(body).includes("Bob"));
              assert.ok(!("errmsg" in body));
              assert.ok(!("errorResponse" in body));
              done();
            }
          );
        });
      });

      // GHSA-4qm6-pvqq-hc85: mongoose applies `populate.options` to the
      // populate query, where a projection renames an excluded field and a
      // populate adds a level the filter does not know about
      describe("populate options", () => {
        const populateQs = (populate) => ({
          populate: JSON.stringify(populate),
        });

        const rejected = [
          { path: "customer", options: { projection: { name: "$age" } } },
          { path: "customer", options: { projection: { name: "$$ROOT" } } },
          { path: "customer", options: { projection: { name: 1 } } },
          { path: "customer", options: { select: { name: "$comment" } } },
          { path: "customer", options: { select: "name" } },
          { path: "customer", options: { populate: "returns" } },
          { path: "customer", options: { populate: { path: "returns" } } },
          { path: "customer", options: { lean: true } },
          {
            path: "customer",
            populate: {
              path: "returns",
              options: { projection: { name: "$price" } },
            },
          },
          {
            path: "customer",
            populate: { path: "returns", options: { populate: "x" } },
          },
          [
            { path: "products" },
            { path: "customer", options: { projection: { name: "$age" } } },
          ],
        ];

        rejected.forEach((populate) => {
          it(`GET /Invoice?populate=${JSON.stringify(
            populate
          )} 400`, (done) => {
            request.get(
              {
                url: `${testUrl}/api/v1/Invoice`,
                qs: populateQs(populate),
                json: true,
              },
              (err, res, body) => {
                assert.ok(!err);
                assert.equal(res.statusCode, 400);
                assert.deepEqual(body, {
                  name: "Error",
                  message: "invalid_json_query",
                });
                done();
              }
            );
          });
        });

        it("GET /Invoice/:id 400 - projection in populate options", (done) => {
          request.get(
            {
              url: `${testUrl}/api/v1/Invoice/${invoice._id}`,
              qs: populateQs({
                path: "customer",
                options: { projection: { name: "$age" } },
              }),
              json: true,
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 400);
              assert.equal(body.message, "invalid_json_query");
              done();
            }
          );
        });

        it("POST /Invoice 400 - projection in populate options, creates nothing", (done) => {
          request.post(
            {
              url: `${testUrl}/api/v1/Invoice`,
              qs: populateQs({
                path: "customer",
                options: { projection: { name: "$age" } },
              }),
              json: {
                customer: customer._id,
              },
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 400);
              assert.equal(body.message, "invalid_json_query");

              db.models.Invoice.countDocuments()
                .then((count) => {
                  // the two invoices of the fixture
                  assert.equal(count, 2);
                  done();
                })
                .catch(done);
            }
          );
        });

        it("PATCH /Invoice/:id 400 - projection in populate options", (done) => {
          request.patch(
            {
              url: `${testUrl}/api/v1/Invoice/${invoice._id}`,
              qs: populateQs({
                path: "customer",
                options: { projection: { name: "$age" } },
              }),
              json: {
                products: [product._id],
              },
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 400);
              assert.equal(body.message, "invalid_json_query");
              done();
            }
          );
        });

        describe("self-reference", () => {
          beforeEach(() =>
            db.models.Customer.create({
              name: "Jane",
              age: 34,
              comment: "Jay",
              referredBy: customer._id,
            })
          );

          it("GET /Customer 400 - projection in populate options", (done) => {
            request.get(
              {
                url: `${testUrl}/api/v1/Customer`,
                qs: populateQs({
                  path: "referredBy",
                  options: {
                    projection: { name: "$age", address: "$comment" },
                  },
                }),
                json: true,
              },
              (err, res, body) => {
                assert.ok(!err);
                assert.equal(res.statusCode, 400);
                assert.deepEqual(body, {
                  name: "Error",
                  message: "invalid_json_query",
                });
                done();
              }
            );
          });

          it("GET /Customer 200 - filters the populated document", (done) => {
            request.get(
              {
                url: `${testUrl}/api/v1/Customer`,
                qs: populateQs({ path: "referredBy" }),
                json: true,
              },
              (err, res, body) => {
                assert.ok(!err);
                assert.equal(res.statusCode, 200);

                const { referredBy } = body.find(
                  (item) => item.name === "Jane"
                );

                assert.equal(referredBy.name, "Bob");
                assert.equal(referredBy.age, undefined);
                assert.equal(referredBy.comment, undefined);
                done();
              }
            );
          });
        });

        it("GET /Invoice 400 - nested populate sorted by an excluded field", (done) => {
          request.get(
            {
              url: `${testUrl}/api/v1/Invoice`,
              qs: populateQs({
                path: "customer",
                populate: { path: "returns", options: { sort: "-price" } },
              }),
              json: true,
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 400);
              assert.equal(body.message, "excluded_field_in_query");
              done();
            }
          );
        });

        it("GET /Invoice 200 - may sort and page the populated documents", (done) => {
          request.get(
            {
              url: `${testUrl}/api/v1/Invoice`,
              qs: populateQs({
                path: "customer",
                options: { sort: { name: -1 }, limit: 1, skip: 0 },
                populate: {
                  path: "returns",
                  options: { sort: "name", limit: 1 },
                },
              }),
              json: true,
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);

              const { customer } = body.find(
                (item) => item.customer && item.customer.name === "Bob"
              );

              assert.equal(customer.age, undefined);
              assert.equal(customer.comment, undefined);
              assert.equal(customer.returns.length, 1);
              assert.equal(customer.returns[0].name, "Bobsleigh");
              assert.equal(customer.returns[0].price, undefined);
              done();
            }
          );
        });
      });

      // GHSA-5hhw-6f66-2w72: excluded fields were only removed from a body
      // that spelled them as nested objects
      describe("excluded fields in a request body", () => {
        const bodies = [
          { "favorites.animal": "Jaguar" },
          { "favorites.color": "Jade" },
          { "favorites.purchase.number": 9 },
          { "favorites.purchase": { number: 9 } },
          { favorites: { "purchase.number": 9 } },
          { "purchases.0.number": 9 },
          { "purchases.$[].number": 9 },
          { "age.value": 99 },
        ];

        ["PATCH", "PUT"].forEach((method) => {
          bodies.forEach((body) => {
            it(`${method} /Customer/:id ${JSON.stringify(
              body
            )} 200 - does not write the excluded field`, (done) => {
              request(
                {
                  method,
                  url: `${testUrl}/api/v1/Customer/${customer._id}`,
                  json: { ...body, address: "1 Main Street" },
                },
                (err, res) => {
                  assert.ok(!err);
                  assert.equal(res.statusCode, 200);

                  db.models.Customer.findById(customer._id)
                    .lean()
                    .then((found) => {
                      assert.equal(found.address, "1 Main Street");
                      assert.equal(found.age, 12);
                      assert.equal(found.comment, "Boo");
                      assert.deepEqual(found.favorites, {
                        animal: "Boar",
                        color: "Black",
                        purchase: {
                          item: product._id,
                          number: 1,
                        },
                      });
                      assert.equal(found.purchases.length, 1);
                      assert.equal(found.purchases[0].number, 2);
                      done();
                    })
                    .catch(done);
                }
              );
            });
          });

          it(`${method} /Customer/:id 200 - writes other fields in dotted form`, (done) => {
            request(
              {
                method,
                url: `${testUrl}/api/v1/Customer/${customer._id}`,
                json: {
                  "favorites.purchase.item": account._id,
                  "purchases.0.item": account._id,
                },
              },
              (err, res) => {
                assert.ok(!err);
                assert.equal(res.statusCode, 200);

                db.models.Customer.findById(customer._id)
                  .lean()
                  .then((found) => {
                    assert.deepEqual(found.favorites, {
                      animal: "Boar",
                      color: "Black",
                      purchase: {
                        item: account._id,
                        number: 1,
                      },
                    });
                    assert.deepEqual(found.purchases[0].item, account._id);
                    assert.equal(found.purchases[0].number, 2);
                    done();
                  })
                  .catch(done);
              }
            );
          });
        });

        it("POST /Customer 201 - does not write excluded fields in dotted form", (done) => {
          request.post(
            {
              url: `${testUrl}/api/v1/Customer`,
              json: {
                name: "Jane",
                "favorites.animal": "Jaguar",
                "favorites.color": "Jade",
                "favorites.purchase.number": 9,
                "favorites.purchase.item": product._id,
              },
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 201);

              db.models.Customer.findById(body._id)
                .lean()
                .then((found) => {
                  assert.equal(found.name, "Jane");
                  assert.deepEqual(found.favorites, {
                    purchase: {
                      item: product._id,
                    },
                  });
                  done();
                })
                .catch(done);
            }
          );
        });
      });

      it("GET /Customer?distinct=age 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer`,
            qs: {
              distinct: "age",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.length, 0);
            done();
          }
        );
      });

      [
        "favorites",
        "favorites.purchase",
        "purchases",
        "purchases.0.number",
      ].forEach((distinct) => {
        it(`GET /Customer?distinct=${distinct} 200 - does not disclose nested excluded fields`, (done) => {
          request.get(
            {
              url: `${testUrl}/api/v1/Customer`,
              qs: {
                distinct,
              },
              json: true,
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);
              assert.deepEqual(body, []);
              done();
            }
          );
        });

        it(`GET /Customer/:id?distinct=${distinct} 200 - does not disclose nested excluded fields`, (done) => {
          request.get(
            {
              url: `${testUrl}/api/v1/Customer/${customer._id}`,
              qs: {
                distinct,
              },
              json: true,
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);
              assert.deepEqual(body, []);
              done();
            }
          );
        });
      });

      ["age", "comment", "favorites", "name"].forEach((distinct) => {
        it(`GET /Customer/count?distinct=${distinct} 200 - ignores distinct`, (done) => {
          request.get(
            {
              url: `${testUrl}/api/v1/Customer/count`,
              qs: {
                distinct,
              },
              json: true,
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);
              // Customer and RepeatCustomer share a collection
              assert.deepEqual(body, { count: 2 });
              done();
            }
          );
        });

        it(`GET /Customer/:id/shallow?distinct=${distinct} 200 - ignores distinct`, (done) => {
          request.get(
            {
              url: `${testUrl}/api/v1/Customer/${customer._id}/shallow`,
              qs: {
                distinct,
              },
              json: true,
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);
              assert.equal(Array.isArray(body), false);
              assert.equal(body.name, "Bob");
              assert.equal(body.age, undefined);
              assert.equal(body.comment, undefined);
              assert.equal(body.favorites, true);
              done();
            }
          );
        });
      });

      it("GET /Customer?distinct=favorites.purchase.item 200 - sibling of an excluded field", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer`,
            qs: {
              distinct: "favorites.purchase.item",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.deepEqual(body, [product._id.toHexString()]);
            done();
          }
        );
      });

      it("GET /Customer?distinct=comment 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer`,
            qs: {
              distinct: "comment",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.length, 0);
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
            assert.equal(body.age, undefined);
            assert.equal(body.comment, undefined);
            assert.equal(body.purchases.length, 1);
            assert.deepEqual(body.favorites, {
              purchase: {
                item: product._id.toHexString(),
              },
            });
            done();
          }
        );
      });

      it("GET /Customer/:id?distinct=age 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer/${customer._id}`,
            qs: {
              distinct: "age",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.length, 0);
            done();
          }
        );
      });

      it("GET /Customer/:id?distinct=comment 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer/${customer._id}`,
            qs: {
              distinct: "comment",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.length, 0);
            done();
          }
        );
      });

      it("GET /Customer?populate=favorites.purchase.item,purchases.item,returns 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer`,
            qs: {
              populate: "favorites.purchase.item,purchases.item,returns",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.length, 2);
            assert.equal(body[0].name, "Bob");
            assert.equal(body[0].age, undefined);
            assert.equal(body[0].comment, undefined);
            assert.deepEqual(body[0].favorites, {
              purchase: {
                item: {
                  __v: 0,
                  _id: product._id.toHexString(),
                  name: "Bobsleigh",
                  department: {},
                },
              },
            });
            assert.equal(body[0].purchases.length, 1);
            assert.ok(body[0].purchases[0].item);
            assert.equal(
              body[0].purchases[0].item._id,
              product._id.toHexString()
            );
            assert.equal(body[0].purchases[0].item.name, "Bobsleigh");
            assert.equal(body[0].purchases[0].item.price, undefined);
            assert.deepEqual(body[0].purchases[0].item.department, {});
            assert.equal(body[0].purchases[0].number, undefined);
            assert.equal(body[0].returns.length, 1);
            assert.equal(body[0].returns[0].name, "Bobsleigh");
            assert.equal(body[0].returns[0].price, undefined);
            assert.deepEqual(body[0].returns[0].department, {});
            done();
          }
        );
      });

      it("GET /Customer/:id?populate=favorites.purchase.item,purchases.item,returns 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer/${customer._id}`,
            qs: {
              populate: "favorites.purchase.item,purchases.item,returns",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.name, "Bob");
            assert.equal(body.age, undefined);
            assert.equal(body.comment, undefined);
            assert.deepEqual(body.favorites, {
              purchase: {
                item: {
                  __v: 0,
                  _id: product._id.toHexString(),
                  name: "Bobsleigh",
                  department: {},
                },
              },
            });
            assert.equal(body.purchases.length, 1);
            assert.ok(body.purchases[0].item);
            assert.equal(body.purchases[0].item._id, product._id.toHexString());
            assert.equal(body.purchases[0].item.name, "Bobsleigh");
            assert.equal(body.purchases[0].item.price, undefined);
            assert.deepEqual(body.purchases[0].item.department, {});
            assert.equal(body.purchases[0].number, undefined);
            assert.equal(body.returns.length, 1);
            assert.equal(body.returns[0].name, "Bobsleigh");
            assert.equal(body.returns[0].price, undefined);
            assert.deepEqual(body.returns[0].department, {});
            done();
          }
        );
      });

      it("GET /Invoice?populate=customer 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Invoice`,
            qs: {
              populate: "customer",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.length, 2);
            assert.ok(body[0].customer);
            assert.equal(body[0].amount, undefined);
            assert.equal(body[0].receipt, undefined);
            assert.equal(body[0].customer.name, "Bob");
            assert.equal(body[0].customer.age, undefined);
            assert.equal(body[0].customer.comment, undefined);
            assert.deepEqual(body[0].customer.favorites, {
              purchase: {
                item: product._id.toHexString(),
              },
            });
            done();
          }
        );
      });

      it("GET /Invoice/:id?populate=customer 200", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Invoice/${invoice._id}`,
            qs: {
              populate: "customer",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.ok(body.customer);
            assert.equal(body.amount, undefined);
            assert.equal(body.receipt, undefined);
            assert.equal(body.customer.name, "Bob");
            assert.equal(body.customer.age, undefined);
            assert.equal(body.customer.comment, undefined);
            assert.deepEqual(body.customer.favorites, {
              purchase: {
                item: product._id.toHexString(),
              },
            });
            done();
          }
        );
      });

      updateMethods.forEach((method) => {
        it(`${method} /Customer/:id - saves public fields`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Customer/${customer._id}`,
              json: {
                name: "John",
                age: 24,
                comment: "Jumbo",
                favorites: {
                  animal: "Jaguar",
                  color: "Jade",
                  purchase: {
                    number: 2,
                  },
                },
              },
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);
              assert.equal(body.name, "John");
              assert.equal(body.age, undefined);
              assert.equal(body.comment, undefined);
              assert.deepEqual(body.favorites, {
                purchase: {
                  item: product._id.toHexString(),
                },
              });

              db.models.Customer.findById(customer._id)
                .then((foundCustomer) => {
                  assert.equal(foundCustomer.age, 12);
                  assert.equal(foundCustomer.comment, "Boo");
                  assert.deepEqual(foundCustomer.favorites.toObject(), {
                    animal: "Boar",
                    color: "Black",
                    purchase: {
                      item: product._id,
                      number: 1,
                    },
                  });
                  done();
                })
                .catch(done);
            }
          );
        });

        it(`${method} /Customer/:id - saves public fields (falsy values)`, (done) => {
          request(
            {
              method,
              url: `${testUrl}/api/v1/Customer/${customer._id}`,
              json: {
                age: 0,
                comment: "",
                favorites: {
                  animal: "",
                  color: "",
                  purchase: {
                    number: 0,
                  },
                },
              },
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);
              assert.equal(body.name, "Bob");
              assert.equal(body.age, undefined);
              assert.equal(body.comment, undefined);
              assert.deepEqual(body.favorites, {
                purchase: {
                  item: product._id.toHexString(),
                },
              });

              db.models.Customer.findById(customer._id)
                .then((foundCustomer) => {
                  assert.equal(foundCustomer.age, 12);
                  assert.equal(foundCustomer.comment, "Boo");
                  assert.deepEqual(foundCustomer.favorites.toObject(), {
                    animal: "Boar",
                    color: "Black",
                    purchase: {
                      item: product._id,
                      number: 1,
                    },
                  });
                  done();
                })
                .catch(done);
            }
          );
        });
      });

      it("GET /RepeatCustomer 200 - discriminator", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/RepeatCustomer`,
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body[0].name, "Mike");
            assert.equal(body[0].visits, 24);
            assert.equal(body[0].status, undefined);
            assert.equal(body[0].job, undefined);
            done();
          }
        );
      });

      it("GET /RepeatCustomer/:id?populate=account 200 - populate discriminator field from base schema", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/RepeatCustomer/${repeatCustomer._id}`,
            qs: {
              populate: "account",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.ok(body.account);
            assert.equal(body.account._id, account._id.toHexString());
            assert.equal(body.account.accountNumber, undefined);
            assert.equal(body.account.points, undefined);
            assert.equal(body.name, "Mike");
            assert.equal(body.visits, 24);
            assert.equal(body.status, undefined);
            assert.equal(body.job, undefined);
            done();
          }
        );
      });

      it("GET /Invoice/:id?populate=customer 200 - populated discriminator", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Invoice/${repeatCustomerInvoice._id}`,
            qs: {
              populate: "customer",
            },
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.ok(body.customer);
            assert.equal(body.amount, undefined);
            assert.equal(body.receipt, undefined);
            assert.equal(body.customer.name, "Mike");
            assert.equal(body.customer.visits, 24);
            assert.equal(body.customer.status, undefined);
            assert.equal(body.customer.job, undefined);
            done();
          }
        );
      });
    });

    describe("access declared in the schema of a subdocument", () => {
      let app = createFn();
      let server;
      let order;

      const seed = {
        number: "1",
        total: 10,
        items: [{ name: "Anvil", cost: 4, note: "heavy" }],
        shipping: {
          city: "Berlin",
          phone: "555",
          parcels: [{ label: "A", code: "s3cret" }],
        },
        codes: ["x"],
      };

      const levels = { none: "public", user: "protected", admin: "private" };

      before((done) => {
        setup((err) => {
          if (err) {
            return done(err);
          }

          serve(app, db.models.Order, {
            access: (req) => levels[req.headers["x-role"] || "none"],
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

          db.models.Order.create(seed)
            .then((created) => {
              order = created;
              done();
            })
            .catch(done);
        });
      });

      after((done) => {
        dismantle(app, server, done);
      });

      const get = (role, callback) =>
        request.get(
          {
            url: `${testUrl}/api/v1/Order/${order._id}`,
            headers: { "x-role": role },
            json: true,
          },
          callback
        );

      it("GET /Order/:id 200 - public access", (done) => {
        get("none", (err, res, body) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          assert.equal(body.number, "1");
          assert.equal(body.total, undefined);
          assert.equal(body.codes, undefined);
          assert.equal(body.items[0].name, "Anvil");
          assert.equal(body.items[0].cost, undefined);
          assert.equal(body.items[0].note, undefined);
          assert.equal(body.shipping.city, "Berlin");
          assert.equal(body.shipping.phone, undefined);
          done();
        });
      });

      it("GET /Order/:id 200 - protected access", (done) => {
        get("user", (err, res, body) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          assert.equal(body.total, 10);
          assert.equal(body.codes, undefined);
          assert.equal(body.items[0].cost, undefined);
          assert.equal(body.items[0].note, "heavy");
          assert.equal(body.shipping.phone, undefined);
          done();
        });
      });

      it("GET /Order/:id 200 - private access", (done) => {
        get("admin", (err, res, body) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          assert.equal(body.total, 10);
          assert.deepEqual(body.codes, ["x"]);
          assert.equal(body.items[0].cost, 4);
          assert.equal(body.items[0].note, "heavy");
          assert.equal(body.shipping.phone, "555");
          done();
        });
      });

      // an array below the first key of an excluded path was not looked into
      it("GET /Order/:id 200 - excludes a field in an array of a subdocument", (done) => {
        get("none", (err, res, body) => {
          assert.ok(!err);
          assert.equal(res.statusCode, 200);
          assert.deepEqual(
            body.shipping.parcels.map(({ label, code }) => ({ label, code })),
            [{ label: "A", code: undefined }]
          );

          get("admin", (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.shipping.parcels[0].code, "s3cret");
            done();
          });
        });
      });

      it("GET /Order 200 - excludes a field in an array of a subdocument", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Order`,
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);
            assert.equal(body.length, 1);
            assert.equal(body[0].shipping.parcels[0].label, "A");
            assert.equal(body[0].shipping.parcels[0].code, undefined);
            done();
          }
        );
      });

      [
        { query: { "items.cost": 4 } },
        { query: { "shipping.phone": "555" } },
        { query: { items: { $elemMatch: { note: "heavy" } } } },
        { sort: "items.cost" },
      ].forEach((options) => {
        it(`GET /Order?${JSON.stringify(options)} 400`, (done) => {
          request.get(
            {
              url: `${testUrl}/api/v1/Order`,
              qs: Object.fromEntries(
                Object.entries(options).map(([key, value]) => [
                  key,
                  typeof value === "string" ? value : JSON.stringify(value),
                ])
              ),
              json: true,
            },
            (err, res, body) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 400);
              assert.equal(body.message, "excluded_field_in_query");
              done();
            }
          );
        });
      });

      [
        { "items.0.cost": 99 },
        { "items.$[].cost": 99 },
        { "items.0.note": "light" },
        { "shipping.phone": "999" },
        { shipping: { phone: "999" } },
        { "codes.0": "y" },
        { total: 99 },
      ].forEach((body) => {
        it(`PATCH /Order/:id ${JSON.stringify(
          body
        )} 200 - does not write the excluded field`, (done) => {
          request.patch(
            {
              url: `${testUrl}/api/v1/Order/${order._id}`,
              json: { ...body, number: "2" },
            },
            (err, res) => {
              assert.ok(!err);
              assert.equal(res.statusCode, 200);

              db.models.Order.findById(order._id)
                .lean()
                .then((found) => {
                  assert.equal(found.number, "2");
                  assert.equal(found.total, 10);
                  assert.deepEqual(found.codes, ["x"]);
                  assert.equal(found.items[0].cost, 4);
                  assert.equal(found.items[0].note, "heavy");
                  assert.equal(found.shipping.city, "Berlin");
                  assert.equal(found.shipping.phone, "555");
                  done();
                })
                .catch(done);
            }
          );
        });
      });

      it("PATCH /Order/:id 200 - protected access writes protected fields", (done) => {
        request.patch(
          {
            url: `${testUrl}/api/v1/Order/${order._id}`,
            headers: { "x-role": "user" },
            json: { "items.0.note": "light", "items.0.cost": 99 },
          },
          (err, res) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 200);

            db.models.Order.findById(order._id)
              .lean()
              .then((found) => {
                assert.equal(found.items[0].note, "light");
                assert.equal(found.items[0].cost, 4);
                done();
              })
              .catch(done);
          }
        );
      });
    });

    describe("yields an error", () => {
      let app = createFn();
      let server;

      before((done) => {
        setup((err) => {
          if (err) {
            return done(err);
          }

          serve(app, db.models.Customer, {
            access: () => {
              let err = new Error("Something went wrong");
              return Promise.reject(err);
            },
            restify: app.isRestify,
          });

          server = app.listen(testPort, done);
        });
      });

      after((done) => {
        dismantle(app, server, done);
      });

      it("GET /Customer 500", (done) => {
        request.get(
          {
            url: `${testUrl}/api/v1/Customer`,
            json: true,
          },
          (err, res, body) => {
            assert.ok(!err);
            assert.equal(res.statusCode, 400);
            assert.deepEqual(body, {
              name: "Error",
              message: "Something went wrong",
            });
            done();
          }
        );
      });
    });
  });
}
