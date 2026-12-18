import bodyParser from "body-parser";
import express from "express";
import methodOverride from "method-override";

import accessTests from "./integration/access.mjs";
import aliasedFieldsTests from "./integration/aliasedFields.mjs";
import arrayReferencesTests from "./integration/arrayReferences.mjs";
import bulkCreateErrorsTests from "./integration/bulkCreateErrors.mjs";
import contextFilterTests from "./integration/contextFilter.mjs";
import createTests from "./integration/create.mjs";
import deleteTests from "./integration/delete.mjs";
import hardeningTests from "./integration/hardening.mjs";
import hookTests from "./integration/hooks.mjs";
import middlewareTests from "./integration/middleware.mjs";
import optionsTests from "./integration/options.mjs";
import populateFilterTests from "./integration/populateFilter.mjs";
import populateDiscriminatorsTests from "./integration/populateDiscriminators.mjs";
import populateDynamicTests from "./integration/populateDynamic.mjs";
import populatePathsTests from "./integration/populatePaths.mjs";
import readTests from "./integration/read.mjs";
import textScoreTests from "./integration/textScore.mjs";
import textSearchTests from "./integration/textSearch.mjs";
import updateOperatorsTests from "./integration/updateOperators.mjs";
import updateTests from "./integration/update.mjs";
import virtualsTests from "./integration/virtuals.mjs";
import writeParentsTests from "./integration/writeParents.mjs";

import setupDb from "./integration/setup.mjs";

const db = setupDb();

function Express() {
  let app = express();
  // The default of express 4. express 5 only reads `sort[name]=1` and the
  // like as an object with this parser
  app.set("query parser", "extended");
  app.use(bodyParser.json());
  app.use(bodyParser.urlencoded({ extended: true }));
  app.use(methodOverride());
  return app;
}

function setup(callback) {
  db.initialize((err) => {
    if (err) {
      return callback(err);
    }

    db.reset(callback);
  });
}

function dismantle(app, server, callback) {
  db.close((err) => {
    if (err) {
      return callback(err);
    }

    if (app.close) {
      return app.close(callback);
    }

    server.close(callback);
  });
}

function runTests(createFn) {
  describe(createFn.name, () => {
    createTests(createFn, setup, dismantle);
    bulkCreateErrorsTests(createFn, setup, dismantle);
    readTests(createFn, setup, dismantle);
    textScoreTests(createFn, setup, dismantle);
    textSearchTests(createFn, setup, dismantle);
    updateTests(createFn, setup, dismantle);
    updateOperatorsTests(createFn, setup, dismantle);
    deleteTests(createFn, setup, dismantle);
    accessTests(createFn, setup, dismantle);
    aliasedFieldsTests(createFn, setup, dismantle);
    arrayReferencesTests(createFn, setup, dismantle);
    contextFilterTests(createFn, setup, dismantle);
    hardeningTests(createFn, setup, dismantle);
    hookTests(createFn, setup, dismantle);
    middlewareTests(createFn, setup, dismantle);
    optionsTests(createFn, setup, dismantle);
    populateFilterTests(createFn, setup, dismantle);
    populateDiscriminatorsTests(createFn, setup, dismantle);
    populateDynamicTests(createFn, setup, dismantle);
    populatePathsTests(createFn, setup, dismantle);
    virtualsTests(createFn, setup, dismantle);
    writeParentsTests(createFn, setup, dismantle);
  });
}

runTests(Express);
