import assert from "assert";
import mongoose from "mongoose";
import request from "./request.mjs";
import { serve } from "../../dist/express-restify-mongoose.js";

export default function (createFn, setup, dismantle) {
  const testPort = 30023;
  const testUrl = `http://localhost:${testPort}`;
  const updateMethods = ["PATCH", "POST", "PUT"];

  const OLD = "2020-01-01T00:00:00.000Z";
  const NEW = "2021-06-01T00:00:00.000Z";

  // A document of this schema has its fields once more under their aliases
  // when it is converted with virtuals, as on a route with lean: false
  const RoundSchema = new mongoose.Schema(
    {
      date: { type: Date, alias: "day" },
    },
    { _id: false }
  );

  const GameSchema = new mongoose.Schema(
    {
      title: { type: String },
      startDate: { type: Date, alias: "startRound1" },
      rounds: [RoundSchema],
      schedule: {
        opening: RoundSchema,
        breaks: [RoundSchema],
      },
    },
    {
      toObject: { virtuals: true },
      toJSON: { virtuals: true },
    }
  );

  const Game = mongoose.models.Game || mongoose.model("Game", GameSchema);

  const send = (method, url, json) =>
    new Promise((resolve, reject) => {
      request({ method, url, json }, (err, res, body) =>
        err ? reject(err) : resolve({ res, body })
      );
    });

  const toISO = (date) => new Date(date).toISOString();

  describe("aliased fields", () => {
    [
      { lean: false, findOneAndUpdate: false },
      { lean: false, findOneAndUpdate: true },
      { lean: true, findOneAndUpdate: false },
      { lean: true, findOneAndUpdate: true },
    ].forEach(({ lean, findOneAndUpdate }) => {
      describe(`lean: ${lean}, findOneAndUpdate: ${findOneAndUpdate}`, () => {
        let app = createFn();
        let server;

        before((done) => {
          setup((err) => {
            if (err) {
              return done(err);
            }

            serve(app, Game, {
              lean,
              findOneAndUpdate,
              restify: app.isRestify,
            });

            server = app.listen(testPort, done);
          });
        });

        afterEach(() => Game.deleteMany());

        after((done) => {
          dismantle(app, server, done);
        });

        updateMethods.forEach((method) => {
          it(`${method} /Game/:id 200 - updates a field of a document that is read and sent back`, async () => {
            const game = await Game.create({
              title: "Final",
              startDate: OLD,
              rounds: [{ date: OLD }],
            });

            const url = `${testUrl}/api/v1/Game/${game._id}`;
            const { body: read } = await send("GET", url, true);

            // What makes this a document a client sends back as it is
            assert.equal("startRound1" in read, !lean);

            const { res, body } = await send(method, url, {
              ...read,
              startDate: NEW,
              // The alias of a subdocument is only part of what is read if
              // its own schema asks for virtuals, it is sent here either way
              rounds: [{ ...read.rounds[0], date: NEW, day: OLD }],
            });

            assert.equal(res.statusCode, 200);
            assert.equal(toISO(body.startDate), NEW);
            assert.equal(toISO(body.rounds[0].date), NEW);

            const stored = await Game.findById(game._id).lean();

            assert.equal(toISO(stored.startDate), NEW);
            assert.equal(toISO(stored.rounds[0].date), NEW);
            assert.equal(stored.title, "Final");
          });
        });

        updateMethods.forEach((method) => {
          it(`${method} /Game/:id 200 - updates the fields of subdocuments below a nested path`, async () => {
            const game = await Game.create({
              schedule: { opening: { date: OLD }, breaks: [{ date: OLD }] },
            });

            const { res } = await send(
              method,
              `${testUrl}/api/v1/Game/${game._id}`,
              {
                schedule: {
                  opening: { date: NEW, day: OLD },
                  breaks: [{ date: NEW, day: OLD }],
                },
              }
            );

            assert.equal(res.statusCode, 200);

            const stored = await Game.findById(game._id).lean();

            assert.equal(toISO(stored.schedule.opening.date), NEW);
            assert.equal(toISO(stored.schedule.breaks[0].date), NEW);
          });
        });

        it("PATCH /Game/:id 200 - the field is written whatever the order of the keys", async () => {
          const game = await Game.create({ startDate: OLD });

          const { res } = await send(
            "PATCH",
            `${testUrl}/api/v1/Game/${game._id}`,
            {
              startRound1: OLD,
              startDate: NEW,
            }
          );

          assert.equal(res.statusCode, 200);

          const stored = await Game.findById(game._id).lean();

          assert.equal(toISO(stored.startDate), NEW);
        });

        it("POST /Game 201 - creates a document with the value of the field, not of its alias", async () => {
          const { res, body } = await send("POST", `${testUrl}/api/v1/Game`, {
            startDate: NEW,
            startRound1: OLD,
            rounds: [{ date: NEW, day: OLD }],
            schedule: {
              opening: { date: NEW, day: OLD },
              breaks: [{ date: NEW, day: OLD }],
            },
          });

          assert.equal(res.statusCode, 201);

          const stored = await Game.findById(body._id).lean();

          assert.equal(toISO(stored.startDate), NEW);
          assert.equal(toISO(stored.rounds[0].date), NEW);
          assert.equal(toISO(stored.schedule.opening.date), NEW);
          assert.equal(toISO(stored.schedule.breaks[0].date), NEW);
        });
      });
    });
  });
}
