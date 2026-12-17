import assert from "assert";
import mongoose, { Schema } from "mongoose";
import { serve } from "../../dist/express-restify-mongoose.js";

// The model an array of references names is looked up in the internals of
// mongoose, which differ between its versions. A lookup that finds nothing
// returns the documents and fields that should be excluded.
export default function (createFn, setup, dismantle) {
  const testPort = 30025;
  const testUrl = `http://localhost:${testPort}/api/v1`;

  const password = "sentinel-password";
  const code = "sentinel-code";

  const model = (name, schema) =>
    mongoose.models[name] || mongoose.model(name, schema);

  const Member = model(
    "ArrayMember",
    new Schema({
      name: String,
      label: String,
      hidden: { type: Boolean, access: "private" },
      password: { type: String, access: "private" },
    })
  );

  // A populated document whose model is not known loses the fields that are
  // excluded in any model, `label` here
  const Labelled = model(
    "ArrayLabelled",
    new Schema({ label: { type: String, access: "private" } })
  );

  const members = () => [{ type: Schema.Types.ObjectId, ref: "ArrayMember" }];
  const codes = () => [{ type: String, access: "private" }];

  const Team = model(
    "ArrayTeam",
    new Schema({
      title: String,
      members: members(),
      byType: { type: [Schema.Types.ObjectId], ref: "ArrayMember" },
      nested: { members: members(), codes: codes() },
      groups: [{ members: members(), codes: codes() }],
      board: new Schema({ members: members(), codes: codes() }),
      byRole: { type: Map, of: members() },
    })
  );

  // Where the populated documents are in the response
  const paths = {
    members: (team) => team.members,
    byType: (team) => team.byType,
    "nested.members": (team) => team.nested.members,
    "groups.members": (team) => team.groups[0].members,
    "board.members": (team) => team.board.members,
    "byRole.lead": (team) => team.byRole.lead,
  };

  async function get(path, query = {}) {
    const response = await fetch(
      `${testUrl}/${path}?${new URLSearchParams(query)}`
    );
    const text = await response.text();

    return { status: response.status, text, body: JSON.parse(text) };
  }

  describe("arrays of references", () => {
    let app = createFn();
    let server;

    before((done) => {
      setup((err) => {
        if (err) {
          return done(err);
        }

        const options = { restify: app.isRestify };

        serve(app, Member, {
          ...options,
          contextFilter: (model, req, done) =>
            done(model.find({ hidden: { $ne: true } })),
        });
        serve(app, Labelled, options);
        serve(app, Team, options);
        serve(app, Team, { ...options, name: "HydratedTeam", lean: false });

        server = app.listen(testPort, done);
      });
    });

    beforeEach(async () => {
      await Promise.all([Member.deleteMany(), Team.deleteMany()]);

      const [bob, eve] = await Member.create([
        { name: "Bob", label: "B", password },
        { name: "Eve", label: "E", password, hidden: true },
      ]);

      const ids = [bob._id, eve._id];

      await Team.create({
        title: "Sled",
        members: ids,
        byType: ids,
        nested: { members: ids, codes: [code] },
        groups: [{ members: ids, codes: [code] }],
        board: { members: ids, codes: [code] },
        byRole: { lead: ids },
      });
    });

    after((done) => {
      dismantle(app, server, done);
    });

    ["ArrayTeam", "HydratedTeam"].forEach((name) => {
      it(`GET /${name} 200 - excludes the private arrays`, async () => {
        const { status, text } = await get(name);

        assert.equal(status, 200);
        assert.ok(text.includes("Sled"));
        assert.ok(!text.includes(code));
      });

      Object.entries(paths).forEach(([path, select]) => {
        // A Map of a document that is not lean is sent as an empty object
        if (name === "HydratedTeam" && path.startsWith("byRole")) {
          return;
        }

        it(`GET /${name}?populate=${path} 200 - applies the context filter and the private fields of the model`, async () => {
          const { status, text, body } = await get(name, { populate: path });

          assert.equal(status, 200);
          assert.deepEqual(
            select(body[0]).map(({ name, label }) => ({ name, label })),
            [{ name: "Bob", label: "B" }]
          );
          assert.ok(!text.includes("Eve"));
          assert.ok(!text.includes(password));
        });
      });
    });

    Object.keys(paths).forEach((path) => {
      it(`GET /ArrayTeam?populate=${path} 400 - match and sort by a private field`, async () => {
        for (const item of [
          { path, match: { password } },
          { path, options: { sort: "password" } },
        ]) {
          const { status, text } = await get("ArrayTeam", {
            populate: JSON.stringify(item),
          });

          assert.equal(status, 400);
          assert.ok(text.includes("excluded_field_in_query"));
        }
      });
    });

    ["nested.codes", "groups.codes", "board.codes"].forEach((path) => {
      it(`GET /ArrayTeam 400 - query by the private array ${path}`, async () => {
        const { status } = await get("ArrayTeam", {
          query: JSON.stringify({ [path]: code }),
        });

        assert.equal(status, 400);
      });
    });
  });
}
