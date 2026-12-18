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
  const token = "sentinel-token";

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

  // The time limit of each query on owners and posts
  const timeLimits = [];

  const recordTimeLimit = (name) =>
    function () {
      timeLimits.push([name, this.getOptions().maxTimeMS]);
    };

  const OwnerSchema = new Schema({
    name: String,
    hidden: { type: Boolean, access: "private" },
    account: { type: Schema.Types.ObjectId, ref: "HardeningAccount" },
  });

  OwnerSchema.pre(["find", "findOne"], recordTimeLimit("owner"));

  const Owner = model("HardeningOwner", OwnerSchema);

  const PostSchema = new Schema({
    title: String,
    author: { type: Schema.Types.ObjectId, ref: "HardeningAccount" },
    owner: { type: Schema.Types.ObjectId, ref: "HardeningOwner" },
    contributors: [{ type: Schema.Types.ObjectId, ref: "HardeningOwner" }],
    // The same last key as `owner`, another model
    audit: {
      owner: { type: Schema.Types.ObjectId, ref: "HardeningAccount" },
    },
    // The model depends on the document
    subject: { type: Schema.Types.ObjectId, refPath: "subjectModel" },
    subjectModel: String,
    creator: { type: Schema.Types.ObjectId, ref: () => "HardeningAccount" },
  });

  PostSchema.pre(
    ["find", "findOne", "findOneAndUpdate", "findOneAndDelete"],
    recordTimeLimit("post")
  );

  const Post = model("HardeningPost", PostSchema);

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

  // What a document is converted with when its schema asks for virtuals, an
  // alias is one
  const virtuals = { toObject: { virtuals: true }, toJSON: { virtuals: true } };

  // The model modelFactory picks, on a connection of its own. It is never
  // served, and neither is the model it refers to.
  const tenantConnection = mongoose.createConnection();

  const TenantContact = tenantConnection.model(
    "HardeningTenantContact",
    new Schema(
      {
        name: String,
        password: { type: String, alias: "pass", access: "private" },
      },
      virtuals
    )
  );

  const TenantRecord = tenantConnection.model(
    "HardeningTenantRecord",
    new Schema(
      {
        name: String,
        secret: { type: String, alias: "sec", access: "private" },
        internal: { type: String, alias: "int", access: "protected" },
        tags: { type: [String], access: "private" },
        contact: { type: Schema.Types.ObjectId, ref: "HardeningTenantContact" },
        subject: { type: Schema.Types.ObjectId, refPath: "subjectModel" },
        subjectModel: String,
      },
      virtuals
    )
  );

  TenantRecord.discriminator(
    "HardeningTenantSpecialRecord",
    new Schema({ pin: { type: String, alias: "code", access: "private" } })
  );

  const VisitSchema = new Schema(
    { kind: String },
    { discriminatorKey: "kind" }
  );

  // Private fields that have an alias, at every place a schema can have one
  const PatientSchema = new Schema(
    {
      name: String,
      ssn: { type: String, alias: "social", access: "private" },
      // The alias of a nested path is a name of the schema, not of `record`
      record: {
        code: { type: String, alias: "rc", access: "private" },
      },
      contact: new Schema(
        {
          city: String,
          phone: { type: String, alias: "tel", access: "private" },
        },
        virtuals
      ),
      purchases: [
        new Schema(
          {
            item: String,
            number: { type: Number, alias: "num", access: "private" },
          },
          virtuals
        ),
      ],
      visits: [VisitSchema],
      bag: [Schema.Types.Mixed],
    },
    virtuals
  );

  // A discriminator of a path, its fields are those of some of the visits
  PatientSchema.path("visits").discriminator(
    "Checkup",
    new Schema({
      note: { type: String, alias: "n", access: "private" },
    })
  );

  const Patient = model("HardeningPatient", PatientSchema);

  const Inpatient =
    mongoose.models.HardeningInpatient ||
    Patient.discriminator(
      "HardeningInpatient",
      new Schema({ ward: { type: String, alias: "w", access: "private" } })
    );

  const Chart = model(
    "HardeningChart",
    new Schema({
      title: String,
      patient: { type: Schema.Types.ObjectId, ref: "HardeningPatient" },
    })
  );

  // Mongoose applies the aliases to the queries and updates of this model
  const Member = model(
    "HardeningMember",
    new Schema(
      {
        name: String,
        ssn: { type: String, alias: "social", access: "private" },
      },
      { translateAliases: true }
    )
  );

  const ssn = "sentinel-ssn";
  const code = "sentinel-code";
  const phone = "sentinel-phone";
  const note = "sentinel-note";
  const ward = "sentinel-ward";
  const number = 918273;

  async function send(method, path, body, headers = {}) {
    const response = await fetch(`${testUrl}/${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });

    const text = await response.text();

    return { status: response.status, text, body: text && JSON.parse(text) };
  }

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
        serve(app, Post, { ...options, name: "TimedPost", maxTimeMS: 5000 });
        serve(app, Post, {
          ...options,
          name: "TimedDocumentPost",
          maxTimeMS: 5000,
          findOneAndUpdate: false,
          findOneAndRemove: false,
        });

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

        const modelFactory = { getModel: () => TenantRecord };

        serve(app, Tenant, { ...options, name: "FactoryTenant", modelFactory });
        serve(app, Tenant, {
          ...options,
          name: "FactoryDocumentTenant",
          modelFactory,
          lean: false,
          findOneAndUpdate: false,
        });
        serve(app, Tenant, {
          ...options,
          name: "FactoryOperatorTenant",
          modelFactory,
          updateOperators: ["$set", "$unset", "$push"],
        });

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

        serve(app, Tenant, {
          ...options,
          name: "DeniedTenant",
          access: () => {
            const err = new Error("denied");

            // What an HTTP client attaches to the errors it throws
            err.config = { headers: { Authorization: `Bearer ${token}` } };
            err.code = "ERR_BAD_REQUEST";

            return Promise.reject(err);
          },
        });

        serve(app, Patient, options);
        serve(app, Inpatient, options);
        serve(app, Member, options);
        serve(app, Patient, {
          ...options,
          name: "HydratedPatient",
          lean: false,
        });
        serve(app, Chart, { ...options, lean: false });
        serve(app, Patient, {
          ...options,
          name: "DocumentPatient",
          findOneAndUpdate: false,
          findOneAndRemove: false,
        });

        // A filter that answers later, after a lookup for example
        serve(app, Patient, {
          ...options,
          name: "LaterPatient",
          contextFilter: (model, req, done) => setImmediate(() => done(model)),
        });

        // ... and one that then answers with nothing to query
        serve(app, Patient, {
          ...options,
          name: "LostPatient",
          contextFilter: (model, req, done) => setImmediate(() => done()),
        });

        tenantConnection
          .openUri(process.env.MONGO_URL || "mongodb://localhost/database")
          .then(() => {
            server = app.listen(testPort, done);
          })
          .catch(done);
      });
    });

    beforeEach(async () => {
      await Promise.all(
        [
          Account,
          Owner,
          Post,
          Comment,
          Person,
          Vehicle,
          Patient,
          Chart,
          Member,
        ].map((m) => m.deleteMany())
      );

      const patient = await Patient.create({
        name: "Pat",
        ssn,
        record: { code },
        contact: { city: "Graz", phone },
        purchases: [{ item: "Cast", number }],
        visits: [{ kind: "Checkup", note }],
      });

      await Chart.create({ title: "Chart", patient: patient._id });
      await Member.create({ name: "Mel", ssn });

      const account = await Account.create({ login: "bob", password });
      const owner = await Owner.create({ name: "Bob", account: account._id });

      const eve = await Owner.create({ name: "Eve", hidden: true });

      await Post.create({
        title: "Sled",
        author: account._id,
        owner: owner._id,
        contributors: [owner._id, eve._id],
        audit: { owner: account._id },
        subject: account._id,
        subjectModel: "HardeningAccount",
        creator: account._id,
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
      tenantConnection
        .close()
        .then(() => dismantle(app, server, done))
        .catch(done);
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

    // See GHSA-f6jq-cpcv-c372
    describe("populate of a model that is not served and depends on the document", () => {
      const sled = (posts) => posts.find(({ title }) => title === "Sled");

      ["subject", "creator"].forEach((path) => {
        it(`GET /HardeningPost?populate=${path} 200 - excludes the fields its schema marks`, async () => {
          const { status, text, body } = await get(
            `HardeningPost?populate=${path}`
          );

          assert.equal(status, 200);
          assert.equal(sled(body)[path].login, "bob");
          assert.ok(!text.includes(password));
        });

        it(`GET /HardeningPost?populate=${path} 200 - private access includes them`, async () => {
          const { body } = await get(`HardeningPost?populate=${path}`, {
            "x-access": "private",
          });

          assert.equal(sled(body)[path].password, password);
        });

        it(`GET /HardeningPost?populate=${path} 400 - populate.match and sort on such a field`, async () => {
          for (const option of [
            { match: { password: { $gte: "s" } } },
            { options: { sort: { password: 1 } } },
          ]) {
            const populate = JSON.stringify({ path, ...option });

            const { status } = await get(
              `HardeningPost?populate=${encodeURIComponent(populate)}`
            );

            assert.equal(status, 400);
          }
        });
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

    describe("populate of a nested path", () => {
      it("GET /HardeningPost?populate=audit.owner 200 - excludes the fields of its own model", async () => {
        const { status, text, body } = await get(
          "HardeningPost?populate=audit.owner"
        );

        assert.equal(status, 200);
        assert.equal(body[0].audit.owner.login, "bob");
        assert.ok(!text.includes(password));
      });
    });

    describe("content type", () => {
      const post = (contentType) =>
        fetch(`${testUrl}/HardeningPost`, {
          method: "POST",
          headers: { "Content-Type": contentType },
          body: JSON.stringify({ title: "Boat" }),
        });

      [
        "text/plain; application/json",
        "text/plain;charset=application/json",
        "application/jsonp",
        "xapplication/json",
      ].forEach((contentType) => {
        it(`POST /HardeningPost 400 - refuses ${contentType}`, async () => {
          const response = await post(contentType);

          assert.equal(response.status, 400);
          assert.equal(await Post.countDocuments({ title: "Boat" }), 0);
        });
      });

      ["application/json", "Application/JSON; charset=utf-8"].forEach(
        (contentType) => {
          it(`POST /HardeningPost 201 - accepts ${contentType}`, async () => {
            const response = await post(contentType);

            assert.equal(response.status, 201);
          });
        }
      );
    });

    describe("errors", () => {
      it("GET /DeniedTenant 400 - only sends the name and message of an error", async () => {
        const { status, text, body } = await get("DeniedTenant");

        assert.equal(status, 400);
        assert.deepEqual(body, { name: "Error", message: "denied" });
        assert.ok(!text.includes(token));
      });
    });

    describe("query cost", () => {
      const nested = (depth) =>
        depth === 0
          ? undefined
          : { path: "owner", populate: nested(depth - 1) };

      it("GET /HardeningPost 200 - populates 10 levels deep", async () => {
        const { status } = await get(
          `HardeningPost?populate=${encodeURIComponent(
            JSON.stringify(nested(10))
          )}`
        );

        assert.equal(status, 200);
      });

      it("GET /HardeningPost 400 - does not populate 11 levels deep", async () => {
        const { status } = await get(
          `HardeningPost?populate=${encodeURIComponent(
            JSON.stringify(nested(11))
          )}`
        );

        assert.equal(status, 400);
      });

      describe("maxTimeMS", () => {
        let id;

        beforeEach(async () => {
          id = (await Post.findOne({ title: "Sled" }))._id;
          timeLimits.length = 0;
        });

        const assertLimited = (names) => {
          assert.deepEqual(
            timeLimits.map(([name]) => name).sort(),
            names.sort()
          );
          timeLimits.forEach(([name, maxTimeMS]) =>
            assert.equal(maxTimeMS, 5000, name)
          );
        };

        it("GET /HardeningPost - sets no limit without the option", async () => {
          await get("HardeningPost?populate=owner");

          assert.deepEqual(
            timeLimits.map(([, maxTimeMS]) => maxTimeMS),
            [undefined, undefined]
          );
        });

        it("GET /TimedPost - limits the query", async () => {
          const { status } = await get("TimedPost");

          assert.equal(status, 200);
          assertLimited(["post"]);
        });

        it("GET /TimedPost?populate= - limits the populate queries at every level", async () => {
          const populate = JSON.stringify({
            path: "owner",
            populate: { path: "account" },
          });

          const { status, body } = await get(
            `TimedPost?populate=${encodeURIComponent(
              populate
            )}&query=${encodeURIComponent(JSON.stringify({ title: "Sled" }))}`
          );

          assert.equal(status, 200);
          assert.equal(body[0].owner.account.login, "bob");
          assertLimited(["post", "owner"]);
        });

        it("GET /TimedPost/:id - limits the query", async () => {
          const { status } = await get(`TimedPost/${id}?populate=owner`);

          assert.equal(status, 200);
          assertLimited(["post", "owner"]);
        });

        ["TimedPost", "TimedDocumentPost"].forEach((name) => {
          it(`PATCH /${name}/:id - limits the query`, async () => {
            const response = await fetch(`${testUrl}/${name}/${id}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ title: "Sledge" }),
            });

            assert.equal(response.status, 200);
            assertLimited(["post"]);
          });

          it(`DELETE /${name}/:id - limits the query`, async () => {
            const response = await fetch(`${testUrl}/${name}/${id}`, {
              method: "DELETE",
            });

            assert.equal(response.status, 204);
            assertLimited(["post"]);
          });
        });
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

      // See GHSA-f6jq-cpcv-c372
      describe("a model with other fields than the served one", () => {
        let id;

        const param = (value) => encodeURIComponent(JSON.stringify(value));

        beforeEach(async () => {
          await TenantContact.deleteMany();
          await TenantRecord.deleteMany();

          const contact = await TenantContact.create({ name: "Bob", password });

          const record = await TenantRecord.create({
            __t: "HardeningTenantSpecialRecord",
            name: "Ann",
            secret,
            internal,
            pin,
            tags: [token],
            contact: contact._id,
            subject: contact._id,
            subjectModel: "HardeningTenantContact",
          });

          id = record._id;
        });

        const assertHidden = (text) => {
          [secret, internal, pin, token, password].forEach((value) =>
            assert.ok(!text.includes(value), value)
          );
        };

        ["FactoryTenant", "FactoryDocumentTenant"].forEach((name) => {
          it(`GET /${name} 200 - excludes the fields of the model`, async () => {
            for (const path of [
              name,
              `${name}/${id}`,
              `${name}/${id}/shallow`,
            ]) {
              const { status, text } = await get(path);

              assert.equal(status, 200);
              assert.ok(text.includes("Ann"));
              assertHidden(text);
            }
          });

          it(`GET /${name} 200 - depends on the access`, async () => {
            const asProtected = await get(name, { "x-access": "protected" });

            assert.equal(asProtected.body[0].internal, internal);
            assert.equal(asProtected.body[0].secret, undefined);

            const asPrivate = await get(name, { "x-access": "private" });

            assert.equal(asPrivate.body[0].secret, secret);
            assert.equal(asPrivate.body[0].pin, pin);
          });

          ["contact", "subject"].forEach((path) => {
            it(`GET /${name}?populate=${path} 200 - excludes the fields of a populated model`, async () => {
              const { status, text, body } = await get(
                `${name}?populate=${path}`
              );

              assert.equal(status, 200);
              assert.equal(body[0][path].name, "Bob");
              assertHidden(text);
            });

            it(`GET /${name} 400 - populate.match on ${path}`, async () => {
              const { status } = await get(
                `${name}?populate=${param({ path, match: { password } })}`
              );

              assert.equal(status, 400);
            });
          });

          it(`GET /${name} - is not queried, sorted or listed by them`, async () => {
            for (const path of [
              `${name}?query=${param({ secret })}`,
              `${name}?query=${param({ pin })}`,
              `${name}/count?query=${param({ secret })}`,
              `${name}?sort=secret`,
            ]) {
              assert.equal((await get(path)).status, 400, path);
            }

            assert.deepEqual((await get(`${name}?distinct=secret`)).body, []);
          });

          it(`DELETE /${name} 400 - is not deleted by them`, async () => {
            const { status } = await send(
              "DELETE",
              `${name}?query=${param({ secret })}`
            );

            assert.equal(status, 400);
            assert.equal(await TenantRecord.countDocuments(), 1);
          });

          it(`POST and PATCH /${name} - do not write them`, async () => {
            const body = {
              name: "Dee",
              secret: "written",
              internal: "written",
            };

            const created = await send("POST", name, body);

            assert.equal(created.status, 201);
            assert.ok(!created.text.includes("written"));

            const updated = await send("PATCH", `${name}/${id}`, body);

            assert.equal(updated.status, 200);
            assertHidden(updated.text);

            const records = await TenantRecord.find().lean();

            assert.equal(records.length, 2);
            records.forEach((record) => {
              assert.equal(record.name, "Dee");
              assert.notEqual(record.secret, "written");
              assert.notEqual(record.internal, "written");
            });
          });
        });

        // The served model has no alias, only the model of the request does
        ["FactoryTenant", "FactoryDocumentTenant"].forEach((name) => {
          it(`GET /${name} 400 - is not queried or sorted by their aliases`, async () => {
            for (const path of [
              `${name}?query=${param({ sec: secret })}`,
              `${name}?query=${param({ code: pin })}`,
              `${name}?sort=sec`,
              `${name}?populate=${param({
                path: "contact",
                match: { pass: password },
              })}`,
              `${name}?populate=${param({
                path: "subject",
                match: { pass: password },
              })}`,
            ]) {
              assert.equal((await get(path)).status, 400, path);
            }
          });

          it(`POST and PATCH /${name} - do not write them under their aliases`, async () => {
            const body = {
              __t: "HardeningTenantSpecialRecord",
              name: "Dee",
              sec: "written",
              int: "written",
              code: "written",
            };

            const created = await send("POST", name, body);

            assert.equal(created.status, 201);

            const updated = await send("PATCH", `${name}/${id}`, {
              ...body,
              __t: undefined,
            });

            assert.equal(updated.status, 200);
            assertHidden(updated.text);

            const records = await TenantRecord.find().lean();

            assert.equal(records.length, 2);
            assert.ok(!JSON.stringify(records).includes("written"));
            records.forEach((record) => assert.equal(record.name, "Dee"));
          });
        });

        it("GET /FactoryDocumentTenant 200 - private access includes the aliases", async () => {
          const { body } = await get("FactoryDocumentTenant?populate=subject", {
            "x-access": "private",
          });

          assert.equal(body[0].sec, secret);
          assert.equal(body[0].code, pin);
          assert.equal(body[0].subject.pass, password);
        });

        it("PATCH /FactoryOperatorTenant 200 - update operators do not write them", async () => {
          const { status, text } = await send(
            "PATCH",
            `FactoryOperatorTenant/${id}`,
            {
              $set: { name: "Dee", secret: "written" },
              $unset: { internal: "" },
              $push: { tags: "written" },
            }
          );

          assert.equal(status, 200);
          assertHidden(text);

          const record = await TenantRecord.findById(id).lean();

          assert.equal(record.name, "Dee");
          assert.equal(record.secret, secret);
          assert.equal(record.internal, internal);
          assert.deepEqual(record.tags, [token]);
        });
      });
    });

    describe("aliases of private fields", () => {
      const sentinels = [ssn, code, phone, note, ward, `${number}`];

      // Every private field, by its alias
      const aliased = {
        social: ssn,
        rc: code,
        contact: { city: "Linz", tel: phone },
        purchases: [{ item: "Sling", num: number }],
        visits: [{ kind: "Checkup", n: note }],
      };

      const assertNotWritten = (patient) => {
        assert.equal(patient.ssn, undefined);
        assert.equal(patient.record?.code, undefined);
        assert.equal(patient.contact.phone, undefined);
        assert.equal(patient.purchases[0].number, undefined);
        assert.equal(patient.visits[0].note, undefined);

        // What the request may write is written
        assert.equal(patient.contact.city, "Linz");
        assert.equal(patient.purchases[0].item, "Sling");
        assert.equal(patient.visits[0].kind, "Checkup");
      };

      it("POST /HardeningPatient 201 - does not write them", async () => {
        const { status } = await send("POST", "HardeningPatient", {
          name: "New",
          ...aliased,
        });

        assert.equal(status, 201);
        assertNotWritten(await Patient.findOne({ name: "New" }).lean());
      });

      it("POST /HardeningPatient 201 - private access writes them", async () => {
        const { status } = await send(
          "POST",
          "HardeningPatient",
          { name: "New", ...aliased },
          { "x-access": "private" }
        );

        assert.equal(status, 201);

        const patient = await Patient.findOne({ name: "New" }).lean();

        assert.equal(patient.ssn, ssn);
        assert.equal(patient.record.code, code);
        assert.equal(patient.contact.phone, phone);
        assert.equal(patient.purchases[0].number, number);
        assert.equal(patient.visits[0].note, note);
      });

      ["HardeningPatient", "HardeningInpatient"].forEach((name) => {
        it(`POST /${name} 201 - does not write those of a discriminator`, async () => {
          const { status } = await send("POST", name, {
            name: "New",
            __t: "HardeningInpatient",
            social: ssn,
            w: ward,
          });

          assert.equal(status, 201);

          const patient = await Patient.findOne({ name: "New" }).lean();

          assert.equal(patient.__t, "HardeningInpatient");
          assert.equal(patient.ssn, undefined);
          assert.equal(patient.ward, undefined);
        });
      });

      // An update only casts the subdocuments it replaces, a document that
      // is saved sets every key
      ["HardeningPatient", "DocumentPatient"].forEach((name) => {
        it(`PATCH /${name}/:id 200 - does not write them`, async () => {
          const { _id } = await Patient.findOne({ name: "Pat" });

          await Patient.updateOne(
            { _id },
            { $unset: { ssn: 1, record: 1, "contact.phone": 1 } }
          );

          const { status } = await send("PATCH", `${name}/${_id}`, aliased);

          assert.equal(status, 200);

          const patient = await Patient.findById(_id).lean();

          assert.equal(patient.ssn, undefined);
          assert.equal(patient.record?.code, undefined);
          assert.equal(patient.contact.phone, undefined);
          assert.equal(patient.contact.city, "Linz");

          // An array with private fields in its elements is not written over
          // by a request that may not write them: it would remove them
          assert.equal(patient.purchases[0].item, "Cast");
          assert.equal(patient.purchases[0].number, number);
          assert.equal(patient.visits[0].kind, "Checkup");
          assert.equal(patient.visits[0].note, note);
        });
      });

      it("PATCH /DocumentPatient/:id 200 - not at a position of an array either", async () => {
        const { _id } = await Patient.findOne({ name: "Pat" });

        const { status } = await send("PATCH", `DocumentPatient/${_id}`, {
          "purchases.0.num": 1,
          "purchases.0.item": "Sling",
        });

        assert.equal(status, 200);

        const patient = await Patient.findById(_id).lean();

        assert.equal(patient.purchases[0].number, number);
        assert.equal(patient.purchases[0].item, "Sling");
      });

      it("PATCH /HardeningMember/:id 200 - does not write them with translateAliases", async () => {
        const { _id } = await Member.findOne({ name: "Mel" });

        const { status } = await send("PATCH", `HardeningMember/${_id}`, {
          name: "Mia",
          social: "written",
        });

        assert.equal(status, 200);

        const member = await Member.findById(_id).lean();

        assert.equal(member.name, "Mia");
        assert.equal(member.ssn, ssn);
      });

      it("PATCH /HardeningPatient/:id 200 - the document a write returns does not have them", async () => {
        const { _id } = await Patient.findOne({ name: "Pat" });

        const { status, text, body } = await send(
          "PATCH",
          `HardeningPatient/${_id}`,
          { name: "Pam" }
        );

        assert.equal(status, 200);
        assert.equal(body.name, "Pam");
        assert.equal(body.contact.city, "Graz");
        sentinels.forEach((sentinel) => assert.ok(!text.includes(sentinel)));
      });

      ["HydratedPatient", "HardeningChart?populate=patient"].forEach((path) => {
        it(`GET /${path} 200 - a document with virtuals does not have them`, async () => {
          const { status, text } = await get(path);

          assert.equal(status, 200);
          assert.ok(text.includes("Graz"));
          sentinels.forEach((sentinel) => assert.ok(!text.includes(sentinel)));
        });
      });

      it("GET /HydratedPatient 200 - private access includes them", async () => {
        const { body } = await get("HydratedPatient", {
          "x-access": "private",
        });

        assert.equal(body[0].social, ssn);
        assert.equal(body[0].purchases[0].num, number);
      });

      [
        `query=${encodeURIComponent(JSON.stringify({ social: ssn }))}`,
        "sort=social",
      ].forEach((options) => {
        it(`GET /HardeningMember?${options} 400 - are not queried or sorted by`, async () => {
          const { status } = await get(`HardeningMember?${options}`);

          assert.equal(status, 400);
        });
      });

      it("GET /HardeningMember?distinct=social 200 - are not listed", async () => {
        const { status, body } = await get("HardeningMember?distinct=social");

        assert.equal(status, 200);
        assert.deepEqual(body, []);
      });

      it("GET /HardeningMember?select=social 200 - are not selected", async () => {
        const { status, text } = await get("HardeningMember?select=social");

        assert.equal(status, 200);
        assert.ok(!text.includes(ssn));
      });
    });

    describe("discriminators of a path", () => {
      it("GET /HardeningPatient 200 - excludes their private fields", async () => {
        const { status, text, body } = await get("HardeningPatient");

        assert.equal(status, 200);
        assert.equal(body[0].visits[0].kind, "Checkup");
        assert.ok(!text.includes(note));
      });

      it("GET /HardeningPatient 400 - query by one of them", async () => {
        const query = JSON.stringify({ "visits.note": note });

        const { status } = await get(
          `HardeningPatient?query=${encodeURIComponent(query)}`
        );

        assert.equal(status, 400);
      });

      it("POST /HardeningPatient 201 - does not write them", async () => {
        const { status } = await send("POST", "HardeningPatient", {
          name: "New",
          visits: [{ kind: "Checkup", note }],
        });

        assert.equal(status, 201);

        const patient = await Patient.findOne({ name: "New" }).lean();

        assert.equal(patient.visits[0].kind, "Checkup");
        assert.equal(patient.visits[0].note, undefined);
      });
    });

    describe("a contextFilter that answers later", () => {
      // More levels than the stack has room for when mongoose copies the
      // update, less than the parser of the body refuses
      const deep = `{"bag":${"[".repeat(9000)}${"]".repeat(9000)}}`;

      it("PATCH /LaterPatient/:id 400 - answers a body that is nested too deeply", async () => {
        const { _id } = await Patient.findOne({ name: "Pat" });

        const { status, body } = await send(
          "PATCH",
          `LaterPatient/${_id}`,
          deep,
          { "x-access": "private" }
        );

        assert.equal(status, 400);
        assert.equal(body.name, "RangeError");
      });

      it("PATCH /LaterPatient/:id 200 - updates", async () => {
        const { _id } = await Patient.findOne({ name: "Pat" });

        const { status } = await send("PATCH", `LaterPatient/${_id}`, {
          name: "Pam",
        });

        assert.equal(status, 200);
        assert.equal((await Patient.findById(_id)).name, "Pam");
      });

      // Each of them queries in the callback of the filter
      [
        ["GET", "LostPatient"],
        ["GET", "LostPatient/count"],
        ["GET", "LostPatient/:id"],
        ["GET", "LostPatient/:id/shallow"],
        ["PATCH", "LostPatient/:id"],
        ["DELETE", "LostPatient"],
        ["DELETE", "LostPatient/:id"],
      ].forEach(([method, path]) => {
        it(`${method} /${path} 400 - answers when the callback throws`, async () => {
          const { _id } = await Patient.findOne({ name: "Pat" });

          const { status, body } = await send(
            method,
            path.replace(":id", _id),
            method === "PATCH" ? { name: "Pam" } : undefined
          );

          assert.equal(status, 400);
          assert.equal(body.name, "TypeError");
          assert.equal(await Patient.countDocuments(), 1);
        });
      });
    });
  });
}
