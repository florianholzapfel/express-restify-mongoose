import assert from "assert";
import mongoose, { Schema } from "mongoose";
import { serve } from "../../dist/express-restify-mongoose.js";

// The documents of a discriminator are documents of its base model. The
// contextFilter of either applies to what a request populates, whichever of
// the two the reference names.
export default function (createFn, setup, dismantle) {
  const testPort = 30027;
  const testUrl = `http://localhost:${testPort}/api/v1`;

  const model = (name, schema) =>
    mongoose.models[name] || mongoose.model(name, schema);

  const discriminator = (base, name, schema) =>
    mongoose.models[name] || base.discriminator(name, schema);

  const ref = (name) => ({ type: Schema.Types.ObjectId, ref: name });

  // The base model is served with a filter, a reference names a discriminator
  // that is not served
  const Account = model(
    "DiscAccount",
    new Schema({ name: String, hidden: Boolean })
  );
  const Premium = discriminator(
    Account,
    "DiscPremium",
    new Schema({ plan: String })
  );
  const Invoice = model(
    "DiscInvoice",
    new Schema({ premium: ref("DiscPremium"), premiums: [ref("DiscPremium")] })
  );

  // A discriminator is served with a filter, a reference names the base model
  const Animal = model(
    "DiscAnimal",
    new Schema({ name: String, hidden: Boolean })
  );
  const Cat = discriminator(Animal, "DiscCat", new Schema({ indoor: Boolean }));
  const Dog = discriminator(Animal, "DiscDog", new Schema({ breed: String }));
  const Shelter = model(
    "DiscShelter",
    new Schema({ animal: ref("DiscAnimal"), animals: [ref("DiscAnimal")] })
  );

  async function get(path, query = {}) {
    const response = await fetch(
      `${testUrl}/${path}?${new URLSearchParams(query)}`
    );

    return { status: response.status, body: await response.json() };
  }

  describe("populate of discriminators with a contextFilter", () => {
    let app = createFn();
    let server;

    before((done) => {
      setup((err) => {
        if (err) {
          return done(err);
        }

        const options = { restify: app.isRestify };
        const contextFilter = (model, req, done) =>
          done(model.find({ hidden: { $ne: true } }));

        serve(app, Account, { ...options, contextFilter });
        serve(app, Invoice, options);
        serve(app, Cat, { ...options, contextFilter });
        serve(app, Shelter, options);

        server = app.listen(testPort, done);
      });
    });

    beforeEach(async () => {
      await Promise.all([
        Account.deleteMany(),
        Invoice.deleteMany(),
        Animal.deleteMany(),
        Shelter.deleteMany(),
      ]);
    });

    after((done) => {
      dismantle(app, server, done);
    });

    describe("a reference to a discriminator of a served model", () => {
      let visible;
      let concealed;

      beforeEach(async () => {
        visible = await Premium.create({ name: "visible", plan: "gold" });
        concealed = await Premium.create({
          name: "concealed",
          plan: "gold",
          hidden: true,
        });

        await Invoice.create([
          { premium: visible._id, premiums: [concealed._id, visible._id] },
          { premium: concealed._id, premiums: [] },
        ]);
      });

      it("GET /DiscAccount 200 - the route hides the document", async () => {
        const { status, body } = await get("DiscAccount");

        assert.equal(status, 200);
        assert.deepEqual(
          body.map(({ name }) => name),
          ["visible"]
        );
      });

      it("GET /DiscInvoice?populate=premium 200 - applies the filter of the base model", async () => {
        const { status, body } = await get("DiscInvoice", {
          populate: "premium",
          sort: "_id",
        });

        assert.equal(status, 200);
        assert.equal(body[0].premium.name, "visible");
        assert.equal(body[0].premium.plan, "gold");
        assert.equal(body[1].premium, null);
        assert.ok(!JSON.stringify(body).includes("concealed"));
      });

      it("GET /DiscInvoice?populate=premiums 200 - applies the filter of the base model to an array", async () => {
        const { status, body } = await get("DiscInvoice", {
          populate: "premiums",
          sort: "_id",
        });

        assert.equal(status, 200);
        assert.deepEqual(
          body[0].premiums.map(({ name }) => name),
          ["visible"]
        );
      });

      it("GET /DiscInvoice 200 - applies the filter with a match of the request", async () => {
        const { status, body } = await get("DiscInvoice", {
          populate: JSON.stringify({
            path: "premiums",
            match: { hidden: true },
          }),
          sort: "_id",
        });

        assert.equal(status, 200);
        assert.deepEqual(body[0].premiums, []);
      });
    });

    describe("a reference to the base model of a served discriminator", () => {
      beforeEach(async () => {
        const animals = await Promise.all([
          Cat.create({ name: "visible cat" }),
          Cat.create({ name: "concealed cat", hidden: true }),
          // Not held to the filter of the cats
          Dog.create({ name: "dog", hidden: true }),
          Animal.create({ name: "animal", hidden: true }),
        ]);

        await Shelter.create([
          { animal: animals[0]._id, animals: animals.map(({ _id }) => _id) },
          { animal: animals[1]._id, animals: [] },
          { animal: animals[2]._id, animals: [] },
        ]);
      });

      it("GET /DiscCat 200 - the route hides the document", async () => {
        const { status, body } = await get("DiscCat");

        assert.equal(status, 200);
        assert.deepEqual(
          body.map(({ name }) => name),
          ["visible cat"]
        );
      });

      it("GET /DiscShelter?populate=animals 200 - applies the filter to the documents of the discriminator", async () => {
        const { status, body } = await get("DiscShelter", {
          populate: "animals",
          sort: "_id",
        });

        assert.equal(status, 200);
        assert.deepEqual(body[0].animals.map(({ name }) => name).sort(), [
          "animal",
          "dog",
          "visible cat",
        ]);
      });

      it("GET /DiscShelter?populate=animal 200 - applies the filter to a single reference", async () => {
        const { status, body } = await get("DiscShelter", {
          populate: "animal",
          sort: "_id",
        });

        assert.equal(status, 200);
        assert.equal(body[0].animal.name, "visible cat");
        assert.equal(body[1].animal, null);
        assert.equal(body[2].animal.name, "dog");
      });
    });
  });
}
