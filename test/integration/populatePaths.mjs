import assert from "assert";
import mongoose, { Schema } from "mongoose";
import { serve } from "../../dist/express-restify-mongoose.js";

// Whatever way a request spells the path of a reference, and wherever the
// schema declares it, the contextFilter of the populated model applies and its
// private fields are excluded.
export default function (createFn, setup, dismantle) {
  const testPort = 30026;
  const testUrl = `http://localhost:${testPort}/api/v1`;

  const password = "sentinel-password";
  const hidden = "sentinel-hidden";
  const secret = "sentinel-secret";

  const model = (name, schema) =>
    mongoose.models[name] || mongoose.model(name, schema);

  const ref = (name = "PathMember") => ({
    type: Schema.Types.ObjectId,
    ref: name,
  });
  const privateString = () => ({ type: String, access: "private" });

  const memberFields = () => ({
    name: String,
    hidden: { type: Boolean, access: "private" },
    password: privateString(),
    friends: [ref()],
  });

  const Member = model("PathMember", new Schema(memberFields()));
  const Guest = model("PathGuest", new Schema(memberFields()));

  const line = () => {
    const schema = new Schema({
      note: String,
      secret: privateString(),
      owner: ref(),
      owners: [ref()],
    });

    schema.virtual("virtualOwner", {
      ref: "PathMember",
      localField: "owner",
      foreignField: "_id",
    });

    return schema;
  };

  const TeamSchema = new Schema({
    title: String,
    owners: [ref()],
    grid: [[ref()]],
    nested: { owners: [ref()] },
    lines: [line()],
    board: line(),
    lineGroups: [[line()]],
    linesByKey: { type: Map, of: [line()] },
    lineByKey: { type: Map, of: line() },
    events: [new Schema({ at: String }, { discriminatorKey: "kind" })],
    secrets: {
      elements: [
        {
          type: new Schema({ value: String }, { _id: false }),
          access: "private",
        },
      ],
      grid: [[privateString()]],
      byKey: { type: Map, of: privateString() },
      union: { type: Schema.Types.Union, of: [privateString(), Number] },
    },
  });

  TeamSchema.path("events").discriminator(
    "PathJoined",
    new Schema({ owner: ref(), subject: ref(), lines: [line()] })
  );
  // The same path with another model
  TeamSchema.path("events").discriminator(
    "PathVisited",
    new Schema({ subject: ref("PathGuest") })
  );

  const Team = model("PathTeam", TeamSchema);
  const Club =
    mongoose.models.PathClub ||
    Team.discriminator(
      "PathClub",
      new Schema({ chair: ref(), chairs: [ref()], rooms: [line()] })
    );

  const nested = (path, ...rest) =>
    JSON.stringify({
      path,
      populate: rest.length === 1 ? { path: rest[0] } : undefined,
    });

  // Paths that populate a visible member, so that a test does not pass because
  // mongoose has populated nothing
  const populated = [
    "owners",
    "nested.owners",
    "lines.owners",
    "lines.1.owner",
    "lines.0.owners",
    "board.owners",
    "lineGroups.owners",
    "lineGroups.0.0.owners",
    "lineGroups.0.1.owner",
    "events.owner",
    "events.1.owner",
    "events.subject",
    "events.lines.owners",
    "events.0.lines.0.owners",
    "chairs",
    "rooms.owners",
    "rooms.0.owners",
    nested("lines", "owner"),
    nested("lines", "owners"),
    nested("board", "owners"),
    nested("nested", "owners"),
    nested("events", "owner"),
    nested("owners", "friends"),
    nested("lines.0.owners", "friends"),
  ];

  // Mongoose populates these with `lean` only, if at all
  const other = [
    "owners.0",
    "owners.1",
    "owners.$",
    "grid",
    "grid.0",
    "grid.0.1",
    "lines.0.owners.1",
    "lines.$.owner",
    "lines.virtualOwner",
    "lines.1.virtualOwner",
    "linesByKey.a.owners",
    "linesByKey.a.0.owners",
    "linesByKey.0.0.owners",
    "linesByKey.$*.owners",
    "lineByKey.a.owner",
    "lineByKey.$*.owner",
    "events.lines.virtualOwner",
    "chair",
    "chairs.1",
    nested("linesByKey.a", "owners"),
    nested("owners.1", "friends"),
  ];

  async function get(path, query = {}) {
    const response = await fetch(
      `${testUrl}/${path}?${new URLSearchParams(query)}`
    );

    return { status: response.status, text: await response.text() };
  }

  describe("paths of a populate", () => {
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

        serve(app, Member, { ...options, contextFilter });
        serve(app, Guest, { ...options, contextFilter });
        serve(app, Team, options);
        serve(app, Team, { ...options, name: "HydratedTeam", lean: false });

        server = app.listen(testPort, done);
      });
    });

    beforeEach(async () => {
      await Promise.all([
        Member.deleteMany(),
        Guest.deleteMany(),
        Team.deleteMany(),
      ]);

      const concealed = { name: hidden, hidden: true, password };
      const [no, guest] = await Promise.all([
        Member.create(concealed),
        Guest.create(concealed),
      ]);
      const yes = await Member.create({ name: "Bob", password, friends: [no] });

      yes.friends.push(yes);
      await yes.save();

      const lines = [no, yes].map((owner) => ({
        note: "note",
        secret,
        owner: owner._id,
        owners: [no._id, yes._id],
      }));
      const owners = [no._id, yes._id];

      await Club.create({
        title: "title",
        owners,
        grid: [owners],
        nested: { owners },
        lines,
        board: lines[0],
        lineGroups: [lines],
        linesByKey: { a: lines, 0: lines },
        lineByKey: { a: lines[0], 0: lines[1] },
        events: [
          {
            kind: "PathJoined",
            owner: no._id,
            subject: no._id,
            lines,
          },
          { kind: "PathJoined", owner: yes._id, subject: yes._id },
          { kind: "PathVisited", subject: guest._id },
        ],
        secrets: {
          elements: [{ value: secret }],
          grid: [[secret]],
          byKey: { a: secret },
          union: secret,
        },
        chair: no._id,
        chairs: owners,
        rooms: lines,
      });
    });

    after((done) => {
      dismantle(app, server, done);
    });

    for (const route of ["PathTeam", "HydratedTeam"]) {
      for (const path of [...populated, ...other]) {
        it(`GET /${route}?populate=${path} - excludes hidden documents and private fields`, async () => {
          const { status, text } = await get(route, { populate: path });

          if (populated.includes(path)) {
            assert.equal(status, 200);
            assert.ok(text.includes("Bob"));
          }

          assert.ok(!text.includes(hidden), "contextFilter is applied");
          assert.ok(!text.includes(password), "private fields are excluded");
        });
      }

      it(`GET /${route} 200 - excludes private fields wherever they are declared`, async () => {
        const { status, text } = await get(route);

        assert.equal(status, 200);
        assert.ok(text.includes("title"));
        assert.ok(!text.includes(secret));
      });
    }

    it("GET /PathTeam 200 - returns the other fields of subdocuments", async () => {
      const { text } = await get("PathTeam");
      const [team] = JSON.parse(text);

      assert.equal(team.lineGroups[0][0].note, "note");
      assert.equal(team.linesByKey.a[0].note, "note");
      assert.equal(team.lineByKey.a.note, "note");
      assert.equal(team.lineByKey[0].note, "note");
    });

    it("GET /HydratedTeam?populate=owners.1 400 - does not quote the populated document", async () => {
      const { status, text } = await get("HydratedTeam", {
        populate: "owners.1",
      });

      assert.equal(status, 400);
      assert.equal(JSON.parse(text).name, "CastError");
      assert.ok(!text.includes("Bob"));
    });

    for (const path of [
      "lineGroups.secret",
      "lineGroups.0.0.secret",
      "linesByKey.a.secret",
      "linesByKey.a.0.secret",
      "linesByKey.0.secret",
      "lineByKey.a.secret",
      "lineByKey.0.secret",
      "secrets.elements.value",
      "secrets.grid.0.0",
      "secrets.byKey.a",
      "secrets.union",
    ]) {
      it(`GET /PathTeam?query={"${path}"} 400 - private field`, async () => {
        const { status, text } = await get("PathTeam", {
          query: JSON.stringify({ [path]: secret }),
        });

        assert.equal(status, 400);
        assert.equal(JSON.parse(text).message, "excluded_field_in_query");
      });

      it(`GET /PathTeam?distinct=${path} 200 - private field`, async () => {
        const { text } = await get("PathTeam", { distinct: path });

        assert.deepEqual(JSON.parse(text), []);
      });
    }

    it('GET /PathTeam?populate 400 - "match" on a private field below a subdocument', async () => {
      const { status, text } = await get("PathTeam", {
        populate: JSON.stringify({
          path: "lines",
          populate: { path: "owner", match: { password } },
        }),
      });

      assert.equal(status, 400);
      assert.equal(JSON.parse(text).message, "excluded_field_in_query");
    });

    it("POST /PathTeam 201 - does not write private fields of maps and nested arrays", async () => {
      const response = await fetch(`${testUrl}/PathTeam`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "new",
          lineGroups: [[{ note: "note", secret }]],
          linesByKey: { a: [{ note: "note", secret }] },
          // `secret` is a key here and the name of a private field below it
          lineByKey: { 0: { note: "note", secret }, secret: { note: "kept" } },
          secrets: { byKey: { a: secret } },
        }),
      });

      assert.equal(response.status, 201);

      const team = await Team.findOne({ title: "new" }).lean();

      assert.ok(!JSON.stringify(team).includes(secret));
      assert.equal(team.lineGroups[0][0].note, "note");
      assert.equal(team.linesByKey.a[0].note, "note");
      assert.equal(team.lineByKey[0].note, "note");
      assert.equal(team.lineByKey.secret.note, "kept");
    });
  });
}
