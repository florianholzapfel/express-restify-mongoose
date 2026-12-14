import assert from "assert";
import mongoose, { Schema } from "mongoose";
import { serve } from "../../dist/express-restify-mongoose.js";

// Private and protected fields used to depend on which models were served, in
// which order and how often, and a few requests did more than they said.
export default function (createFn, setup, dismantle) {
  const testPort = 30024;
  const testUrl = `http://localhost:${testPort}/api/v1`;

  const password = "sentinel-password";
  const pin = "sentinel-pin";
  const email = "sentinel-email";
  const secret = "sentinel-secret";
  const internal = "sentinel-internal";

  const model = (name, schema) =>
    mongoose.models[name] || mongoose.model(name, schema);

  // Never served
  const Account = model(
    "HardeningAccount",
    new Schema({
      login: String,
      password: { type: String, access: "private" },
    })
  );

  const Owner = model(
    "HardeningOwner",
    new Schema({
      name: String,
      hidden: { type: Boolean, access: "private" },
      account: { type: Schema.Types.ObjectId, ref: "HardeningAccount" },
    })
  );

  const Post = model(
    "HardeningPost",
    new Schema({
      title: String,
      author: { type: Schema.Types.ObjectId, ref: "HardeningAccount" },
      owner: { type: Schema.Types.ObjectId, ref: "HardeningOwner" },
      contributors: [{ type: Schema.Types.ObjectId, ref: "HardeningOwner" }],
    })
  );

  const Comment = model(
    "HardeningComment",
    new Schema({
      text: String,
      post: { type: Schema.Types.ObjectId, ref: "HardeningPost" },
    })
  );

  const Person = model(
    "HardeningPerson",
    new Schema({
      name: String,
      email: String,
      pin: { type: String, select: false },
      bio: { type: String, select: false, access: "public" },
    })
  );

  const Vehicle = model(
    "HardeningVehicle",
    new Schema({ title: String, internal: String })
  );

  const Car =
    mongoose.models.HardeningCar ||
    Vehicle.discriminator(
      "HardeningCar",
      new Schema({ secret: { type: String, access: "private" } })
    );

  // A discriminator that is never served
  const Truck =
    mongoose.models.HardeningTruck ||
    Vehicle.discriminator(
      "HardeningTruck",
      new Schema({ secret: { type: String, access: "private" } })
    );

  const Tenant = model("HardeningTenant", new Schema({ name: String }));

  async function get(path, headers = {}) {
    const response = await fetch(`${testUrl}/${path}`, { headers });
    const text = await response.text();

    return { status: response.status, text, body: text && JSON.parse(text) };
  }

  describe("fields excluded whatever is served", () => {
    let app = createFn();
    let server;

    before((done) => {
      setup((err) => {
        if (err) {
          return done(err);
        }

        const access = (req) => req.headers["x-access"] || "public";
        const options = { access, restify: app.isRestify };

        // Hidden owners are not read, the condition is on a private field
        serve(app, Owner, {
          ...options,
          contextFilter: (model, req, done) =>
            done(model.find({ hidden: { $ne: true } })),
        });
        serve(app, Post, options);
        serve(app, Comment, options);

        // The same model on two routes, the stricter one first
        serve(app, Person, {
          ...options,
          name: "PublicPerson",
          private: ["email"],
        });
        serve(app, Person, { ...options, name: "AdminPerson" });

        // The base model before its discriminator
        serve(app, Vehicle, { ...options, private: ["internal"] });
        serve(app, Car, options);

        serve(app, Tenant, {
          ...options,
          name: "ThrowingTenant",
          modelFactory: {
            getModel: () => {
              throw new Error("unknown tenant");
            },
          },
        });

        serve(app, Tenant, {
          ...options,
          name: "RejectingTenant",
          modelFactory: {
            getModel: () => Promise.reject(new Error("unknown tenant")),
          },
        });

        server = app.listen(testPort, done);
      });
    });

    beforeEach(async () => {
      await Promise.all(
        [Account, Owner, Post, Comment, Person, Vehicle].map((m) =>
          m.deleteMany()
        )
      );

      const account = await Account.create({ login: "bob", password });
      const owner = await Owner.create({ name: "Bob", account: account._id });

      const eve = await Owner.create({ name: "Eve", hidden: true });

      await Post.create({
        title: "Sled",
        author: account._id,
        owner: owner._id,
        contributors: [owner._id, eve._id],
      });

      const hiddenPost = await Post.create({ title: "Kite", owner: eve._id });

      await Comment.create({ text: "Nice", post: hiddenPost._id });

      await Person.create([
        { name: "Ann", email, pin, bio: "Hello" },
        { name: "Cid", email: "other", pin: "other", bio: "Hi" },
      ]);

      await Car.create({ title: "Car", internal, secret });
      await Truck.create({ title: "Truck", internal, secret });
    });

    after((done) => {
      dismantle(app, server, done);
    });

    describe("populate of a model that is not served", () => {
      it("GET /HardeningPost?populate=author 200 - excludes the fields its schema marks", async () => {
        const { status, text, body } = await get(
          "HardeningPost?populate=author"
        );

        assert.equal(status, 200);
        assert.equal(body[0].author.login, "bob");
        assert.ok(!text.includes(password));
      });

      it("GET /HardeningPost?populate=owner.account 200 - below another populated document", async () => {
        const populate = JSON.stringify({
          path: "owner",
          populate: { path: "account" },
        });

        const { status, text, body } = await get(
          `HardeningPost?populate=${encodeURIComponent(populate)}`
        );

        assert.equal(status, 200);
        assert.equal(body[0].owner.account.login, "bob");
        assert.ok(!text.includes(password));
      });

      it("GET /HardeningPost?populate=author 200 - private access includes them", async () => {
        const { body } = await get("HardeningPost?populate=author", {
          "x-access": "private",
        });

        assert.equal(body[0].author.password, password);
      });

      it("GET /HardeningPost 400 - populate.match on such a field", async () => {
        const populate = JSON.stringify({
          path: "author",
          match: { password: { $gte: "s" } },
        });

        const { status } = await get(
          `HardeningPost?populate=${encodeURIComponent(populate)}`
        );

        assert.equal(status, 400);
      });
    });

    describe("populate of a model with a contextFilter", () => {
      const sled = (posts) => posts.find(({ title }) => title === "Sled");
      const kite = (posts) => posts.find(({ title }) => title === "Kite");

      it("GET /HardeningOwner 200 - the route does not return the hidden owner", async () => {
        const { body } = await get("HardeningOwner");

        assert.deepEqual(
          body.map(({ name }) => name),
          ["Bob"]
        );
      });

      it("GET /HardeningPost?populate=owner 200 - does not populate a document the filter hides", async () => {
        const { status, text, body } = await get(
          "HardeningPost?populate=owner"
        );

        assert.equal(status, 200);
        assert.equal(sled(body).owner.name, "Bob");
        assert.equal(kite(body).owner, null);
        assert.ok(!text.includes("Eve"));
      });

      it("GET /HardeningPost?populate=contributors 200 - leaves it out of an array", async () => {
        const { text, body } = await get("HardeningPost?populate=contributors");

        assert.deepEqual(
          sled(body).contributors.map(({ name }) => name),
          ["Bob"]
        );
        assert.ok(!text.includes("Eve"));
      });

      it("GET /HardeningPost?populate=owner 200 - keeps the match of the request", async () => {
        const populate = (name) =>
          encodeURIComponent(
            JSON.stringify({ path: "owner contributors", match: { name } })
          );

        const eve = await get(`HardeningPost?populate=${populate("Eve")}`);

        assert.equal(sled(eve.body).owner, null);
        assert.deepEqual(sled(eve.body).contributors, []);
        assert.ok(!eve.text.includes("Eve"));

        const bob = await get(`HardeningPost?populate=${populate("Bob")}`);

        assert.equal(sled(bob.body).owner.name, "Bob");
        assert.equal(sled(bob.body).contributors.length, 1);
      });

      it("GET /HardeningComment?populate=post.owner 200 - below another populated document", async () => {
        const populate = JSON.stringify({
          path: "post",
          populate: { path: "owner" },
        });

        const { status, text, body } = await get(
          `HardeningComment?populate=${encodeURIComponent(populate)}`
        );

        assert.equal(status, 200);
        assert.equal(body[0].post.title, "Kite");
        assert.equal(body[0].post.owner, null);
        assert.ok(!text.includes("Eve"));
      });

      it("GET /HardeningPost/:id?populate=owner 200 - on a single document", async () => {
        const post = await Post.findOne({ title: "Kite" });

        const { status, body } = await get(
          `HardeningPost/${post._id}?populate=owner`
        );

        assert.equal(status, 200);
        assert.equal(body.owner, null);
      });

      ["POST", "PATCH"].forEach((method) => {
        it(`${method} /HardeningPost?populate=owner - in the document a write returns`, async () => {
          const eve = await Owner.findOne({ name: "Eve" });
          const post = await Post.findOne({ title: "Sled" });

          const response = await fetch(
            `${testUrl}/HardeningPost${
              method === "PATCH" ? `/${post._id}` : ""
            }?populate=owner`,
            {
              method,
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ title: "Boat", owner: eve._id }),
            }
          );

          const text = await response.text();

          assert.ok(response.ok);
          assert.equal(JSON.parse(text).owner, null);
          assert.ok(!text.includes("Eve"));
        });
      });
    });

    describe("a model served on two routes", () => {
      it("GET /PublicPerson 200 - keeps its own private fields", async () => {
        const { status, text } = await get("PublicPerson");

        assert.equal(status, 200);
        assert.ok(text.includes("Ann"));
        assert.ok(!text.includes(email));
      });

      it("GET /AdminPerson 200 - is not given those of the other route", async () => {
        const { text } = await get("AdminPerson");

        assert.ok(text.includes(email));
      });

      it("GET /PublicPerson 400 - query by a private field of the route", async () => {
        const query = JSON.stringify({ email });

        const { status } = await get(
          `PublicPerson?query=${encodeURIComponent(query)}`
        );

        assert.equal(status, 400);
      });

      it("POST /PublicPerson 201 - does not write a private field of the route", async () => {
        const response = await fetch(`${testUrl}/PublicPerson`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "Dee", email: "written" }),
        });

        assert.equal(response.status, 201);

        const person = await Person.findOne({ name: "Dee" }).lean();

        assert.equal(person.email, undefined);
      });
    });

    describe("a field with select: false", () => {
      ["pin", "%2Bpin", "name,pin", "name,%2Bpin"].forEach((select) => {
        it(`GET /AdminPerson?select=${select} 200 - is not returned`, async () => {
          const { status, text } = await get(`AdminPerson?select=${select}`);

          assert.equal(status, 200);
          assert.ok(!text.includes(pin));
        });
      });

      it("GET /AdminPerson 400 - is not queried", async () => {
        const query = JSON.stringify({ pin: { $gte: "s" } });

        const { status } = await get(
          `AdminPerson/count?query=${encodeURIComponent(query)}`
        );

        assert.equal(status, 400);
      });

      it("GET /AdminPerson?sort=pin 400 - is not sorted by", async () => {
        const { status } = await get("AdminPerson?sort=pin");

        assert.equal(status, 400);
      });

      it("GET /AdminPerson?select=%2Bpin 200 - private access includes it", async () => {
        const { text } = await get("AdminPerson?select=%2Bpin", {
          "x-access": "private",
        });

        assert.ok(text.includes(pin));
      });

      it("GET /AdminPerson?select=%2Bbio 200 - a field with access public is returned", async () => {
        const { text } = await get("AdminPerson?select=%2Bbio");

        assert.ok(text.includes("Hello"));
      });
    });

    describe("discriminators", () => {
      it("GET /HardeningVehicle 200 - excludes the private fields of its discriminators, served or not", async () => {
        const { status, text, body } = await get("HardeningVehicle");

        assert.equal(status, 200);
        assert.deepEqual(body.map(({ title }) => title).sort(), [
          "Car",
          "Truck",
        ]);
        assert.ok(!text.includes(secret));
        assert.ok(!text.includes(internal));
      });

      it("GET /HardeningCar 200 - excludes the private fields of its base model", async () => {
        const { status, text, body } = await get("HardeningCar");

        assert.equal(status, 200);
        assert.equal(body[0].title, "Car");
        assert.ok(!text.includes(secret));
        assert.ok(!text.includes(internal));
      });

      it("GET /HardeningCar 400 - query by a private field of its base model", async () => {
        const query = JSON.stringify({ internal });

        const { status } = await get(
          `HardeningCar?query=${encodeURIComponent(query)}`
        );

        assert.equal(status, 400);
      });
    });

    describe("DELETE of a collection", () => {
      ["limit=1", "skip=1", "limit=1&skip=1"].forEach((options) => {
        it(`DELETE /AdminPerson?${options} 400 - deletes nothing`, async () => {
          const response = await fetch(`${testUrl}/AdminPerson?${options}`, {
            method: "DELETE",
          });

          assert.equal(response.status, 400);
          assert.equal(await Person.countDocuments(), 2);
        });
      });

      it("DELETE /AdminPerson?query= 204 - deletes what matches", async () => {
        const query = JSON.stringify({ name: "Ann" });

        const response = await fetch(
          `${testUrl}/AdminPerson?query=${encodeURIComponent(query)}`,
          { method: "DELETE" }
        );

        assert.equal(response.status, 204);
        assert.equal(await Person.countDocuments(), 1);
      });
    });

    describe("modelFactory", () => {
      ["ThrowingTenant", "RejectingTenant"].forEach((name) => {
        it(`GET /${name} 500 - answers when getModel fails`, async () => {
          const { status, body } = await get(name);

          assert.equal(status, 500);
          assert.equal(body.message, "unknown tenant");
        });
      });
    });
  });
}
