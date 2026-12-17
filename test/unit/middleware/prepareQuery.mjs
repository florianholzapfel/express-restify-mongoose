import assert from "assert";
import sinon from "sinon";
import { getPrepareQueryHandler } from "../../../dist/middleware/prepareQuery.js";

describe("prepareQuery", () => {
  let options = {
    onError: sinon.spy(),
    allowRegex: true,
  };

  let next = sinon.spy();

  afterEach(() => {
    options.onError.resetHistory();
    next.resetHistory();
  });

  describe("jsonQueryParser", () => {
    it("converts $regex to undefined", () => {
      let req = {
        query: {
          query: '{"foo":{"$regex":"bar"}}',
        },
      };

      getPrepareQueryHandler({ ...options, allowRegex: false })(req, {}, next);

      sinon.assert.calledOnce(options.onError);
      sinon.assert.calledWithExactly(
        options.onError,
        sinon.match.instanceOf(Error) /*new Error('invalid_json_query')*/,
        req,
        {},
        next
      );
      sinon.assert.notCalled(next);
    });

    it("converts [] to $in", () => {
      let req = {
        query: {
          query: '{"foo":["bar"]}',
        },
      };

      getPrepareQueryHandler(options)(req, {}, next);

      assert.deepEqual(req.erm.query, {
        query: {
          foo: { $in: ["bar"] },
        },
      });
      sinon.assert.calledOnce(next);
      sinon.assert.calledWithExactly(next);
      sinon.assert.notCalled(options.onError);
    });
  });

  describe("populate", () => {
    const nested = (depth) =>
      depth === 0 ? undefined : { path: "foo", populate: nested(depth - 1) };

    it("accepts a populate that is 10 levels deep", () => {
      let req = { query: { populate: JSON.stringify(nested(10)) } };

      getPrepareQueryHandler(options)(req, {}, next);

      sinon.assert.calledOnce(next);
      sinon.assert.notCalled(options.onError);
    });

    it("rejects a populate that is 11 levels deep", () => {
      let req = {
        query: { populate: JSON.stringify([{ path: "bar" }, nested(11)]) },
      };

      getPrepareQueryHandler(options)(req, {}, next);

      sinon.assert.calledOnce(options.onError);
      sinon.assert.notCalled(next);
    });

    it("puts maxTimeMS on every level of a populate", () => {
      let req = {
        query: {
          populate: JSON.stringify([
            {
              path: "foo",
              options: { limit: 1 },
              populate: { path: "bar" },
            },
            { path: "baz" },
          ]),
        },
      };

      getPrepareQueryHandler({ ...options, maxTimeMS: 500 })(req, {}, next);

      assert.deepEqual(req.erm.query.populate, [
        {
          path: "foo",
          options: { limit: 1, maxTimeMS: 500 },
          populate: {
            path: "bar",
            options: { maxTimeMS: 500 },
            strictPopulate: false,
          },
          strictPopulate: false,
        },
        { path: "baz", options: { maxTimeMS: 500 }, strictPopulate: false },
      ]);
      sinon.assert.calledOnce(next);
    });

    it("puts maxTimeMS on a populate given as a list of paths", () => {
      let req = { query: { populate: "foo,bar" } };

      getPrepareQueryHandler({ ...options, maxTimeMS: 500 })(req, {}, next);

      assert.deepEqual(req.erm.query.populate, [
        { path: "foo", options: { maxTimeMS: 500 }, strictPopulate: false },
        { path: "bar", options: { maxTimeMS: 500 }, strictPopulate: false },
      ]);
    });

    it("leaves a populate alone without maxTimeMS", () => {
      let req = { query: { populate: "foo" } };

      getPrepareQueryHandler(options)(req, {}, next);

      assert.deepEqual(req.erm.query.populate, [
        { path: "foo", strictPopulate: false },
      ]);
    });
  });

  it("calls next when query is empty", () => {
    getPrepareQueryHandler(options)({}, {}, next);

    sinon.assert.calledOnce(next);
    sinon.assert.calledWithExactly(next);
    sinon.assert.notCalled(options.onError);
  });

  it("ignores keys that are not whitelisted and calls next", () => {
    let req = {
      query: {
        foo: "bar",
      },
    };

    getPrepareQueryHandler(options)(req, {}, next);

    sinon.assert.calledOnce(next);
    sinon.assert.calledWithExactly(next);
    sinon.assert.notCalled(options.onError);
  });

  it("calls next when query key is valid json", () => {
    let req = {
      query: {
        query: '{"foo":"bar"}',
      },
    };

    getPrepareQueryHandler(options)(req, {}, next);

    assert.deepEqual(req.erm.query, {
      query: JSON.parse(req.query.query),
    });
    sinon.assert.calledOnce(next);
    sinon.assert.calledWithExactly(next);
    sinon.assert.notCalled(options.onError);
  });

  it("calls onError when query key is invalid json", () => {
    let req = {
      erm: {},
      params: {},
      query: {
        query: "not json",
      },
    };

    getPrepareQueryHandler(options)(req, {}, next);

    sinon.assert.calledOnce(options.onError);
    sinon.assert.calledWithExactly(
      options.onError,
      sinon.match.instanceOf(Error) /*new Error('invalid_json_query')*/,
      req,
      {},
      next
    );
    sinon.assert.notCalled(next);
  });

  it("calls next when sort key is valid json", () => {
    let req = {
      query: {
        sort: '{"foo":"asc"}',
      },
    };

    getPrepareQueryHandler(options)(req, {}, next);

    assert.deepEqual(req.erm.query, {
      sort: JSON.parse(req.query.sort),
    });
    sinon.assert.calledOnce(next);
    sinon.assert.calledWithExactly(next);
    sinon.assert.notCalled(options.onError);
  });

  it("calls next when sort key is a string", () => {
    let req = {
      query: {
        sort: "foo",
      },
    };

    getPrepareQueryHandler(options)(req, {}, next);

    assert.deepEqual(req.erm.query, req.query);
    sinon.assert.calledOnce(next);
    sinon.assert.calledWithExactly(next);
    sinon.assert.notCalled(options.onError);
  });

  it("calls next when skip key is a string", () => {
    let req = {
      query: {
        skip: "1",
      },
    };

    getPrepareQueryHandler(options)(req, {}, next);

    assert.deepEqual(req.erm.query, req.query);
    sinon.assert.calledOnce(next);
    sinon.assert.calledWithExactly(next);
    sinon.assert.notCalled(options.onError);
  });

  it("calls next when limit key is a string", () => {
    let req = {
      query: {
        limit: "1",
      },
    };

    getPrepareQueryHandler(options)(req, {}, next);

    assert.deepEqual(req.erm.query, req.query);
    sinon.assert.calledOnce(next);
    sinon.assert.calledWithExactly(next);
    sinon.assert.notCalled(options.onError);
  });

  it("calls next when distinct key is a string", () => {
    let req = {
      query: {
        distinct: "foo",
      },
    };

    getPrepareQueryHandler(options)(req, {}, next);

    assert.deepEqual(req.erm.query, req.query);
    sinon.assert.calledOnce(next);
    sinon.assert.calledWithExactly(next);
    sinon.assert.notCalled(options.onError);
  });

  it("calls next when populate key is a string", () => {
    let req = {
      query: {
        populate: "foo",
      },
    };

    getPrepareQueryHandler(options)(req, {}, next);

    assert.deepEqual(req.erm.query, {
      populate: [
        {
          path: "foo",
          strictPopulate: false,
        },
      ],
    });
    sinon.assert.calledOnce(next);
    sinon.assert.calledWithExactly(next);
    sinon.assert.notCalled(options.onError);
  });

  describe("select", () => {
    it("parses a string to include fields", () => {
      let req = {
        query: {
          select: "foo",
        },
      };

      getPrepareQueryHandler(options)(req, {}, next);

      assert.deepEqual(req.erm.query, {
        select: {
          foo: 1,
        },
      });
      sinon.assert.calledOnce(next);
      sinon.assert.calledWithExactly(next);
      sinon.assert.notCalled(options.onError);
    });

    it("parses a string to exclude fields", () => {
      let req = {
        query: {
          select: "-foo",
        },
      };

      getPrepareQueryHandler(options)(req, {}, next);

      assert.deepEqual(req.erm.query, {
        select: {
          foo: 0,
        },
      });
      sinon.assert.calledOnce(next);
      sinon.assert.calledWithExactly(next);
      sinon.assert.notCalled(options.onError);
    });

    it("parses a comma separated list of fields to include", () => {
      let req = {
        query: {
          select: "foo,bar",
        },
      };

      getPrepareQueryHandler(options)(req, {}, next);

      assert.deepEqual(req.erm.query, {
        select: {
          foo: 1,
          bar: 1,
        },
      });
      sinon.assert.calledOnce(next);
      sinon.assert.calledWithExactly(next);
      sinon.assert.notCalled(options.onError);
    });

    it("parses a comma separated list of fields to exclude", () => {
      let req = {
        query: {
          select: "-foo,-bar",
        },
      };

      getPrepareQueryHandler(options)(req, {}, next);

      assert.deepEqual(req.erm.query, {
        select: {
          foo: 0,
          bar: 0,
        },
      });
      sinon.assert.calledOnce(next);
      sinon.assert.calledWithExactly(next);
      sinon.assert.notCalled(options.onError);
    });

    it("parses a comma separated list of nested fields", () => {
      let req = {
        query: {
          select: "foo.bar,baz.qux.quux",
        },
      };

      getPrepareQueryHandler(options)(req, {}, next);

      assert.deepEqual(req.erm.query, {
        select: {
          "foo.bar": 1,
          "baz.qux.quux": 1,
        },
      });
      sinon.assert.calledOnce(next);
      sinon.assert.calledWithExactly(next);
      sinon.assert.notCalled(options.onError);
    });
  });

  describe("populate", () => {
    it("parses a string to populate a path", () => {
      let req = {
        query: {
          populate: "foo",
        },
      };

      getPrepareQueryHandler(options)(req, {}, next);

      assert.deepEqual(req.erm.query, {
        populate: [
          {
            path: "foo",
            strictPopulate: false,
          },
        ],
      });
      sinon.assert.calledOnce(next);
      sinon.assert.calledWithExactly(next);
      sinon.assert.notCalled(options.onError);
    });

    it("parses a string to populate multiple paths", () => {
      let req = {
        query: {
          populate: "foo,bar",
        },
      };

      getPrepareQueryHandler(options)(req, {}, next);

      assert.deepEqual(req.erm.query, {
        populate: [
          {
            path: "foo",
            strictPopulate: false,
          },
          {
            path: "bar",
            strictPopulate: false,
          },
        ],
      });
      sinon.assert.calledOnce(next);
      sinon.assert.calledWithExactly(next);
      sinon.assert.notCalled(options.onError);
    });

    it("accepts an object to populate a path", () => {
      let req = {
        query: {
          populate: {
            path: "foo.bar",
            select: "baz",
            match: { qux: "quux" },
            options: { sort: "baz" },
          },
        },
      };

      getPrepareQueryHandler(options)(req, {}, next);

      assert.deepEqual(req.erm.query, {
        populate: [
          {
            path: "foo.bar",
            select: "baz",
            match: { qux: "quux" },
            options: { sort: "baz" },
            strictPopulate: false,
          },
        ],
      });
      sinon.assert.calledOnce(next);
      sinon.assert.calledWithExactly(next);
      sinon.assert.notCalled(options.onError);
    });

    it("parses a string to populate and select fields", () => {
      let req = {
        query: {
          populate: "foo",
          select: "foo.bar,foo.baz",
        },
      };

      getPrepareQueryHandler(options)(req, {}, next);

      assert.deepEqual(req.erm.query, {
        populate: [
          {
            path: "foo",
            select: "bar baz",
            strictPopulate: false,
          },
        ],
      });
      sinon.assert.calledOnce(next);
      sinon.assert.calledWithExactly(next);
      sinon.assert.notCalled(options.onError);
    });
  });

  // Regression tests for GHSA-5r4m-2pw8-7gvw: server-side JavaScript operators
  // (and the allowRegex bypass) must be rejected in untrusted query input.
  describe("blocks server-side javascript operators (GHSA-5r4m-2pw8-7gvw)", () => {
    const assertRejected = (req) => {
      sinon.assert.calledOnce(options.onError);
      sinon.assert.calledWithExactly(
        options.onError,
        sinon.match.instanceOf(Error),
        req,
        {},
        next
      );
      sinon.assert.notCalled(next);
    };

    it("rejects $where in a JSON-string query (even when allowRegex is true)", () => {
      let req = {
        query: {
          query: '{"$where":"sleep(5000)"}',
        },
      };

      getPrepareQueryHandler(options)(req, {}, next);

      assertRejected(req);
    });

    it("rejects $where sent as a nested/bracketed object query", () => {
      let req = {
        query: {
          // e.g. ?query[$where]=... parsed by qs into an object
          query: { $where: "return true" },
        },
      };

      getPrepareQueryHandler(options)(req, {}, next);

      assertRejected(req);
    });

    it("rejects $function nested inside $expr", () => {
      let req = {
        query: {
          query:
            '{"$expr":{"$function":{"body":"function(){return true}","args":[],"lang":"js"}}}',
        },
      };

      getPrepareQueryHandler(options)(req, {}, next);

      assertRejected(req);
    });

    it("rejects $accumulator anywhere in the query", () => {
      let req = {
        query: {
          query: '{"foo":{"$accumulator":{}}}',
        },
      };

      getPrepareQueryHandler(options)(req, {}, next);

      assertRejected(req);
    });

    it("rejects $where inside populate.match", () => {
      let req = {
        query: {
          populate: {
            path: "foo",
            match: { $where: "return true" },
          },
        },
      };

      getPrepareQueryHandler(options)(req, {}, next);

      assertRejected(req);
    });

    it("enforces allowRegex:false against a nested/bracketed object query (bypass fix)", () => {
      let req = {
        query: {
          query: { foo: { $regex: "bar" } },
        },
      };

      getPrepareQueryHandler({ ...options, allowRegex: false })(req, {}, next);

      assertRejected(req);
    });

    // GHSA-m89w-gwqp-frr8: the aggregation regex operators and $jsonSchema
    // match against a regular expression just as $regex does.
    for (const [name, query] of [
      [
        "$regexMatch inside $expr",
        { $expr: { $regexMatch: { input: "$foo", regex: "^b" } } },
      ],
      [
        "$regexFind inside $expr",
        {
          $expr: {
            $ne: [{ $regexFind: { input: "$foo", regex: "^b" } }, null],
          },
        },
      ],
      [
        "$regexFindAll inside $expr",
        {
          $expr: {
            $gt: [
              { $size: { $regexFindAll: { input: "$foo", regex: "^b" } } },
              0,
            ],
          },
        },
      ],
      [
        "$regexMatch nested in $and",
        { $and: [{ $expr: { $regexMatch: { input: "$foo", regex: "^b" } } }] },
      ],
      [
        "$jsonSchema",
        { $jsonSchema: { properties: { foo: { pattern: "^b" } } } },
      ],
    ]) {
      it(`rejects ${name} when allowRegex is false`, () => {
        let req = {
          query: {
            query: JSON.stringify(query),
          },
        };

        getPrepareQueryHandler({ ...options, allowRegex: false })(
          req,
          {},
          next
        );

        assertRejected(req);
      });

      it(`rejects ${name} in populate.match when allowRegex is false`, () => {
        let req = {
          query: {
            populate: JSON.stringify({ path: "foo", match: query }),
          },
        };

        getPrepareQueryHandler({ ...options, allowRegex: false })(
          req,
          {},
          next
        );

        assertRejected(req);
      });

      it(`still allows ${name} when allowRegex is true`, () => {
        let req = {
          query: {
            query: JSON.stringify(query),
          },
        };

        getPrepareQueryHandler(options)(req, {}, next);

        assert.deepEqual(req.erm.query, { query });
        sinon.assert.calledOnce(next);
        sinon.assert.notCalled(options.onError);
      });
    }

    it("still allows $expr without a regex operator when allowRegex is false", () => {
      let req = {
        query: {
          query: '{"$expr":{"$gt":["$foo","$bar"]}}',
        },
      };

      getPrepareQueryHandler({ ...options, allowRegex: false })(req, {}, next);

      assert.deepEqual(req.erm.query, {
        query: { $expr: { $gt: ["$foo", "$bar"] } },
      });
      sinon.assert.calledOnce(next);
      sinon.assert.notCalled(options.onError);
    });

    it("still allows $regex in a nested object query when allowRegex is true", () => {
      let req = {
        query: {
          query: { foo: { $regex: "bar" } },
        },
      };

      getPrepareQueryHandler(options)(req, {}, next);

      assert.deepEqual(req.erm.query, {
        query: { foo: { $regex: "bar" } },
      });
      sinon.assert.calledOnce(next);
      sinon.assert.calledWithExactly(next);
      sinon.assert.notCalled(options.onError);
    });

    it("still allows a benign $expr field comparison", () => {
      let req = {
        query: {
          query: '{"$expr":{"$gt":["$a","$b"]}}',
        },
      };

      getPrepareQueryHandler(options)(req, {}, next);

      assert.deepEqual(req.erm.query, {
        query: { $expr: { $gt: ["$a", "$b"] } },
      });
      sinon.assert.calledOnce(next);
      sinon.assert.calledWithExactly(next);
      sinon.assert.notCalled(options.onError);
    });
  });

  describe("text score", () => {
    const textScore = { $meta: "textScore" };

    function parse(query) {
      const req = { query };

      getPrepareQueryHandler(options)(req, {}, next);

      return req;
    }

    function assertAccepted(req, expected) {
      assert.deepEqual(req.erm.query, expected);
      sinon.assert.calledOnce(next);
      sinon.assert.calledWithExactly(next);
      sinon.assert.notCalled(options.onError);
    }

    function assertRejected() {
      sinon.assert.calledOnce(options.onError);
      assert.equal(
        options.onError.firstCall.args[0].message,
        "invalid_json_query"
      );
      sinon.assert.notCalled(next);
    }

    it("accepts the text score in select", () => {
      const req = parse({
        select: JSON.stringify({ name: 1, score: textScore }),
      });

      assertAccepted(req, { select: { name: 1, score: textScore } });
    });

    it("accepts the text score in sort, next to directions", () => {
      const req = parse({
        sort: JSON.stringify({ score: textScore, name: "desc", age: 1 }),
      });

      assertAccepted(req, {
        sort: { score: textScore, name: "desc", age: 1 },
      });
    });

    it("accepts the text score in a sort that is not a JSON string", () => {
      const req = parse({ sort: { score: { $meta: "textScore" } } });

      assertAccepted(req, { sort: { score: textScore } });
    });

    it("does not select a populated field for the text score alone", () => {
      const req = parse({
        select: JSON.stringify({ score: textScore }),
        populate: "maker",
      });

      assertAccepted(req, {
        select: { score: textScore },
        populate: [{ path: "maker", strictPopulate: false }],
      });
    });

    it("selects a populated field next to a field and the text score", () => {
      const req = parse({
        select: JSON.stringify({ name: 1, score: textScore }),
        populate: "maker",
      });

      assertAccepted(req, {
        select: { name: 1, score: textScore, maker: 1 },
        populate: [{ path: "maker", strictPopulate: false }],
      });
    });

    [
      ["another $meta in select", { select: { key: { $meta: "indexKey" } } }],
      ["another $meta in sort", { sort: { key: { $meta: "indexKey" } } }],
      [
        "a key next to $meta in select",
        { select: { score: { $meta: "textScore", $slice: 1 } } },
      ],
      [
        "a key next to $meta in sort",
        { sort: { score: { $meta: "textScore", name: 1 } } },
      ],
      ["an expression in select", { select: { score: "$secret" } }],
      ["an object in select", { select: { score: { $literal: 1 } } }],
      [
        "the text score in the sort of a populate",
        {
          populate: [
            { path: "maker", options: { sort: { score: textScore } } },
          ],
        },
      ],
    ].forEach(([name, query]) => {
      it(`rejects ${name}`, () => {
        parse(
          Object.fromEntries(
            Object.entries(query).map(([key, value]) => [
              key,
              JSON.stringify(value),
            ])
          )
        );

        assertRejected();
      });
    });
  });
});
