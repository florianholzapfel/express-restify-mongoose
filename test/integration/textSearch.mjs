import assert from "assert";
import mongoose, { Schema } from "mongoose";
import { serve } from "../../dist/express-restify-mongoose.js";

// A `$text` condition searches the fields of the text index without naming
// them: the documents it matches told which words a private field holds.
export default function (createFn, setup, dismantle) {
  const testPort = 30023;
  const testUrl = `http://localhost:${testPort}/api/v1`;

  const word = "zebra";
  const text = { $text: { $search: word } };

  const notes = { type: String, access: "private" };

  function define(name, schema) {
    return mongoose.models[name] || mongoose.model(name, schema);
  }

  function withIndex(definition, ...index) {
    const schema = new Schema(definition);
    schema.index(...index);
    return schema;
  }

  // Every model has the word in a field the index covers and the request may
  // not read
  const covered = {
    TextIndex: {
      schema: withIndex(
        { name: String, notes },
        { name: "text", notes: "text" }
      ),
      doc: { notes: word },
    },
    TextPath: {
      schema: new Schema({
        notes: { type: String, access: "private", text: true },
      }),
      doc: { notes: word },
    },
    TextProtected: {
      schema: new Schema({
        notes: { type: String, access: "protected", index: "text" },
      }),
      doc: { notes: word },
    },
    TextOption: {
      schema: withIndex({ notes: String }, { notes: "text" }),
      options: { private: ["notes"] },
      doc: { notes: word },
    },
    TextSubdocument: {
      schema: new Schema({
        detail: new Schema({
          notes: { type: String, access: "private", text: true },
        }),
      }),
      doc: { detail: { notes: word } },
    },
    TextItemList: {
      schema: new Schema({
        items: [withIndex({ notes }, { notes: "text" })],
      }),
      doc: { items: [{ notes: word }] },
    },
    TextWildcard: {
      schema: withIndex({ name: String, notes }, { "$**": "text" }),
      doc: { notes: word },
    },
    // MongoDB adds a field that only has a weight to the index
    TextWeight: {
      schema: withIndex(
        { name: String, notes },
        { name: "text" },
        { weights: { notes: 5 } }
      ),
      doc: { notes: word },
    },
    TextAlias: {
      schema: withIndex(
        { notes: { type: String, alias: "remark", access: "private" } },
        { remark: "text" }
      ),
      doc: { notes: word },
    },
  };

  for (const [name, entry] of Object.entries(covered)) {
    entry.model = define(name, entry.schema);
  }

  const Public = define(
    "TextPublic",
    withIndex({ name: String, notes }, { name: "text" })
  );

  const Open = define(
    "TextOpen",
    withIndex({ name: String }, { name: "text" })
  );

  // The index is only created in the database, and the second model has
  // nothing to hide
  const Undeclared = define(
    "TextUndeclared",
    new Schema({ name: String, notes })
  );
  const UndeclaredOpen = define(
    "TextUndeclaredOpen",
    new Schema({ name: String })
  );

  const Base = define("TextBase", new Schema({ name: String }));
  const Kind =
    mongoose.models.TextKind ||
    Base.discriminator(
      "TextKind",
      new Schema({ notes: { type: String, access: "private", text: true } })
    );

  // Declares no index, the one of the other model of the collection applies
  const Shared = define(
    "TextShared",
    new Schema({ name: String, notes }, { collection: "textindexes" })
  );

  // The served model has a public index, the one of the request does not
  const Served = define(
    "TextServed",
    withIndex({ name: String }, { name: "text" })
  );

  const Parent = define(
    "TextParent",
    new Schema({
      name: String,
      hidden: { type: Schema.Types.ObjectId, ref: "TextIndex" },
      open: { type: Schema.Types.ObjectId, ref: "TextPublic" },
      any: { type: Schema.Types.ObjectId, refPath: "anyModel" },
      anyModel: String,
    })
  );

  async function send(method, path, params = {}, access = "public") {
    const search = new URLSearchParams(
      Object.entries(params).map(([key, value]) => [
        key,
        typeof value === "string" ? value : JSON.stringify(value),
      ])
    );

    const response = await fetch(`${testUrl}/${path}?${search}`, {
      method,
      headers: { "x-access": access },
    });

    const body = await response.text();

    return {
      status: response.status,
      body: body ? JSON.parse(body) : undefined,
    };
  }

  function assertRefused({ status, body }) {
    assert.equal(status, 400);
    assert.equal(body.message, "excluded_field_in_query");
  }

  describe("text search over private fields", () => {
    const app = createFn();
    let server;
    let connection;

    before((done) => {
      setup((err) => {
        if (err) {
          return done(err);
        }

        connection = mongoose.connection.useDb("textsearch_tenant");

        const Tenant = connection.model(
          "TextServed",
          withIndex({ name: String, notes }, { notes: "text" })
        );

        const options = {
          access: (req) => req.headers["x-access"],
          restify: app.isRestify,
        };

        for (const { model, options: own } of Object.values(covered)) {
          serve(app, model, { ...options, ...own });
        }

        for (const model of [
          Public,
          Open,
          Undeclared,
          UndeclaredOpen,
          Base,
          Kind,
          Shared,
          Parent,
        ]) {
          serve(app, model, options);
        }

        serve(app, Served, {
          ...options,
          modelFactory: { getModel: () => Tenant },
        });

        const seed = async () => {
          const models = [
            ...Object.values(covered).map(({ model }) => model),
            Public,
            Open,
            Undeclared,
            UndeclaredOpen,
            Base,
            Kind,
            Parent,
            Tenant,
          ];

          for (const model of models) {
            await model.init();
            await model.createIndexes();
            await model.deleteMany();
          }

          await Undeclared.collection.createIndex({ notes: "text" });
          await UndeclaredOpen.collection.createIndex({ name: "text" });

          for (const { model, doc } of Object.values(covered)) {
            await model.create([doc, {}]);
          }

          await Public.create([{ name: word }, { name: "a", notes: word }]);
          await Open.create([{ name: word }, { name: "a" }]);
          await Undeclared.create({ name: "a", notes: word });
          await UndeclaredOpen.create({ name: word });
          await Kind.create({ name: "a", notes: word });
          await Tenant.create({ name: "a", notes: word });

          const hidden = await covered.TextIndex.model.findOne({ notes: word });
          const open = await Public.findOne({ name: word });

          await Parent.create({
            name: "parent",
            hidden: hidden._id,
            open: open._id,
            any: hidden._id,
            anyModel: "TextIndex",
          });
        };

        seed().then(() => {
          server = app.listen(testPort, done);
        }, done);
      });
    });

    after((done) => {
      connection
        .dropDatabase()
        .then(() => dismantle(app, server, done))
        .catch(done);
    });

    for (const name of [
      ...Object.keys(covered),
      "TextBase",
      "TextKind",
      "TextShared",
      "TextServed",
      "TextUndeclared",
    ]) {
      // Mongoose limits the index of a discriminator to its documents, MongoDB
      // only uses it for a query that does the same
      const query = name === "TextBase" ? { ...text, __t: "TextKind" } : text;

      it(`GET /${name} 400 - the text index covers an excluded field`, async () => {
        assertRefused(await send("GET", name, { query }));
      });

      it(`GET /${name} 200 - private access`, async () => {
        const { status, body } = await send("GET", name, { query }, "private");

        assert.equal(status, 200);
        assert.equal(body.length, 1);
      });
    }

    it("GET /TextIndex/count 400", async () => {
      assertRefused(await send("GET", "TextIndex/count", { query: text }));
    });

    it("GET /TextIndex/:id 400", async () => {
      const { _id } = await covered.TextIndex.model.findOne();

      assertRefused(await send("GET", `TextIndex/${_id}`, { query: text }));
      assertRefused(
        await send("GET", `TextIndex/${_id}/shallow`, { query: text })
      );
    });

    it("GET /TextIndex 400 - distinct", async () => {
      assertRefused(
        await send("GET", "TextIndex", { query: text, distinct: "name" })
      );
    });

    it("DELETE /TextIndex 400 - deletes nothing", async () => {
      const { model } = covered.TextIndex;
      const count = await model.countDocuments();

      assertRefused(await send("DELETE", "TextIndex", { query: text }));
      assert.equal(await model.countDocuments(), count);
    });

    [
      { $and: [text] },
      { $or: [text, { name: "a" }] },
      { $and: [{ name: { $exists: false } }, { $or: [{ $and: [text] }] }] },
    ].forEach((query) => {
      it(`GET /TextIndex?query=${JSON.stringify(query)} 400`, async () => {
        assertRefused(await send("GET", "TextIndex", { query }));
      });
    });

    it("GET /TextIndex?query[$text][$search]= 400", async () => {
      assertRefused(
        await send("GET", "TextIndex", { "query[$text][$search]": word })
      );
    });

    it("GET /TextIndex 400 - with the text score", async () => {
      const score = { score: { $meta: "textScore" } };

      assertRefused(
        await send("GET", "TextIndex", {
          query: text,
          select: score,
          sort: score,
        })
      );
    });

    it("GET /TextIndex 400 - protected access to a private field", async () => {
      assertRefused(
        await send("GET", "TextIndex", { query: text }, "protected")
      );
    });

    it("GET /TextProtected 200 - protected access to a protected field", async () => {
      const { status, body } = await send(
        "GET",
        "TextProtected",
        { query: text },
        "protected"
      );

      assert.equal(status, 200);
      assert.equal(body.length, 1);
    });

    ["TextPublic", "TextOpen", "TextUndeclaredOpen"].forEach((name) => {
      it(`GET /${name} 200 - searches public fields`, async () => {
        const { status, body } = await send("GET", name, { query: text });

        assert.equal(status, 200);
        assert.deepEqual(
          body.map((item) => item.name),
          [word]
        );

        const { body: count } = await send("GET", `${name}/count`, {
          query: { $and: [text] },
        });

        assert.equal(count.count, 1);
      });
    });

    ["hidden", "any"].forEach((path) => {
      it(`GET /TextParent 400 - populate.match of ${path}`, async () => {
        assertRefused(
          await send("GET", "TextParent", { populate: { path, match: text } })
        );
      });

      it(`GET /TextParent 200 - populate.match of ${path}, private access`, async () => {
        const { status, body } = await send(
          "GET",
          "TextParent",
          { populate: { path, match: text } },
          "private"
        );

        assert.equal(status, 200);
        assert.equal(body[0][path].notes, word);
      });
    });

    it("GET /TextParent 200 - populate.match over public fields", async () => {
      const { status, body } = await send("GET", "TextParent", {
        populate: { path: "open", match: text },
      });

      assert.equal(status, 200);
      assert.equal(body[0].open.name, word);
    });
  });
}
