import assert from "assert";
import mongoose, { Schema } from "mongoose";
import { detective } from "../../dist/detective.js";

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
});
