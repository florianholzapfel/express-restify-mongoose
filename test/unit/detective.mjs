import assert from "assert";
import mongoose, { Schema } from "mongoose";
import { detective as getReferences } from "../../dist/detective.js";

// The name of the one model a path refers to
function detective(model, path) {
  const { modelNames, isDynamic } = getReferences(model, path);

  return modelNames.length === 1 && !isDynamic ? modelNames[0] : undefined;
}

describe("detective", () => {
  mongoose.model("DetectiveRef", new Schema({ name: String }));

  const InvoiceSchema = new Schema({
    customer: { type: Schema.Types.ObjectId, ref: "Customer" },
    very: {
      deep: {
        ref: { type: Schema.Types.ObjectId, ref: "Reference" },
      },
    },
    products: [{ type: Schema.Types.ObjectId, ref: "Product" }],
    owner: { type: Schema.Types.ObjectId, ref: mongoose.models.DetectiveRef },
    dynamic: { type: Schema.Types.ObjectId, ref: () => "Customer" },
    subject: { type: Schema.Types.ObjectId, refPath: "subjectModel" },
    subjectModel: { type: String },
    lines: [
      new Schema({
        text: String,
        customer: { type: Schema.Types.ObjectId, ref: "LineCustomer" },
        meta: {
          customer: { type: Schema.Types.ObjectId, ref: "MetaCustomer" },
        },
      }),
    ],
    // Every place an array of references can be declared in
    both: { type: [Schema.Types.ObjectId], ref: "Both" },
    inner: { type: [{ type: Schema.Types.ObjectId, ref: "Inner" }] },
    shelves: [
      { products: [{ type: Schema.Types.ObjectId, ref: "ShelfProduct" }] },
    ],
    box: new Schema({
      products: [{ type: Schema.Types.ObjectId, ref: "BoxProduct" }],
    }),
    byColor: {
      type: Map,
      of: [{ type: Schema.Types.ObjectId, ref: "ColorProduct" }],
    },
    dynamics: [{ type: Schema.Types.ObjectId, ref: () => "Customer" }],
    subjects2: [{ type: Schema.Types.ObjectId, refPath: "subjectModel" }],
    codes: [String],
    audit: {
      customer: { type: Schema.Types.ObjectId, ref: "Auditor" },
      products: [{ type: Schema.Types.ObjectId, ref: "AuditedProduct" }],
    },
  });

  InvoiceSchema.virtual("reviewers", {
    ref: "Reviewer",
    localField: "_id",
    foreignField: "invoice",
  });

  InvoiceSchema.virtual("very.deep.auditors", {
    ref: "Auditor",
    localField: "_id",
    foreignField: "invoice",
  });

  InvoiceSchema.virtual("owners", {
    ref: mongoose.models.DetectiveRef,
    localField: "_id",
    foreignField: "invoice",
  });

  InvoiceSchema.virtual("subjects", {
    refPath: "subjectModel",
    localField: "_id",
    foreignField: "invoice",
  });

  InvoiceSchema.path("lines").schema.virtual("authors", {
    ref: "Author",
    localField: "_id",
    foreignField: "line",
  });

  InvoiceSchema.virtual("label").get(() => "label");

  mongoose.model("Invoice", InvoiceSchema);

  it("returns undefined when path does not exist", () => {
    const modelName = detective(mongoose.models.Invoice, "foo.bar");

    assert.equal(modelName, undefined);
  });

  it("returns undefined when path is not a ref", () => {
    const modelName = detective(mongoose.models.Invoice, "_id");

    assert.equal(modelName, undefined);
  });

  it("returns the referenced model name", () => {
    const modelName = detective(mongoose.models.Invoice, "customer");

    assert.equal(modelName, "Customer");
  });

  it("returns the referenced model name when ref is an array", () => {
    const modelName = detective(mongoose.models.Invoice, "products");

    assert.equal(modelName, "Product");
  });

  it("returns the referenced model name of an array wherever it is declared", () => {
    const expected = {
      both: "Both",
      inner: "Inner",
      "products.0": "Product",
      "shelves.products": "ShelfProduct",
      "box.products": "BoxProduct",
      "byColor.$*": "ColorProduct",
      "byColor.red": "ColorProduct",
    };

    for (const [path, modelName] of Object.entries(expected)) {
      assert.equal(detective(mongoose.models.Invoice, path), modelName, path);
    }
  });

  it("returns undefined for an array that does not name one model", () => {
    for (const path of ["dynamics", "subjects2", "codes"]) {
      assert.equal(detective(mongoose.models.Invoice, path), undefined, path);
    }
  });

  it("returns the referenced model name at a deep path", () => {
    const modelName = detective(mongoose.models.Invoice, "very.deep.ref");

    assert.equal(modelName, "Reference");
  });

  it("does not take a nested path for a top-level path with the same last key", () => {
    assert.equal(
      detective(mongoose.models.Invoice, "audit.customer"),
      "Auditor"
    );
    assert.equal(
      detective(mongoose.models.Invoice, "audit.products"),
      "AuditedProduct"
    );
    assert.equal(detective(mongoose.models.Invoice, "audit.owner"), undefined);
    assert.equal(
      detective(mongoose.models.Invoice, "audit.reviewers"),
      undefined
    );
  });

  it("returns the referenced model name inside a subdocument", () => {
    assert.equal(
      detective(mongoose.models.Invoice, "lines.customer"),
      "LineCustomer"
    );
    assert.equal(
      detective(mongoose.models.Invoice, "lines.meta.customer"),
      "MetaCustomer"
    );
  });

  it("returns undefined for a subdocument path", () => {
    assert.equal(detective(mongoose.models.Invoice, "lines"), undefined);
  });

  it("returns the model name when ref is a model", () => {
    assert.equal(detective(mongoose.models.Invoice, "owner"), "DetectiveRef");
  });

  it("returns undefined when ref is a function", () => {
    assert.equal(detective(mongoose.models.Invoice, "dynamic"), undefined);
  });

  it("returns undefined when the path has a refPath", () => {
    assert.equal(detective(mongoose.models.Invoice, "subject"), undefined);
  });

  it("returns the referenced model name of a populate virtual", () => {
    assert.equal(detective(mongoose.models.Invoice, "reviewers"), "Reviewer");
    assert.equal(detective(mongoose.models.Invoice, "owners"), "DetectiveRef");
  });

  it("returns the referenced model name of a populate virtual at a deep path", () => {
    assert.equal(
      detective(mongoose.models.Invoice, "very.deep.auditors"),
      "Auditor"
    );
    assert.equal(detective(mongoose.models.Invoice, "lines.authors"), "Author");
  });

  it("returns undefined when a populate virtual has a refPath", () => {
    assert.equal(detective(mongoose.models.Invoice, "subjects"), undefined);
  });

  it("returns undefined when a virtual is not a populate virtual", () => {
    assert.equal(detective(mongoose.models.Invoice, "label"), undefined);
  });

  describe("below arrays, maps and discriminators", () => {
    const ref = (name) => ({ type: Schema.Types.ObjectId, ref: name });
    const line = new Schema({ product: ref("Product") });
    const schema = new Schema({
      products: [ref("Product")],
      grid: [[ref("Product")]],
      lines: [line],
      lineGroups: [[line]],
      byKey: { type: Map, of: ref("Product") },
      linesByKey: { type: Map, of: [line] },
      events: [new Schema({}, { discriminatorKey: "kind" })],
    });

    schema
      .path("events")
      .discriminator(
        "DetectiveA",
        new Schema({ item: ref("A"), only: ref("OnlyA") })
      );
    schema.path("events").discriminator(
      "DetectiveB",
      new Schema({
        item: ref("B"),
        only: { type: Schema.Types.ObjectId, refPath: "kind" },
      })
    );

    const Base = mongoose.model("DetectiveBase", schema);

    Base.discriminator("DetectiveChild", new Schema({ chair: ref("Chair") }));

    for (const path of [
      "products",
      "products.0",
      "products.$",
      "grid",
      "grid.0",
      "grid.0.0",
      "lines.product",
      "lines.0.product",
      "lines.$.product",
      "lineGroups.product",
      "lineGroups.0.product",
      "lineGroups.0.0.product",
      "byKey.a",
      "byKey.0",
      "byKey.$*",
      "linesByKey.a.product",
      "linesByKey.0.product",
      "linesByKey.a.0.product",
      "linesByKey.$*.product",
    ]) {
      it(`returns the referenced model name for ${path}`, () => {
        assert.equal(detective(Base, path), "Product");
      });
    }

    it("returns the referenced model name in a discriminator of the model", () => {
      assert.equal(detective(Base, "chair"), "Chair");
    });

    it("returns every model the discriminators refer to", () => {
      const { modelNames, isDynamic } = getReferences(Base, "events.0.item");

      assert.deepEqual(modelNames.sort(), ["A", "B"]);
      assert.equal(isDynamic, false);
    });

    it("tells when one of several models depends on the document", () => {
      assert.deepEqual(getReferences(Base, "events.only"), {
        modelNames: ["OnlyA"],
        isDynamic: true,
      });
    });

    it("returns undefined for the names of properties of objects", () => {
      assert.equal(detective(Base, "__proto__"), undefined);
      assert.equal(detective(Base, "lines.constructor"), undefined);
    });

    it("does not take longer with each key of a schema that contains itself", () => {
      const node = new Schema({}, { discriminatorKey: "kind" });

      node.add({ children: [node] });

      for (let i = 0; i < 5; i++) {
        node.discriminator(
          `DetectiveNode${i}`,
          new Schema({ owner: ref("O") })
        );
      }

      const Tree = mongoose.model("DetectiveTree", new Schema({ node }));
      const path = `node.${"children.".repeat(2000)}owner`;
      const start = Date.now();

      detective(Tree, path);
      assert.ok(Date.now() - start < 1000);
    });
  });
});
