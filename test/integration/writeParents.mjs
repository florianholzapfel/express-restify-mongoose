import assert from "assert";
import mongoose, { Schema } from "mongoose";
import { serve } from "../../dist/express-restify-mongoose.js";

// A request that may not write a field can not remove it either, by writing
// over the object or the array the field is in.
export default function (createFn, setup, dismantle) {
  const testPort = 30029;
  const testUrl = `http://localhost:${testPort}/api/v1`;

  const Profile =
    mongoose.models.ParentProfile ||
    mongoose.model(
      "ParentProfile",
      new Schema({
        name: String,
        billing: {
          card: { type: String, access: "private" },
          city: String,
          zip: String,
        },
        logins: [{ ip: { type: String, access: "private" }, device: String }],
        tags: [String],
      })
    );

  async function send(method, path, body) {
    const response = await fetch(`${testUrl}/${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

    return { status: response.status, body: await response.json() };
  }

  describe("writing over the parent of a private field", () => {
    let app = createFn();
    let server;
    let profile;

    before((done) => {
      setup((err) => {
        if (err) {
          return done(err);
        }

        const options = { restify: app.isRestify };
        const routes = {
          ParentProfile: {},
          ParentShallow: { updateDeep: false },
          ParentSaved: { findOneAndUpdate: false },
          ParentSavedShallow: { findOneAndUpdate: false, updateDeep: false },
          ParentOperators: { updateOperators: ["$set", "$unset"] },
          ParentPrivate: { access: () => "private" },
        };

        for (const [name, routeOptions] of Object.entries(routes)) {
          serve(app, Profile, { ...options, ...routeOptions, name });
        }

        server = app.listen(testPort, done);
      });
    });

    beforeEach(async () => {
      await Profile.deleteMany();

      profile = await Profile.create({
        name: "name",
        billing: { card: "card", city: "city", zip: "zip" },
        logins: [
          { ip: "ip-0", device: "phone" },
          { ip: "ip-1", device: "laptop" },
        ],
        tags: ["a"],
      });
    });

    after((done) => {
      dismantle(app, server, done);
    });

    const stored = () => Profile.findById(profile._id).lean();

    const assertPrivateFieldsKept = (doc) => {
      assert.equal(doc.billing.card, "card");
      assert.deepEqual(
        doc.logins.map(({ ip }) => ip),
        ["ip-0", "ip-1"]
      );
    };

    const plain = (body) => body;
    const withSet = (body) => ({ $set: body });

    const routes = [
      ["ParentProfile", plain, true],
      ["ParentShallow", plain, false],
      ["ParentSaved", plain, true],
      ["ParentSavedShallow", plain, false],
      ["ParentOperators", withSet, true],
    ];

    for (const [route, wrap, isDeep] of routes) {
      const patch = (body) =>
        send("PATCH", `${route}/${profile._id}`, wrap(body));

      describe(`PATCH /${route}/:id`, () => {
        for (const [description, value] of [
          ["null", null],
          ["a value", "none"],
          ["an array", []],
        ]) {
          it(`200 - does not write ${description} over an object with a private field`, async () => {
            const { status } = await patch({ name: "changed", billing: value });

            assert.equal(status, 200);

            const doc = await stored();

            assert.equal(doc.name, "changed");
            assert.deepEqual(doc.billing, {
              card: "card",
              city: "city",
              zip: "zip",
            });
          });
        }

        for (const [description, value] of [
          ["an empty array", []],
          ["other elements", [{ device: "tablet" }]],
          ["null", null],
        ]) {
          it(`200 - does not write ${description} over an array with a private field in its elements`, async () => {
            const { status } = await patch({ name: "changed", logins: value });

            assert.equal(status, 200);

            const doc = await stored();

            assert.equal(doc.name, "changed");
            assertPrivateFieldsKept(doc);
            assert.deepEqual(
              doc.logins.map(({ device }) => device),
              ["phone", "laptop"]
            );
          });
        }

        it("200 - writes the other fields of an object with a private field", async () => {
          const { status, body } = await patch({ billing: { city: "other" } });

          assert.equal(status, 200);
          assert.equal(body.billing.city, "other");
          assert.equal(body.billing.card, undefined);

          const doc = await stored();

          assert.equal(doc.billing.city, "other");

          // Without updateDeep an object replaces the stored one, with the
          // private field in it: the trade-off of the option
          assert.equal(doc.billing.zip, isDeep ? "zip" : undefined);
          assert.equal(doc.billing.card, isDeep ? "card" : undefined);
        });

        it("200 - writes a field of an element by its position", async () => {
          const { status } = await patch({ "logins.0.device": "tablet" });

          assert.equal(status, 200);

          const doc = await stored();

          assert.equal(doc.logins[0].device, "tablet");
          assertPrivateFieldsKept(doc);
        });

        it("200 - writes an element by its position", async () => {
          const { status } = await patch({ "logins.0": { device: "tablet" } });

          assert.equal(status, 200);

          const doc = await stored();

          assert.equal(doc.logins[0].device, "tablet");

          // Replaced as a whole without updateDeep, as a nested object is
          assert.equal(doc.logins[0].ip, isDeep ? "ip-0" : undefined);
          assert.equal(doc.logins[1].ip, "ip-1");
        });

        it("200 - still replaces an array without private fields", async () => {
          const { status } = await patch({ tags: ["b", "c"] });

          assert.equal(status, 200);
          assert.deepEqual((await stored()).tags, ["b", "c"]);
        });
      });
    }

    it("PATCH /ParentOperators/:id 200 - $unset of the parent is still left out", async () => {
      const { status } = await send("PATCH", `ParentOperators/${profile._id}`, {
        $unset: { billing: "", logins: "" },
        $set: { name: "changed" },
      });

      assert.equal(status, 200);

      const doc = await stored();

      assert.equal(doc.name, "changed");
      assertPrivateFieldsKept(doc);
    });

    it("PATCH /ParentPrivate/:id 200 - private access writes over the parent", async () => {
      const { status } = await send("PATCH", `ParentPrivate/${profile._id}`, {
        billing: null,
        logins: [],
      });

      assert.equal(status, 200);

      const doc = await stored();

      assert.equal(doc.billing, null);
      assert.deepEqual(doc.logins, []);
    });

    it("POST /ParentProfile 201 - a document is created with an array of elements", async () => {
      const { status, body } = await send("POST", "ParentProfile", {
        name: "new",
        billing: { card: "mine", city: "city" },
        logins: [{ ip: "mine", device: "phone" }],
      });

      assert.equal(status, 201);

      const doc = await Profile.findById(body._id).lean();

      assert.equal(doc.billing.city, "city");
      assert.equal(doc.billing.card, undefined);
      assert.equal(doc.logins[0].device, "phone");
      assert.equal(doc.logins[0].ip, undefined);
    });
  });
}
