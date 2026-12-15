import assert from "assert";
import sinon from "sinon";
import { getBuildQuery } from "../../dist/buildQuery.js";

describe("buildQuery", () => {
  let query = {
    where: sinon.spy(),
    skip: sinon.spy(),
    limit: sinon.spy(),
    sort: sinon.spy(),
    select: sinon.spy(),
    populate: sinon.spy(),
    distinct: sinon.spy(),
    maxTimeMS: sinon.spy(),
  };

  afterEach(() => {
    for (let key in query) {
      query[key].resetHistory();
    }
  });

  it("does not call any methods and returns a query object", () => {
    return getBuildQuery({})(query).then((result) => {
      for (let key in query) {
        sinon.assert.notCalled(query[key]);
      }

      assert.equal(result, query);
    });
  });

  describe("maxTimeMS", () => {
    it("calls maxTimeMS without query options", () => {
      return getBuildQuery({ maxTimeMS: 500 })(query).then((result) => {
        sinon.assert.calledOnce(query.maxTimeMS);
        sinon.assert.calledWithExactly(query.maxTimeMS, 500);
        assert.equal(result, query);
      });
    });

    it("calls maxTimeMS with query options", () => {
      return getBuildQuery({ maxTimeMS: 500 })(query, { query: "foo" }).then(
        () => {
          sinon.assert.calledOnce(query.maxTimeMS);
          sinon.assert.calledWithExactly(query.maxTimeMS, 500);
        }
      );
    });
  });

  describe("query", () => {
    it("calls where and returns a query object", () => {
      let queryOptions = {
        query: "foo",
      };

      return getBuildQuery({})(query, queryOptions).then((result) => {
        sinon.assert.calledOnce(query.where);
        sinon.assert.calledWithExactly(query.where, queryOptions.query);
        sinon.assert.notCalled(query.skip);
        sinon.assert.notCalled(query.limit);
        sinon.assert.notCalled(query.sort);
        sinon.assert.notCalled(query.select);
        sinon.assert.notCalled(query.populate);
        sinon.assert.notCalled(query.distinct);
        assert.equal(result, query);
      });
    });
  });

  describe("skip", () => {
    it("calls skip and returns a query object", () => {
      let queryOptions = {
        skip: "1",
      };

      return getBuildQuery({})(query, queryOptions).then((result) => {
        sinon.assert.calledOnce(query.skip);
        sinon.assert.calledWithExactly(query.skip, queryOptions.skip);
        sinon.assert.notCalled(query.where);
        sinon.assert.notCalled(query.limit);
        sinon.assert.notCalled(query.sort);
        sinon.assert.notCalled(query.select);
        sinon.assert.notCalled(query.populate);
        sinon.assert.notCalled(query.distinct);
        assert.equal(result, query);
      });
    });
  });

  describe("limit", () => {
    it("calls limit and returns a query object", () => {
      let queryOptions = {
        limit: "1",
      };

      return getBuildQuery({})(query, queryOptions).then((result) => {
        sinon.assert.calledOnce(query.limit);
        sinon.assert.calledWithExactly(query.limit, queryOptions.limit);
        sinon.assert.notCalled(query.where);
        sinon.assert.notCalled(query.skip);
        sinon.assert.notCalled(query.sort);
        sinon.assert.notCalled(query.select);
        sinon.assert.notCalled(query.populate);
        sinon.assert.notCalled(query.distinct);
        assert.equal(result, query);
      });
    });

    it("replaces a negative limit with the limit option", () => {
      let options = {
        limit: 1,
      };

      let queryOptions = {
        limit: -5,
      };

      return getBuildQuery(options)(query, queryOptions).then((result) => {
        sinon.assert.calledOnce(query.limit);
        sinon.assert.calledWithExactly(query.limit, options.limit);
        assert.equal(result, query);
      });
    });

    it("calls limit and returns a query object", () => {
      let options = {
        limit: 1,
      };

      let queryOptions = {
        limit: "2",
      };

      return getBuildQuery(options)(query, queryOptions).then((result) => {
        sinon.assert.calledOnce(query.limit);
        sinon.assert.calledWithExactly(query.limit, options.limit);
        sinon.assert.notCalled(query.where);
        sinon.assert.notCalled(query.skip);
        sinon.assert.notCalled(query.sort);
        sinon.assert.notCalled(query.select);
        sinon.assert.notCalled(query.populate);
        sinon.assert.notCalled(query.distinct);
        assert.equal(result, query);
      });
    });

    it("does not call limit on count endpoint and returns a query object", () => {
      let queryOptions = {
        limit: "2",
      };

      query.op = "countDocuments";

      return getBuildQuery({})(query, queryOptions).then((result) => {
        delete query.op;

        for (let key in query) {
          sinon.assert.notCalled(query[key]);
        }

        assert.equal(result, query);
      });
    });

    it("does not call limit on count endpoint and returns a query object", () => {
      let options = {
        limit: 1,
      };

      let queryOptions = {
        limit: "2",
      };

      query.op = "countDocuments";

      return getBuildQuery(options)(query, queryOptions).then((result) => {
        delete query.op;

        for (let key in query) {
          sinon.assert.notCalled(query[key]);
        }

        assert.equal(result, query);
      });
    });

    it("does not call limit on queries that have a distinct option set and returns the query object", () => {
      let options = {
        limit: 1,
      };

      let queryOptions = {
        distinct: "name",
      };

      return getBuildQuery(options)(query, queryOptions).then((result) => {
        for (let key in query) {
          if (key === "distinct") continue;
          sinon.assert.notCalled(query[key]);
        }
        sinon.assert.called(query.distinct);

        assert.equal(result, query);
      });
    });
  });

  describe("sort", () => {
    it("calls sort and returns a query object", () => {
      let queryOptions = {
        sort: "foo",
      };

      return getBuildQuery({})(query, queryOptions).then((result) => {
        sinon.assert.calledOnce(query.sort);
        sinon.assert.calledWithExactly(query.sort, queryOptions.sort);
        sinon.assert.notCalled(query.where);
        sinon.assert.notCalled(query.skip);
        sinon.assert.notCalled(query.limit);
        sinon.assert.notCalled(query.select);
        sinon.assert.notCalled(query.populate);
        sinon.assert.notCalled(query.distinct);
        assert.equal(result, query);
      });
    });

    it("passes the words for a direction on", () => {
      let queryOptions = {
        sort: { foo: "desc", bar: "ascending" },
      };

      return getBuildQuery({})(query, queryOptions).then(() => {
        sinon.assert.calledOnce(query.sort);
        sinon.assert.calledWithExactly(query.sort, {
          foo: "desc",
          bar: "ascending",
        });
      });
    });

    it("converts the numbers a query string holds as strings", () => {
      let queryOptions = {
        sort: { foo: "-1", bar: "1", baz: -1 },
      };

      return getBuildQuery({})(query, queryOptions).then(() => {
        sinon.assert.calledOnce(query.sort);
        sinon.assert.calledWithExactly(query.sort, {
          foo: -1,
          bar: 1,
          baz: -1,
        });
      });
    });
  });

  describe("select", () => {
    it("accepts an object", () => {
      let queryOptions = {
        select: {
          foo: 1,
          bar: 0,
        },
      };

      return getBuildQuery({})(query, queryOptions).then((result) => {
        sinon.assert.calledOnce(query.select);
        sinon.assert.calledWithExactly(query.select, {
          foo: 1,
          bar: 0,
        });
        sinon.assert.notCalled(query.where);
        sinon.assert.notCalled(query.skip);
        sinon.assert.notCalled(query.limit);
        sinon.assert.notCalled(query.sort);
        sinon.assert.notCalled(query.populate);
        sinon.assert.notCalled(query.distinct);
        assert.equal(result, query);
      });
    });
  });

  describe("populate", () => {
    it("accepts an object wrapped in an array to populate a path", () => {
      let queryOptions = {
        populate: [
          {
            path: "foo.bar",
            select: "baz",
            match: { qux: "quux" },
            options: { sort: "baz" },
          },
        ],
      };

      return getBuildQuery({})(query, queryOptions).then((result) => {
        sinon.assert.calledOnce(query.populate);
        sinon.assert.calledWithExactly(query.populate, [
          {
            path: "foo.bar",
            select: "baz",
            match: { qux: "quux" },
            options: { sort: "baz" },
          },
        ]);
        sinon.assert.notCalled(query.where);
        sinon.assert.notCalled(query.skip);
        sinon.assert.notCalled(query.limit);
        sinon.assert.notCalled(query.select);
        sinon.assert.notCalled(query.sort);
        sinon.assert.notCalled(query.distinct);
        assert.equal(result, query);
      });
    });
  });

  describe("distinct", () => {
    it("calls distinct and returns a query object", () => {
      let queryOptions = {
        distinct: "foo",
      };

      return getBuildQuery({})(query, queryOptions).then((result) => {
        sinon.assert.calledOnce(query.distinct);
        sinon.assert.calledWithExactly(query.distinct, "foo");
        sinon.assert.notCalled(query.where);
        sinon.assert.notCalled(query.skip);
        sinon.assert.notCalled(query.limit);
        sinon.assert.notCalled(query.sort);
        sinon.assert.notCalled(query.populate);
        sinon.assert.notCalled(query.select);
        assert.equal(result, query);
      });
    });
  });
});
