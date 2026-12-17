import assert from "assert";
import { Filter } from "../../dist/resource_filter.js";

import setupDb from "../integration/setup.mjs";

describe("resourceFilter", () => {
  describe("filterObject", () => {
    const db = setupDb();

    db.initialize({
      connect: false,
    });

    const filter = new Filter();

    filter.add(db.models.Invoice, {
      filteredKeys: {
        private: [],
        protected: [],
      },
    });

    filter.add(db.models.Customer, {
      filteredKeys: {
        private: ["name"],
        protected: [],
      },
    });

    filter.add(db.models.Product, {
      filteredKeys: {
        private: ["name"],
        protected: [],
      },
    });

    it("removes keys in populated document", () => {
      let invoice = {
        customer: {
          name: "John",
        },
        amount: "42",
      };

      filter.filterObject(invoice, {
        access: "public",
        modelName: db.models.Invoice.modelName,
        populate: [
          {
            path: "customer",
          },
        ],
      });

      assert.deepEqual(invoice, {
        customer: {},
        amount: "42",
      });
    });

    it("removes keys in array with populated document", () => {
      let invoices = [
        {
          customer: {
            name: "John",
          },
          amount: "42",
        },
        {
          customer: {
            name: "Bob",
          },
          amount: "3.14",
        },
      ];

      filter.filterObject(invoices, {
        access: "public",
        modelName: db.models.Invoice.modelName,
        populate: [
          {
            path: "customer",
          },
        ],
      });

      assert.deepEqual(invoices, [
        {
          customer: {},
          amount: "42",
        },
        {
          customer: {},
          amount: "3.14",
        },
      ]);
    });

    it("ignores undefined path", () => {
      let invoice = {
        amount: "42",
      };

      filter.filterObject(invoice, {
        access: "public",
        modelName: db.models.Invoice.modelName,
        populate: [
          {
            path: "customer",
          },
        ],
      });

      assert.deepEqual(invoice, {
        amount: "42",
      });
    });

    it("skip when populate path is undefined", () => {
      let invoice = {
        customer: {
          name: "John",
        },
        amount: "42",
      };

      filter.filterObject(invoice, {
        populate: [{}],
      });

      assert.deepEqual(invoice, {
        customer: {
          name: "John",
        },
        amount: "42",
      });
    });

    it("removes keys in populated document array", () => {
      let invoice = {
        products: [
          {
            name: "Squirt Gun",
          },
          {
            name: "Water Balloons",
          },
        ],
        amount: "42",
      };

      filter.filterObject(invoice, {
        access: "public",
        modelName: db.models.Invoice.modelName,
        populate: [
          {
            path: "products",
          },
        ],
      });

      assert.deepEqual(invoice, {
        products: [{}, {}],
        amount: "42",
      });
    });

    it("removes keys in populated document in array", () => {
      let customer = {
        name: "John",
        purchases: [
          {
            item: {
              name: "Squirt Gun",
            },
          },
        ],
      };

      filter.filterObject(customer, {
        access: "public",
        modelName: db.models.Customer.modelName,
        populate: [
          {
            path: "purchases.item",
          },
        ],
      });

      assert.deepEqual(customer, {
        purchases: [
          {
            item: {},
          },
        ],
      });
    });
  });

  // nested populate was returned unfiltered below its first level
  describe("filterObject with nested populate", () => {
    const db = setupDb();

    db.initialize({
      connect: false,
    });

    const filter = new Filter();

    filter.add(db.models.Invoice, {
      filteredKeys: { private: [], protected: [] },
    });

    filter.add(db.models.Customer, {
      filteredKeys: { private: ["age"], protected: [] },
    });

    filter.add(db.models.Product, {
      filteredKeys: { private: ["department.code"], protected: ["price"] },
    });

    const invoice = () => ({
      amount: "42",
      customer: {
        name: "John",
        age: 12,
        returns: [
          {
            name: "Squirt Gun",
            price: 4,
            department: { name: "Toys", code: 5 },
          },
        ],
        purchases: [
          { item: { name: "Sled", price: 42 }, number: 1 },
          { item: { name: "Skis", price: 99 }, number: 2 },
        ],
      },
    });

    const filtered = (populate, access = "public") =>
      filter.filterObject(invoice(), {
        access,
        modelName: "Invoice",
        populate: [populate],
      });

    it("removes keys in a nested populated document", () => {
      assert.deepEqual(
        filtered({ path: "customer", populate: { path: "returns" } }).customer
          .returns,
        [{ name: "Squirt Gun", department: { name: "Toys" } }]
      );
    });

    it("takes nested populate as string, object or array", () => {
      [
        "returns purchases.item",
        { path: "returns purchases.item" },
        ["returns", { path: "purchases.item" }],
      ].forEach((populate) => {
        const { customer } = filtered({ path: "customer", populate });

        assert.deepEqual(
          customer,
          {
            name: "John",
            returns: [{ name: "Squirt Gun", department: { name: "Toys" } }],
            purchases: [
              { item: { name: "Sled" }, number: 1 },
              { item: { name: "Skis" }, number: 2 },
            ],
          },
          JSON.stringify(populate)
        );
      });
    });

    it("honours access", () => {
      assert.deepEqual(
        filtered({ path: "customer", populate: "returns" }, "protected")
          .customer.returns,
        [{ name: "Squirt Gun", price: 4, department: { name: "Toys" } }]
      );
      assert.deepEqual(
        filtered({ path: "customer", populate: "returns" }, "private"),
        invoice()
      );
    });

    it("honours an explicit model", () => {
      const result = filter.filterObject(
        { amount: "42", thing: { thing: { name: "Sled", price: 42 } } },
        {
          access: "public",
          modelName: "Invoice",
          populate: [
            {
              path: "thing",
              populate: { path: "thing", model: "Product" },
            },
          ],
        }
      );

      assert.deepEqual(result, {
        amount: "42",
        thing: { thing: { name: "Sled" } },
      });
    });

    it("ignores values that are not populated", () => {
      const result = filter.filterObject(
        { amount: "42", customer: { name: "John", returns: ["abc", null] } },
        {
          access: "public",
          modelName: "Invoice",
          populate: [{ path: "customer", populate: "returns nope.nope" }],
        }
      );

      assert.deepEqual(result, {
        amount: "42",
        customer: { name: "John", returns: ["abc", null] },
      });
    });
  });

  // a populated document whose model is not known was returned unfiltered,
  // see GHSA-x728-x9xq-c96g
  describe("filterObject with a populated path of unknown model", () => {
    const db = setupDb();

    db.initialize({
      connect: false,
    });

    const filter = new Filter();

    filter.add(db.models.Invoice, {
      filteredKeys: { private: [], protected: [] },
    });

    filter.add(db.models.Customer, {
      filteredKeys: { private: ["age"], protected: ["comment"] },
    });

    filter.add(db.models.Product, {
      filteredKeys: { private: ["department.code"], protected: ["price"] },
    });

    const invoice = () => ({
      amount: "42",
      thing: {
        name: "John",
        age: 12,
        comment: "Has a boat",
        price: 4,
        department: { name: "Toys", code: 5 },
        returns: [{ name: "Sled", price: 42, age: 3 }],
      },
    });

    const filtered = (populate, access = "public") =>
      filter.filterObject(invoice(), {
        access,
        modelName: "Invoice",
        populate: [populate],
      });

    it("removes the keys excluded in any model", () => {
      assert.deepEqual(filtered({ path: "thing" }), {
        amount: "42",
        thing: {
          name: "John",
          department: { name: "Toys" },
          returns: [{ name: "Sled", price: 42, age: 3 }],
        },
      });
    });

    it("removes the keys excluded in any model below the path", () => {
      assert.deepEqual(
        filtered({ path: "thing", populate: { path: "returns" } }).thing
          .returns,
        [{ name: "Sled" }]
      );
    });

    it("honours access", () => {
      assert.deepEqual(filtered({ path: "thing" }, "protected").thing, {
        name: "John",
        comment: "Has a boat",
        price: 4,
        department: { name: "Toys" },
        returns: [{ name: "Sled", price: 42, age: 3 }],
      });
      assert.deepEqual(filtered({ path: "thing" }, "private"), invoice());
    });

    it("keeps the keys of other models when the model is known", () => {
      const result = filter.filterObject(
        { amount: "42", customer: { name: "John", age: 12, price: 4 } },
        {
          access: "public",
          modelName: "Invoice",
          populate: [{ path: "customer" }],
        }
      );

      assert.deepEqual(result, {
        amount: "42",
        customer: { name: "John", price: 4 },
      });
    });
  });

  describe("isPathExcluded", () => {
    const filter = new Filter();
    const modelName = "Customer";

    filter.add(
      { modelName },
      {
        filteredKeys: {
          private: ["ssn", "contact.phone", "purchases.number"],
          protected: ["secrets", "contact.email"],
        },
      }
    );

    const isExcluded = (path, access = "public") =>
      filter.isPathExcluded(path, { access, modelName });

    it("excludes an excluded path", () => {
      assert.equal(isExcluded("ssn"), true);
      assert.equal(isExcluded("contact.phone"), true);
    });

    it("excludes a parent of an excluded path", () => {
      assert.equal(isExcluded("contact"), true);
      assert.equal(isExcluded("purchases"), true);
    });

    it("excludes a child of an excluded path", () => {
      assert.equal(isExcluded("secrets.token"), true);
      assert.equal(isExcluded("contact.phone.mobile"), true);
    });

    it("ignores array positions", () => {
      assert.equal(isExcluded("purchases.0.number"), true);
      assert.equal(isExcluded("purchases.0"), true);
    });

    it("ignores the positional operators of an update", () => {
      assert.equal(isExcluded("purchases.$.number"), true);
      assert.equal(isExcluded("purchases.$[].number"), true);
      assert.equal(isExcluded("purchases.$[item].number"), true);
      assert.equal(isExcluded("purchases.$[].item"), false);
    });

    it("does not exclude siblings or paths sharing a prefix", () => {
      assert.equal(isExcluded("contact.name"), false);
      assert.equal(isExcluded("contacts"), false);
      assert.equal(isExcluded("ssnHint"), false);
      assert.equal(isExcluded("purchases.item"), false);
    });

    it("honours access", () => {
      assert.equal(isExcluded("secrets", "protected"), false);
      assert.equal(isExcluded("contact", "protected"), true);
      assert.equal(isExcluded("contact", "private"), false);
      assert.equal(isExcluded("ssn", "private"), false);
    });

    it("does not exclude anything for an unknown model", () => {
      assert.equal(
        filter.isPathExcluded("ssn", { access: "public", modelName: "Nope" }),
        false
      );
    });
  });

  // GHSA-5hhw-6f66-2w72: a request body can spell the path to a key in more
  // than one way, all of them write the same key
  describe("filterBody", () => {
    const filter = new Filter();
    const modelName = "Customer";

    filter.add(
      { modelName },
      {
        filteredKeys: {
          private: ["ssn", "contact.phone", "purchases.number"],
          protected: ["secrets", "contact.email"],
        },
      }
    );

    const filterBody = (body, access = "public") =>
      filter.filterBody(body, { access, modelName });

    it("removes excluded keys in nested form", () => {
      assert.deepEqual(
        filterBody({
          name: "Bob",
          ssn: "1",
          contact: { phone: "2", email: "3", city: "4" },
          purchases: [{ item: "5", number: 6 }],
        }),
        {
          name: "Bob",
          contact: { city: "4" },
          purchases: [{ item: "5" }],
        }
      );
    });

    it("removes excluded keys in dotted form", () => {
      assert.deepEqual(
        filterBody({
          name: "Bob",
          "contact.phone": "2",
          "contact.email": "3",
          "contact.city": "4",
        }),
        { name: "Bob", "contact.city": "4" }
      );
    });

    it("removes a dotted key below an excluded key", () => {
      assert.deepEqual(
        filterBody({ "secrets.token": "1", "contact.phone.mobile": "2" }),
        {}
      );
    });

    it("removes excluded keys in mixed form", () => {
      assert.deepEqual(
        filterBody({
          contact: { "phone.mobile": "2", city: "4" },
          "purchases.0": { item: "5", number: 6 },
        }),
        { contact: { city: "4" }, "purchases.0": { item: "5" } }
      );
    });

    it("removes excluded keys addressed through an array", () => {
      assert.deepEqual(
        filterBody({
          "purchases.0.number": 6,
          "purchases.$.number": 6,
          "purchases.$[].number": 6,
          "purchases.$[item].number": 6,
          "purchases.0.item": "5",
          purchases: [{ "number.value": 6, item: "5" }],
        }),
        { "purchases.0.item": "5", purchases: [{ item: "5" }] }
      );
    });

    it("keeps keys that share a prefix with an excluded key", () => {
      const body = {
        ssnHint: "1",
        "contact.phones": "2",
        contacts: { phone: "3" },
      };

      assert.deepEqual(filterBody({ ...body }), body);
    });

    it("filters every body of an array", () => {
      assert.deepEqual(
        filterBody([{ name: "Bob", "contact.phone": "2" }, { ssn: "1" }]),
        [{ name: "Bob" }, {}]
      );
    });

    it("honours access", () => {
      const body = () => ({ "contact.phone": "2", "contact.email": "3" });

      assert.deepEqual(filterBody(body(), "protected"), {
        "contact.email": "3",
      });
      assert.deepEqual(filterBody(body(), "private"), body());
    });

    it("keeps values that are not plain objects", () => {
      const date = new Date();

      assert.deepEqual(filterBody({ since: date, tags: ["a"], none: null }), {
        since: date,
        tags: ["a"],
        none: null,
      });
    });
  });

  describe("isQueryExcluded", () => {
    const db = setupDb();

    db.initialize({
      connect: false,
    });

    const filter = new Filter();

    filter.add(db.models.Invoice, {
      filteredKeys: {
        private: ["amount"],
        protected: [],
      },
    });

    filter.add(db.models.Customer, {
      filteredKeys: {
        private: ["ssn", "favorites.animal", "purchases.number"],
        protected: ["comment"],
      },
    });

    filter.add(db.models.Product, {
      filteredKeys: {
        private: [],
        protected: ["price"],
      },
    });

    const isExcluded = (
      queryOptions,
      access = "public",
      modelName = "Customer"
    ) => filter.isQueryExcluded(queryOptions, { access, modelName });

    it("allows no query options", () => {
      assert.equal(isExcluded(undefined), false);
      assert.equal(isExcluded({}), false);
    });

    it("allows other fields", () => {
      assert.equal(
        isExcluded({
          query: {
            name: "Bob",
            age: { $gte: 1 },
            "favorites.color": { $in: ["Black"] },
            purchases: { $elemMatch: { item: "x" } },
            $or: [{ name: "a" }, { $expr: { $gt: ["$age", "$$NOW"] } }],
          },
          sort: "name -age",
        }),
        false
      );
      assert.equal(isExcluded({ sort: { name: 1 } }), false);
    });

    it("allows conditions on the elements of a parent of an excluded field", () => {
      [
        { purchases: { $elemMatch: { item: "x" } } },
        { purchases: { $size: 2 } },
        { purchases: { $not: { $size: 0 } }, favorites: { $exists: true } },
      ].forEach((query) => {
        assert.equal(isExcluded({ query }), false, JSON.stringify(query));
      });
    });

    it("rejects comparing a parent of an excluded field", () => {
      [
        { favorites: { animal: "x" } },
        { purchases: { $gte: { item: "x", number: 1 } } },
        { purchases: { $in: [{ item: "x", number: 1 }] } },
        { purchases: { $elemMatch: { $gte: { item: "x", number: 1 } } } },
        { purchases: { $size: 1, $ne: [] } },
        { purchases: {} },
        { purchases: [] },
      ].forEach((query) => {
        assert.equal(isExcluded({ query }), true, JSON.stringify(query));
      });

      assert.equal(isExcluded({ sort: "purchases" }), true);
      assert.equal(
        isExcluded({ query: { $expr: { $toInt: "$purchases" } } }),
        true
      );
    });

    it("rejects an excluded field in query", () => {
      assert.equal(isExcluded({ query: { ssn: "1" } }), true);
      assert.equal(isExcluded({ query: { ssn: { $gte: "1" } } }), true);
      assert.equal(isExcluded({ query: { comment: { $regex: "^a" } } }), true);
      assert.equal(isExcluded({ query: { "favorites.animal": "x" } }), true);
      assert.equal(isExcluded({ query: { favorites: { animal: "x" } } }), true);
      assert.equal(isExcluded({ query: { "purchases.0.number": 1 } }), true);
    });

    it("rejects an excluded field nested in operators", () => {
      [
        { $and: [{ name: "a" }, { ssn: "1" }] },
        { $or: [{ name: "a" }, { $nor: [{ ssn: "1" }] }] },
        { name: { $not: { $eq: "a" } }, ssn: { $not: { $eq: "1" } } },
        { purchases: { $elemMatch: { number: 1 } } },
        { purchases: { $all: [{ $elemMatch: { number: 1 } }] } },
        { purchases: { $elemMatch: { $or: [{ number: 1 }] } } },
      ].forEach((query) => {
        assert.equal(isExcluded({ query }), true, JSON.stringify(query));
      });
    });

    it("rejects an excluded field in $expr", () => {
      [
        { $expr: { $gt: ["$ssn", "m"] } },
        { $expr: { $toInt: "$comment" } },
        { $expr: { $toInt: "$favorites.animal" } },
        { $expr: { $toInt: { $toString: "$favorites" } } },
        { $expr: { $toInt: "$$CURRENT.ssn" } },
        { $expr: { $toInt: "$$ROOT.ssn" } },
        { $expr: { $toInt: { $objectToArray: "$$ROOT" } } },
        { $expr: { $toInt: { $objectToArray: "$$CURRENT" } } },
        { $expr: { $toInt: { $getField: "ssn" } } },
        { $expr: { $toInt: { $getField: { $concat: ["s", "sn"] } } } },
        {
          $expr: {
            $let: { vars: { doc: "$$ROOT" }, in: { $toInt: "$$doc.ssn" } },
          },
        },
        {
          $expr: {
            $toInt: {
              $reduce: {
                input: "$purchases",
                initialValue: "",
                in: { $concat: ["$$value", { $toString: "$$this.number" }] },
              },
            },
          },
        },
        { $or: [{ name: "a" }, { $expr: { $eq: ["$ssn", "1"] } }] },
      ].forEach((query) => {
        assert.equal(isExcluded({ query }), true, JSON.stringify(query));
      });
    });

    it("rejects $jsonSchema", () => {
      assert.equal(
        isExcluded({
          query: { $jsonSchema: { properties: { ssn: { pattern: "^1" } } } },
        }),
        true
      );
    });

    it("rejects an excluded field in sort", () => {
      assert.equal(isExcluded({ sort: "ssn" }), true);
      assert.equal(isExcluded({ sort: "-ssn" }), true);
      assert.equal(isExcluded({ sort: "name  -comment" }), true);
      assert.equal(isExcluded({ sort: { name: 1, ssn: -1 } }), true);
      assert.equal(isExcluded({ sort: { "favorites.animal": 1 } }), true);
    });

    it("honours access", () => {
      const queryOptions = { query: { comment: "a" }, sort: "comment" };

      assert.equal(isExcluded(queryOptions, "public"), true);
      assert.equal(isExcluded(queryOptions, "protected"), false);
      assert.equal(isExcluded({ query: { ssn: "1" } }, "protected"), true);
      assert.equal(
        isExcluded(
          { query: { ssn: "1", $expr: { $toInt: "$$ROOT" } }, sort: "ssn" },
          "private"
        ),
        false
      );
    });

    it("treats a missing access as public", () => {
      assert.equal(isExcluded({ query: { comment: "a" } }, undefined), true);
    });

    it("allows anything on a model without excluded fields", () => {
      assert.equal(
        isExcluded(
          {
            query: { $expr: { $toInt: { $objectToArray: "$$ROOT" } } },
            sort: "price",
          },
          "protected",
          "Product"
        ),
        false
      );
    });

    describe("populate", () => {
      const isInvoiceExcluded = (populate, access = "public") =>
        isExcluded({ populate: [populate] }, access, "Invoice");

      it("allows populate without match", () => {
        assert.equal(
          isExcluded({ populate: "customer" }, "public", "Invoice"),
          false
        );
        assert.equal(isInvoiceExcluded({ path: "customer" }), false);
      });

      it("checks match against the populated model", () => {
        assert.equal(
          isInvoiceExcluded({ path: "customer", match: { name: "Bob" } }),
          false
        );
        // amount is excluded in Invoice, not in Customer
        assert.equal(
          isInvoiceExcluded({ path: "customer", match: { amount: 1 } }),
          false
        );
        assert.equal(
          isInvoiceExcluded({ path: "customer", match: { ssn: "1" } }),
          true
        );
        assert.equal(
          isInvoiceExcluded({
            path: "customer",
            match: { $expr: { $toInt: "$comment" } },
          }),
          true
        );
      });

      it("checks options.sort against the populated model", () => {
        assert.equal(
          isInvoiceExcluded({ path: "customer", options: { sort: "name" } }),
          false
        );
        assert.equal(
          isInvoiceExcluded({ path: "customer", options: { sort: "-ssn" } }),
          true
        );
        assert.equal(
          isInvoiceExcluded({
            path: "customer",
            options: { sort: { comment: 1 } },
          }),
          true
        );
      });

      it("honours access", () => {
        const populate = { path: "customer", match: { comment: "a" } };

        assert.equal(isInvoiceExcluded(populate, "protected"), false);
        assert.equal(isInvoiceExcluded(populate, "private"), false);
      });

      it("checks nested populate", () => {
        assert.equal(
          isInvoiceExcluded({
            path: "customer",
            populate: { path: "returns", match: { name: "Bobsleigh" } },
          }),
          false
        );
        assert.equal(
          isInvoiceExcluded({
            path: "customer",
            populate: { path: "returns", match: { price: { $gt: 1 } } },
          }),
          true
        );
        assert.equal(
          isInvoiceExcluded({
            path: "customer",
            populate: [{ path: "returns", options: { sort: "price" } }],
          }),
          true
        );
      });

      it("checks every model when the populated model is unknown", () => {
        assert.equal(
          isInvoiceExcluded({ path: "doesNotExist", match: { name: "a" } }),
          false
        );
        assert.equal(
          isInvoiceExcluded({ path: "doesNotExist", match: { ssn: "1" } }),
          true
        );
        assert.equal(
          isInvoiceExcluded({ path: "doesNotExist", match: { price: 1 } }),
          true
        );
      });
    });
  });
});
