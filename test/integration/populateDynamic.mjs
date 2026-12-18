import assert from "assert";
import mongoose, { Schema } from "mongoose";
import { serve } from "../../dist/express-restify-mongoose.js";

// Where the model of a reference depends on the document (refPath, a ref
// function), the contextFilter of the model a populated document is of
// applies as it does for a reference with a known model.
export default function (createFn, setup, dismantle) {
  const testPort = 30028;
  const testUrl = `http://localhost:${testPort}/api/v1`;

  const concealed = "sentinel-concealed";

  const model = (name, schema) =>
    mongoose.models[name] || mongoose.model(name, schema);

  const Account = model(
    "DynAccount",
    new Schema({
      name: String,
      hidden: Boolean,
      friend: { type: Schema.Types.ObjectId, ref: "DynAccount" },
    })
  );

  // Not held to a filter
  const Note = model("DynNote", new Schema({ name: String, hidden: Boolean }));

  const Event = model(
    "DynEvent",
    new Schema({
      title: String,
      targetModel: String,
      target: { type: Schema.Types.ObjectId, refPath: "targetModel" },
      viaFunction: {
        type: Schema.Types.ObjectId,
        ref: function () {
          return this.targetModel;
        },
      },
      targets: [{ type: Schema.Types.ObjectId, refPath: "targetModel" }],
      items: [
        {
          kind: String,
          item: { type: Schema.Types.ObjectId, refPath: "items.kind" },
        },
      ],
    })
  );

  async function send(method, path, query = {}, body) {
    const response = await fetch(
      `${testUrl}/${path}?${new URLSearchParams(query)}`,
      {
        method,
        headers: body ? { "content-type": "application/json" } : {},
        body: body && JSON.stringify(body),
      }
    );

    const text = await response.text();

    return { status: response.status, text, body: JSON.parse(text) };
  }

  const get = (path, query) => send("GET", path, query);

  describe("populate of dynamic references with a contextFilter", () => {
    let app = createFn();
    let server;
    let visible;
    let hidden;
    let note;
    let events;

    before((done) => {
      setup((err) => {
        if (err) {
          return done(err);
        }

        const options = { restify: app.isRestify };

        serve(app, Account, {
          ...options,
          contextFilter: (model, req, done) =>
            done(model.find({ hidden: { $ne: true } })),
        });
        serve(app, Event, options);
        serve(app, Event, {
          ...options,
          name: "HydratedDynEvent",
          lean: false,
        });

        server = app.listen(testPort, done);
      });
    });

    beforeEach(async () => {
      await Promise.all([
        Account.deleteMany(),
        Note.deleteMany(),
        Event.deleteMany(),
      ]);

      hidden = await Account.create({ name: concealed, hidden: true });
      visible = await Account.create({ name: "visible", friend: hidden._id });
      // A note is hidden by no filter, whatever it holds
      note = await Note.create({ name: "note", hidden: true });

      const event = (title, kind, target) => ({
        title,
        targetModel: kind,
        target: target._id,
        viaFunction: target._id,
        targets: [target._id],
      });

      events = await Event.create([
        {
          ...event("a", "DynAccount", visible),
          targets: [hidden._id, visible._id],
          items: [
            { kind: "DynAccount", item: visible._id },
            { kind: "DynAccount", item: hidden._id },
            { kind: "DynNote", item: note._id },
          ],
        },
        event("b", "DynAccount", hidden),
        event("c", "DynNote", note),
      ]);
    });

    after((done) => {
      dismantle(app, server, done);
    });

    it("GET /DynAccount 200 - the route hides the document", async () => {
      const { status, body } = await get("DynAccount");

      assert.equal(status, 200);
      assert.deepEqual(
        body.map(({ name }) => name),
        ["visible"]
      );
    });

    for (const route of ["DynEvent", "HydratedDynEvent"]) {
      for (const path of ["target", "viaFunction"]) {
        it(`GET /${route}?populate=${path} 200 - applies the filter of the model of each document`, async () => {
          const { status, text, body } = await get(route, {
            populate: path,
            sort: "title",
          });

          assert.equal(status, 200);
          assert.equal(body[0][path].name, "visible");
          assert.equal(body[1][path], null);
          assert.equal(body[2][path].name, "note");
          assert.ok(!text.includes(concealed));
        });
      }

      it(`GET /${route}?populate=targets 200 - leaves hidden documents out of an array`, async () => {
        const { status, text, body } = await get(route, {
          populate: "targets",
          sort: "title",
        });

        assert.equal(status, 200);
        assert.deepEqual(
          body[0].targets.map(({ name }) => name),
          ["visible"]
        );
        assert.deepEqual(body[1].targets, []);
        assert.deepEqual(
          body[2].targets.map(({ name }) => name),
          ["note"]
        );
        assert.ok(!text.includes(concealed));
      });

      it(`GET /${route}?populate=items.item 200 - applies the filter below an array of subdocuments`, async () => {
        const { status, text, body } = await get(route, {
          populate: "items.item",
          sort: "title",
        });

        assert.equal(status, 200);
        assert.equal(body[0].items[0].item.name, "visible");
        assert.equal(body[0].items[1].item, null);
        assert.equal(body[0].items[2].item.name, "note");
        assert.ok(!text.includes(concealed));
      });

      it(`GET /${route} 200 - applies the filter to what is populated below a dynamic reference`, async () => {
        const { status, text, body } = await get(route, {
          populate: JSON.stringify({
            path: "target",
            populate: { path: "friend" },
          }),
          sort: "title",
        });

        assert.equal(status, 200);
        assert.equal(body[0].target.name, "visible");
        assert.equal(body[0].target.friend, null);
        assert.ok(!text.includes(concealed));
      });

      it(`GET /${route}/:id?populate=target 200 - applies the filter to a single document`, async () => {
        const { status, text, body } = await get(`${route}/${events[1]._id}`, {
          populate: "target",
        });

        assert.equal(status, 200);
        assert.equal(body.target, null);
        assert.ok(!text.includes(concealed));
      });

      it(`PATCH /${route}/:id?populate=target 200 - applies the filter to the response of a write`, async () => {
        const { status, text, body } = await send(
          "PATCH",
          `${route}/${events[1]._id}`,
          { populate: "target" },
          { title: "changed" }
        );

        assert.equal(status, 200);
        assert.equal(body.title, "changed");
        assert.equal(body.target, null);
        assert.ok(!text.includes(concealed));
      });

      it(`POST /${route}?populate=target 201 - applies the filter to the response of a create`, async () => {
        const { status, text, body } = await send(
          "POST",
          route,
          { populate: "target" },
          { title: "d", targetModel: "DynAccount", target: hidden._id }
        );

        assert.equal(status, 201);
        assert.equal(body.target, null);
        assert.ok(!text.includes(concealed));
      });
    }
  });
}
