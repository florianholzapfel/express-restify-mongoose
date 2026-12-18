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

      // The documents are looked up by their `_id`, which a request can
      // exclude. See GHSA-vwpv-9vwv-mg49.
      for (const select of ["-_id", "name -_id", "-_id -hidden"]) {
        for (const path of ["target", "viaFunction"]) {
          it(`GET /${route}?populate={path:${path},select:${select}} 200 - applies the filter without the _id`, async () => {
            const { status, text, body } = await get(route, {
              populate: JSON.stringify({ path, select }),
              sort: "title",
            });

            assert.equal(status, 200);
            assert.equal(body[0][path].name, "visible");
            assert.equal(body[0][path]._id, undefined);
            assert.equal(body[1][path], null);
            assert.equal(body[2][path].name, "note");
            assert.equal(body[2][path]._id, undefined);
            assert.ok(!text.includes(concealed));
          });
        }
      }

      it(`GET /${route}?populate[path]=target&populate[select]=-_id 200 - applies the filter without the _id`, async () => {
        const { status, text, body } = await get(route, {
          "populate[path]": "target",
          "populate[select]": "-_id",
          sort: "title",
        });

        assert.equal(status, 200);
        assert.deepEqual(body[0].target, {
          name: "visible",
          friend: String(hidden._id),
          __v: 0,
        });
        assert.equal(body[1].target, null);
        assert.ok(!text.includes(concealed));
      });

      it(`GET /${route}?populate={path:target,select:name} 200 - keeps the _id that is not excluded`, async () => {
        const { status, body } = await get(route, {
          populate: JSON.stringify({ path: "target", select: "name" }),
          sort: "title",
        });

        assert.equal(status, 200);
        assert.deepEqual(body[0].target, {
          _id: String(visible._id),
          name: "visible",
        });
      });

      it(`GET /${route}?populate={path:targets,select:-_id} 200 - leaves hidden documents out of an array without the _id`, async () => {
        const { status, text, body } = await get(route, {
          populate: JSON.stringify({ path: "targets", select: "-_id" }),
          sort: "title",
        });

        assert.equal(status, 200);
        assert.deepEqual(
          body[0].targets.map(({ name, _id }) => [name, _id]),
          [["visible", undefined]]
        );
        assert.deepEqual(body[1].targets, []);
        assert.ok(!text.includes(concealed));
      });

      it(`GET /${route}?populate={path:items.item,select:-_id} 200 - applies the filter below an array of subdocuments without the _id`, async () => {
        const { status, text, body } = await get(route, {
          populate: JSON.stringify({ path: "items.item", select: "-_id" }),
          sort: "title",
        });

        assert.equal(status, 200);
        assert.equal(body[0].items[0].item.name, "visible");
        assert.equal(body[0].items[0].item._id, undefined);
        assert.equal(body[0].items[1].item, null);
        assert.equal(body[0].items[2].item.name, "note");
        assert.ok(!text.includes(concealed));
      });

      for (const [title, target, friend] of [
        ["below a dynamic reference", undefined, "-_id"],
        ["at both levels", "-_id", "-_id"],
        ["of the dynamic reference above", "-_id", undefined],
      ]) {
        it(`GET /${route} 200 - applies the filter to a nested populate without the _id ${title}`, async () => {
          const { status, text, body } = await get(route, {
            populate: JSON.stringify({
              path: "target",
              select: target,
              populate: { path: "friend", select: friend },
            }),
            sort: "title",
          });

          assert.equal(status, 200);
          assert.equal(body[0].target.name, "visible");
          assert.equal(body[0].target.friend, null);
          assert.equal(body[0].target._id === undefined, target === "-_id");
          assert.equal(body[1].target, null);
          assert.ok(!text.includes(concealed));
        });
      }

      it(`GET /${route} 200 - populates a visible document below a dynamic reference without the _id`, async () => {
        const other = await Account.create({ name: "other" });

        await Account.updateOne({ _id: visible._id }, { friend: other._id });

        const { status, body } = await get(route, {
          populate: JSON.stringify({
            path: "target",
            select: "-_id",
            populate: { path: "friend", select: "-_id" },
          }),
          sort: "title",
        });

        assert.equal(status, 200);
        assert.deepEqual(body[0].target, {
          name: "visible",
          friend: { name: "other", __v: 0 },
          __v: 0,
        });
      });

      it(`PATCH /${route}/:id 200 - applies the filter to the response of a write without the _id`, async () => {
        const { status, text, body } = await send(
          "PATCH",
          `${route}/${events[1]._id}`,
          { populate: JSON.stringify({ path: "target", select: "-_id" }) },
          { title: "changed" }
        );

        assert.equal(status, 200);
        assert.equal(body.target, null);
        assert.ok(!text.includes(concealed));
      });

      it(`POST /${route} 201 - applies the filter to the response of a create without the _id`, async () => {
        const { status, text, body } = await send(
          "POST",
          route,
          { populate: JSON.stringify({ path: "target", select: "-_id" }) },
          { title: "d", targetModel: "DynAccount", target: hidden._id }
        );

        assert.equal(status, 201);
        assert.equal(body.target, null);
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
