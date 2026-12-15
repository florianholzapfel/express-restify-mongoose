import assert from "assert";
import mongoose from "mongoose";
import request from "./request.mjs";
import { serve } from "../../dist/express-restify-mongoose.js";

export default function (createFn, setup, dismantle) {
  const testPort = 30023;
  const testUrl = `http://localhost:${testPort}`;

  const ArticleSchema = new mongoose.Schema({
    title: { type: String },
    notes: { type: String },
    author: { type: mongoose.Schema.Types.ObjectId, ref: "Customer" },
  });

  ArticleSchema.index({ title: "text" });

  const Article =
    mongoose.models.Article || mongoose.model("Article", ArticleSchema);

  const get = (path, qs) =>
    new Promise((resolve, reject) => {
      request.get(
        { url: `${testUrl}/api/v1/${path}`, qs, json: true },
        (err, res, body) => (err ? reject(err) : resolve({ res, body }))
      );
    });

  const text = JSON.stringify({ $text: { $search: "deli" } });
  const textScore = { $meta: "textScore" };

  describe("text score", () => {
    [true, false].forEach((lean) => {
      describe(`lean: ${lean}`, () => {
        let app = createFn();
        let server;
        let author;

        before((done) => {
          setup((err) => {
            if (err) {
              return done(err);
            }

            serve(app, Article, {
              lean,
              private: ["notes"],
              restify: app.isRestify,
            });

            Article.init()
              .then(() => Article.deleteMany())
              .then(() => mongoose.models.Customer.create({ name: "Bob" }))
              .then((customer) => {
                author = customer;

                // The title that names the word most often has the highest
                // score. It is created last, and its title sorts last.
                return Article.create([
                  { title: "bakery", notes: "none" },
                  { title: "a deli", notes: "one", author: author._id },
                  {
                    title: "the deli of all deli, a deli",
                    notes: "three",
                    author: author._id,
                  },
                ]);
              })
              .then(() => {
                server = app.listen(testPort, done);
              })
              .catch(done);
          });
        });

        after((done) => {
          Article.deleteMany()
            .then(() => dismantle(app, server, done))
            .catch(done);
        });

        it("GET /Article 200 - returns the text score under the selected name", async () => {
          const { res, body } = await get("Article", {
            query: text,
            select: JSON.stringify({ score: textScore }),
          });

          assert.equal(res.statusCode, 200);
          assert.equal(body.length, 2);

          for (const article of body) {
            assert.equal(typeof article.score, "number");
            // Nothing else is selected, the documents are returned whole
            assert.ok(article.title);
            assert.equal(article.notes, undefined);
          }
        });

        it("GET /Article 200 - sorts by the text score", async () => {
          const { res, body } = await get("Article", {
            query: text,
            sort: JSON.stringify({ score: textScore }),
          });

          assert.equal(res.statusCode, 200);
          assert.deepEqual(
            body.map((article) => article.title),
            ["the deli of all deli, a deli", "a deli"]
          );
          // The score is only returned when it is selected
          assert.equal(body[0].score, undefined);
        });

        it("GET /Article 200 - selects fields and the text score, sorted by it", async () => {
          const { res, body } = await get("Article", {
            query: text,
            select: JSON.stringify({ title: 1, score: textScore }),
            sort: JSON.stringify({ score: textScore, title: 1 }),
          });

          assert.equal(res.statusCode, 200);
          assert.deepEqual(
            body.map((article) => article.title),
            ["the deli of all deli, a deli", "a deli"]
          );
          assert.ok(body[0].score > body[1].score);
          assert.equal(body[0].author, undefined);
        });

        it("GET /Article 200 - sorts by the text score given as nested parameters", async () => {
          const { res, body } = await get("Article", {
            query: text,
            sort: { score: textScore },
          });

          assert.equal(res.statusCode, 200);
          assert.deepEqual(
            body.map((article) => article.title),
            ["the deli of all deli, a deli", "a deli"]
          );
        });

        it("GET /Article 200 - returns whole documents with a populated field and the text score", async () => {
          const { res, body } = await get("Article", {
            query: text,
            select: JSON.stringify({ score: textScore }),
            populate: "author",
          });

          assert.equal(res.statusCode, 200);
          assert.equal(body.length, 2);

          for (const article of body) {
            assert.equal(typeof article.score, "number");
            assert.ok(article.title);
            assert.equal(article.author.name, "Bob");
          }
        });

        it("GET /Article 200 - does not return the text score under the name of a private field", async () => {
          const { res, body } = await get("Article", {
            query: text,
            select: JSON.stringify({ notes: textScore }),
          });

          assert.equal(res.statusCode, 200);
          assert.equal(body.length, 2);

          for (const article of body) {
            assert.equal(article.notes, undefined);
          }
        });

        it("GET /Article 400 - does not sort by the text score under the name of a private field", async () => {
          const { res, body } = await get("Article", {
            query: text,
            sort: JSON.stringify({ notes: textScore }),
          });

          assert.equal(res.statusCode, 400);
          assert.equal(body.message, "excluded_field_in_query");
        });

        it("GET /Article/count 200 - counts with a sort by the text score", async () => {
          const { res, body } = await get("Article/count", {
            query: text,
            sort: JSON.stringify({ score: textScore }),
          });

          assert.equal(res.statusCode, 200);
          assert.equal(body.count, 2);
        });

        ["select", "sort"].forEach((option) => {
          it(`GET /Article 400 - the text score in ${option} needs a $text condition`, async () => {
            const { res } = await get("Article", {
              [option]: JSON.stringify({ score: textScore }),
            });

            assert.equal(res.statusCode, 400);
          });
        });

        [
          ["another $meta", { score: { $meta: "indexKey" } }],
          ["an expression", { score: "$notes" }],
        ].forEach(([name, select]) => {
          it(`GET /Article 400 - ${name} in select`, async () => {
            const { res, body } = await get("Article", {
              query: text,
              select: JSON.stringify(select),
            });

            assert.equal(res.statusCode, 400);
            assert.equal(body.message, "invalid_json_query");
          });
        });
      });
    });
  });
}
