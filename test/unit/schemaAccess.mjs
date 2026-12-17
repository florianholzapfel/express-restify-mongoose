import assert from "assert";
import { Schema } from "mongoose";
import { getSchemaAccess } from "../../dist/schemaAccess.js";

describe("getSchemaAccess", () => {
  it("lists the paths of the schema", () => {
    const schema = new Schema({
      name: String,
      ssn: { type: String, access: "private" },
      card: { type: String, access: "protected" },
      contact: {
        city: String,
        phone: { type: String, access: "Private" },
      },
    });

    assert.deepEqual(getSchemaAccess(schema), {
      private: ["ssn", "contact.phone"],
      protected: ["card"],
    });
  });

  it("lists the paths hidden with select: false as private", () => {
    const schema = new Schema({
      name: String,
      password: { type: String, select: false },
      bio: { type: String, select: false, access: "public" },
      card: { type: String, select: false, access: "protected" },
      items: [{ cost: { type: Number, select: false } }],
    });

    assert.deepEqual(getSchemaAccess(schema), {
      private: ["password", "items.cost"],
      protected: ["card"],
    });
  });

  it("lists the paths of subdocuments in an array", () => {
    const schema = new Schema({
      items: [
        {
          name: String,
          cost: { type: Number, access: "private" },
          note: { type: String, access: "protected" },
        },
      ],
      lines: [new Schema({ price: { type: Number, access: "private" } })],
    });

    assert.deepEqual(getSchemaAccess(schema), {
      private: ["items.cost", "lines.price"],
      protected: ["items.note"],
    });
  });

  it("lists the paths of a single subdocument", () => {
    const schema = new Schema({
      shipping: new Schema({
        city: String,
        phone: { type: String, access: "private" },
      }),
    });

    assert.deepEqual(getSchemaAccess(schema), {
      private: ["shipping.phone"],
      protected: [],
    });
  });

  it("lists the paths of subdocuments at any depth", () => {
    const schema = new Schema({
      orders: [
        {
          items: [{ cost: { type: Number, access: "private" } }],
          shipping: new Schema({
            phone: { type: String, access: "protected" },
          }),
        },
      ],
    });

    assert.deepEqual(getSchemaAccess(schema), {
      private: ["orders.items.cost"],
      protected: ["orders.shipping.phone"],
    });
  });

  it("lists arrays, by the array or by the type of its elements", () => {
    const schema = new Schema({
      codes: { type: [String], access: "private" },
      tags: [{ type: String, access: "protected" }],
      items: { type: [{ name: String }], access: "private" },
    });

    assert.deepEqual(getSchemaAccess(schema), {
      private: ["codes", "items"],
      protected: ["tags"],
    });
  });

  it("lists arrays by the type of their elements wherever they are declared", () => {
    const schema = new Schema({
      contact: { codes: [{ type: String, access: "private" }] },
      items: [{ codes: [{ type: String, access: "private" }] }],
      box: new Schema({ codes: [{ type: String, access: "private" }] }),
      byColor: { type: Map, of: [{ type: String, access: "private" }] },
      owners: [
        { type: Schema.Types.ObjectId, ref: "Owner", access: "protected" },
      ],
    });

    const { private: privatePaths, protected: protectedPaths } =
      getSchemaAccess(schema);

    assert.deepEqual(privatePaths.sort(), [
      "box.codes",
      "byColor.$*",
      "contact.codes",
      "items.codes",
    ]);
    assert.deepEqual(protectedPaths, ["owners"]);
  });

  it("ends on a schema that contains itself", () => {
    const schema = new Schema({
      name: String,
      secret: { type: String, access: "private" },
    });

    schema.add({ children: [schema] });

    assert.deepEqual(getSchemaAccess(schema), {
      private: ["secret"],
      protected: [],
    });
  });

  it("lists the paths of the discriminators of a path", () => {
    const schema = new Schema({
      events: [new Schema({ kind: String }, { discriminatorKey: "kind" })],
      last: new Schema({ kind: String }, { discriminatorKey: "kind" }),
    });

    schema
      .path("events")
      .discriminator(
        "Clicked",
        new Schema({ element: { type: String, access: "private" } })
      );

    schema
      .path("last")
      .discriminator(
        "Purchased",
        new Schema({ price: { type: Number, access: "protected" } })
      );

    assert.deepEqual(getSchemaAccess(schema), {
      private: ["events.element"],
      protected: ["last.price"],
    });
  });

  it("ignores other values of access", () => {
    const schema = new Schema({
      name: { type: String, access: "public" },
      age: { type: Number, access: 1 },
    });

    assert.deepEqual(getSchemaAccess(schema), { private: [], protected: [] });
  });

  it("lists the elements of arrays at any depth", () => {
    const line = new Schema({ cost: { type: Number, access: "private" } });
    const schema = new Schema({
      grid: [[{ type: String, access: "private" }]],
      cube: [[[{ type: String, access: "protected" }]]],
      lines: [{ type: new Schema({ name: String }), access: "private" }],
      groups: [[line]],
    });

    assert.deepEqual(getSchemaAccess(schema), {
      private: ["grid", "lines", "groups.cost"],
      protected: ["cube"],
    });
  });

  it("lists the values of maps", () => {
    const line = new Schema({ cost: { type: Number, access: "private" } });
    const schema = new Schema({
      pins: { type: Map, of: { type: String, access: "private" } },
      tags: { type: Map, of: String, access: "protected" },
      line: { type: Map, of: line },
      lines: { type: Map, of: [line] },
      maps: [{ type: Map, of: line }],
    });

    assert.deepEqual(getSchemaAccess(schema), {
      private: ["pins.$*", "line.$*.cost", "lines.$*.cost", "maps.$*.cost"],
      protected: ["tags"],
    });
  });

  it("lists a union with a type that is private", () => {
    const schema = new Schema({
      value: {
        type: Schema.Types.Union,
        of: [{ type: String, access: "private" }, Number],
      },
    });

    assert.deepEqual(getSchemaAccess(schema).private, ["value"]);
  });
});
