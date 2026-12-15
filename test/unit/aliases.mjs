import assert from "assert";
import { Schema } from "mongoose";
import aliases from "../../dist/aliases.js";

// The build exports several names in a way an import can not name
const { hasAliases, resolveAliases } = aliases;

describe("aliases", () => {
  const schema = new Schema({
    name: String,
    ssn: { type: String, alias: "social" },
    record: { code: { type: String, alias: "rc" } },
    contact: {
      type: new Schema({ phone: { type: String, alias: "tel" } }),
      alias: "c",
    },
    purchases: [{ item: String, number: { type: Number, alias: "num" } }],
    grid: [[new Schema({ value: { type: String, alias: "v" } })]],
    events: [new Schema({ kind: String }, { discriminatorKey: "kind" })],
  });

  schema
    .path("events")
    .discriminator(
      "Clicked",
      new Schema({ element: { type: String, alias: "el" } })
    );

  describe("resolveAliases", () => {
    [
      ["name", ["name"]],
      ["social", ["ssn"]],
      ["ssn", ["ssn"]],
      ["rc", ["record.code"]],
      // The alias of a nested path is no name below it
      ["record.rc", ["record.rc"]],
      ["contact.tel", ["contact.phone"]],
      ["c.tel", ["contact.phone"]],
      ["purchases.num", ["purchases.number"]],
      ["purchases.0.num", ["purchases.number"]],
      ["purchases.$[].num", ["purchases.number"]],
      ["grid.0.1.v", ["grid.value"]],
      ["events.el", ["events.el", "events.element"]],
      ["unknown.social", ["unknown.social"]],
      // Not the properties every object has
      ["constructor", ["constructor"]],
      ["__proto__.social", ["__proto__.social"]],
    ].forEach(([path, expected]) => {
      it(`resolves ${path}`, () => {
        assert.deepEqual(resolveAliases([schema], path).sort(), expected);
      });
    });

    it("resolves a path in each of the schemas", () => {
      const other = new Schema({ sin: { type: String, alias: "social" } });

      assert.deepEqual(resolveAliases([schema, other], "social").sort(), [
        "sin",
        "ssn",
      ]);
    });

    it("resolves to nothing without a schema", () => {
      assert.deepEqual(resolveAliases([], "social"), []);
    });
  });

  describe("hasAliases", () => {
    it("finds the alias of a path", () => {
      assert.ok(hasAliases(new Schema({ a: { type: String, alias: "b" } })));
    });

    it("finds the alias of a path of a subdocument in an array", () => {
      assert.ok(
        hasAliases(new Schema({ list: [{ a: { type: String, alias: "b" } }] }))
      );
    });

    it("finds none, and ends on a schema that contains itself", () => {
      const tree = new Schema({ name: String });

      tree.add({ children: [tree] });

      assert.ok(!hasAliases(tree));
    });
  });
});
