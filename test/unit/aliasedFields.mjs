import assert from "assert";
import mongoose from "mongoose";
import { withoutShadowingAliases } from "../../dist/aliasedFields.js";

describe("aliasedFields", () => {
  const PlayerSchema = new mongoose.Schema({
    nickname: { type: String, alias: "nick" },
  });

  const schema = new mongoose.Schema({
    title: String,
    startDate: { type: Date, alias: "startRound1" },
    venue: {
      city: { type: String, alias: "town" },
    },
    host: PlayerSchema,
    players: [PlayerSchema],
    crew: {
      caller: PlayerSchema,
      helpers: [PlayerSchema],
      security: { head: PlayerSchema },
      notes: {},
      label: { type: String, alias: "tag" },
      tag: String,
    },
  });

  it("removes an alias next to its field", () => {
    assert.deepStrictEqual(
      withoutShadowingAliases(schema, {
        startDate: "new",
        title: "Final",
        startRound1: "old",
      }),
      {
        startDate: "new",
        title: "Final",
      }
    );
  });

  it("removes an alias that comes before its field", () => {
    assert.deepStrictEqual(
      withoutShadowingAliases(schema, {
        startRound1: "old",
        startDate: "new",
      }),
      {
        startDate: "new",
      }
    );
  });

  it("keeps an alias without its field", () => {
    assert.deepStrictEqual(
      withoutShadowingAliases(schema, {
        startRound1: "new",
      }),
      {
        startRound1: "new",
      }
    );
  });

  it("removes the alias of a nested path", () => {
    assert.deepStrictEqual(
      withoutShadowingAliases(schema, {
        venue: { city: "new" },
        town: "old",
      }),
      {
        venue: { city: "new" },
      }
    );
  });

  it("removes the alias of a nested path that is a key with dots", () => {
    assert.deepStrictEqual(
      withoutShadowingAliases(schema, {
        "venue.city": "new",
        town: "old",
      }),
      {
        "venue.city": "new",
      }
    );
  });

  it("keeps the alias of a nested path without its field", () => {
    assert.deepStrictEqual(
      withoutShadowingAliases(schema, {
        venue: {},
        town: "new",
      }),
      {
        venue: {},
        town: "new",
      }
    );
  });

  it("removes an alias in a subdocument", () => {
    assert.deepStrictEqual(
      withoutShadowingAliases(schema, {
        host: { nickname: "new", nick: "old" },
      }),
      {
        host: { nickname: "new" },
      }
    );
  });

  it("removes an alias in the subdocuments of an array", () => {
    assert.deepStrictEqual(
      withoutShadowingAliases(schema, {
        players: [{ nickname: "new", nick: "old" }, { nick: "only" }, "id"],
      }),
      {
        players: [{ nickname: "new" }, { nick: "only" }, "id"],
      }
    );
  });

  it("removes an alias in a subdocument below a nested path", () => {
    assert.deepStrictEqual(
      withoutShadowingAliases(schema, {
        crew: {
          caller: { nickname: "new", nick: "old" },
          security: { head: { nick: "old", nickname: "new" } },
        },
      }),
      {
        crew: {
          caller: { nickname: "new" },
          security: { head: { nickname: "new" } },
        },
      }
    );
  });

  it("removes an alias in the subdocuments of an array below a nested path", () => {
    assert.deepStrictEqual(
      withoutShadowingAliases(schema, {
        crew: {
          helpers: [{ nickname: "new", nick: "old" }, { nick: "only" }, "id"],
        },
      }),
      {
        crew: { helpers: [{ nickname: "new" }, { nick: "only" }, "id"] },
      }
    );
  });

  it("removes an alias below a nested path that is part of a key with dots", () => {
    assert.deepStrictEqual(
      withoutShadowingAliases(schema, {
        crew: { "security.head": { nickname: "new", nick: "old" } },
      }),
      {
        crew: { "security.head": { nickname: "new" } },
      }
    );
  });

  it("keeps a key below a nested path that has the name of an alias", () => {
    const body = { crew: { label: "a", tag: "b" } };

    assert.deepStrictEqual(withoutShadowingAliases(schema, body), body);
  });

  it("keeps the value of a mixed path below a nested path", () => {
    const body = { crew: { notes: { nickname: "a", nick: "b" } } };

    assert.deepStrictEqual(withoutShadowingAliases(schema, body), body);
  });

  it("handles each document of a list", () => {
    assert.deepStrictEqual(
      withoutShadowingAliases(schema, [
        { startDate: "new", startRound1: "old" },
        { startRound1: "only" },
      ]),
      [{ startDate: "new" }, { startRound1: "only" }]
    );
  });

  it("keeps a key that is no path of the schema", () => {
    assert.deepStrictEqual(
      withoutShadowingAliases(schema, {
        unknown: { startDate: "new", startRound1: "old" },
        id: "1",
      }),
      {
        unknown: { startDate: "new", startRound1: "old" },
        id: "1",
      }
    );
  });

  it("returns what is no object as it is", () => {
    assert.strictEqual(withoutShadowingAliases(schema, "body"), "body");
    assert.strictEqual(withoutShadowingAliases(schema, null), null);
  });
});
