import assert from "assert";
import mongoose, { Schema } from "mongoose";
import { serve } from "../../dist/express-restify-mongoose.js";

// Populated documents whose model the schema does not name with a static
// `ref` were returned with their private and protected fields. See
// GHSA-x728-x9xq-c96g.
export default function (createFn, setup, dismantle) {
  const testPort = 30023;
  const testUrl = `http://localhost:${testPort}/api/v1`;

  const password = "sentinel-password";
  const apiToken = "sentinel-token";

  const Member =
    mongoose.models.PopulateMember ||
    mongoose.model(
      "PopulateMember",
      new Schema({
        name: String,
        password: String,
        apiToken: String,
      })
    );

  const ArticleSchema = new Schema({
    title: String,
    author: { type: Schema.Types.ObjectId, ref: "PopulateMember" },
    editor: { type: Schema.Types.ObjectId, refPath: "editorModel" },
    editorModel: String,
    owner: { type: Schema.Types.ObjectId, ref: Member },
    publisher: { type: Schema.Types.ObjectId, ref: () => "PopulateMember" },
    reviewerIds: [Schema.Types.ObjectId],
  });

  ArticleSchema.virtual("reviewers", {
    ref: "PopulateMember",
    localField: "reviewerIds",
    foreignField: "_id",
  });

  const Article =
    mongoose.models.PopulateArticle ||
    mongoose.model("PopulateArticle", ArticleSchema);

  const Remark =
    mongoose.models.PopulateRemark ||
    mongoose.model(
      "PopulateRemark",
      new Schema({
        text: String,
        article: { type: Schema.Types.ObjectId, ref: "PopulateArticle" },
      })
    );

  const paths = ["author", "editor", "owner", "publisher", "reviewers"];

  async function get(path, populate, headers = {}) {
    const response = await fetch(
      `${testUrl}/${path}?populate=${encodeURIComponent(
        typeof populate === "string" ? populate : JSON.stringify(populate)
      )}`,
      { headers }
    );

    assert.equal(response.status, 200);

    return response.json();
  }

  function members(value) {
    return Array.isArray(value) ? value : [value];
  }

  describe("populate of a path without a static ref", () => {
    let app = createFn();
    let server;

    before((done) => {
      setup((err) => {
        if (err) {
          return done(err);
        }

        const access = (req) => req.headers["x-access"] || "public";

        serve(app, Member, {
          private: ["password"],
          protected: ["apiToken"],
          access,
          restify: app.isRestify,
        });

        serve(app, Article, { access, restify: app.isRestify });
        serve(app, Remark, { access, restify: app.isRestify });

        server = app.listen(testPort, done);
      });
    });

    beforeEach(async () => {
      await Promise.all([
        Member.deleteMany(),
        Article.deleteMany(),
        Remark.deleteMany(),
      ]);

      const member = await Member.create({ name: "Bob", password, apiToken });

      const article = await Article.create({
        title: "Sled",
        author: member._id,
        editor: member._id,
        editorModel: "PopulateMember",
        owner: member._id,
        publisher: member._id,
        reviewerIds: [member._id],
      });

      await Remark.create({ text: "Nice", article: article._id });
    });

    after((done) => {
      dismantle(app, server, done);
    });

    paths.forEach((path) => {
      it(`GET /PopulateArticle?populate=${path} 200 - excludes private and protected fields`, async () => {
        const [article] = await get("PopulateArticle", path);

        assert.deepEqual(
          members(article[path]).map(({ name, password, apiToken }) => ({
            name,
            password,
            apiToken,
          })),
          [{ name: "Bob", password: undefined, apiToken: undefined }]
        );
      });

      it(`GET /PopulateRemark?populate={path:"article",populate:{path:"${path}"}} 200 - excludes private and protected fields`, async () => {
        const [remark] = await get("PopulateRemark", {
          path: "article",
          populate: { path },
        });

        assert.equal(remark.article.title, "Sled");
        assert.deepEqual(
          members(remark.article[path]).map(({ name, password, apiToken }) => ({
            name,
            password,
            apiToken,
          })),
          [{ name: "Bob", password: undefined, apiToken: undefined }]
        );
      });

      it(`GET /PopulateArticle?populate=${path} 200 - protected access includes protected fields`, async () => {
        const [article] = await get("PopulateArticle", path, {
          "x-access": "protected",
        });

        assert.deepEqual(
          members(article[path]).map(({ name, password, apiToken }) => ({
            name,
            password,
            apiToken,
          })),
          [{ name: "Bob", password: undefined, apiToken }]
        );
      });

      it(`GET /PopulateArticle?populate=${path} 200 - private access includes all fields`, async () => {
        const [article] = await get("PopulateArticle", path, {
          "x-access": "private",
        });

        assert.deepEqual(
          members(article[path]).map(({ name, password, apiToken }) => ({
            name,
            password,
            apiToken,
          })),
          [{ name: "Bob", password, apiToken }]
        );
      });
    });

    it("GET /PopulateArticle?populate=author,editor,owner,publisher,reviewers 200 - no excluded value in the response", async () => {
      const response = await fetch(
        `${testUrl}/PopulateArticle?populate=${paths.join(",")}`
      );
      const body = await response.text();

      assert.equal(response.status, 200);
      assert.ok(body.includes("Bob"));
      assert.ok(!body.includes(password));
      assert.ok(!body.includes(apiToken));
    });
  });
}
