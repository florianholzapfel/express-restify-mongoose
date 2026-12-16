import assert from "assert";
import { weedout } from "../../dist/weedout.js";

describe("weedout", () => {
  it("removes root keys", () => {
    const src = {
      foo: "bar",
    };

    weedout(src, "foo");

    assert.equal(src.foo, undefined);
  });

  it("ignores undefined root keys", () => {
    const src = {
      foo: "bar",
    };

    weedout(src, "bar");

    assert.deepEqual(src, {
      foo: "bar",
    });
  });

  it("removes nested keys", () => {
    const src = {
      foo: {
        bar: {
          baz: "42",
        },
      },
    };

    weedout(src, "foo.bar.baz");

    assert.deepEqual(src.foo.bar, {});
  });

  it("ignores undefined nested keys", () => {
    const src = {
      foo: {
        bar: {
          baz: "42",
        },
      },
    };

    weedout(src, "baz.bar.foo");

    assert.deepEqual(src, {
      foo: {
        bar: {
          baz: "42",
        },
      },
    });
  });

  it("removes keys inside object arrays", () => {
    const src = {
      foo: [
        {
          bar: {
            baz: "3.14",
          },
        },
        {
          bar: {
            baz: "pi",
          },
        },
      ],
    };

    weedout(src, "foo.bar.baz");

    src.foo.forEach((foo) => {
      assert.deepEqual(foo.bar, {});
    });
  });

  it("removes keys inside object arrays inside object arrays", () => {
    const src = {
      foo: [
        {
          bar: [
            {
              baz: "to",
            },
            {
              baz: "be",
            },
          ],
        },
        {
          bar: [
            {
              baz: "or",
            },
            {
              baz: "not",
            },
          ],
        },
      ],
    };

    weedout(src, "foo.bar.baz");

    src.foo.forEach((foo) => {
      foo.bar.forEach((bar) => {
        assert.deepEqual(bar, {});
      });
    });
  });

  it("removes keys inside an object array that is not the first key", () => {
    const src = {
      foo: {
        bar: [
          { baz: "to", qux: 1 },
          { baz: "be", qux: 2 },
        ],
      },
    };

    weedout(src, "foo.bar.baz");

    assert.deepEqual(src, {
      foo: {
        bar: [{ qux: 1 }, { qux: 2 }],
      },
    });
  });

  it("removes keys below an object array that is not the first key", () => {
    const src = {
      a: {
        b: {
          c: [{ d: { e: 1, f: 2 } }, { d: { e: 3, f: 4 } }],
        },
      },
    };

    weedout(src, "a.b.c.d.e");

    assert.deepEqual(src, {
      a: {
        b: {
          c: [{ d: { f: 2 } }, { d: { f: 4 } }],
        },
      },
    });
  });

  it("removes keys inside object arrays at different depths", () => {
    const src = {
      foo: [
        {
          bar: {
            baz: [
              { qux: 1, keep: 1 },
              { qux: 2, keep: 2 },
            ],
          },
        },
      ],
    };

    weedout(src, "foo.bar.baz.qux");

    assert.deepEqual(src, {
      foo: [
        {
          bar: {
            baz: [{ keep: 1 }, { keep: 2 }],
          },
        },
      ],
    });
  });

  it("removes keys inside arrays of arrays", () => {
    const src = {
      foo: [[{ bar: 1, keep: 1 }], [{ bar: 2, keep: 2 }]],
    };

    weedout(src, "foo.bar");

    assert.deepEqual(src, {
      foo: [[{ keep: 1 }], [{ keep: 2 }]],
    });
  });

  it("removes an array that is the last key", () => {
    const src = {
      foo: {
        bar: [1, 2],
        baz: 3,
      },
    };

    weedout(src, "foo.bar");

    assert.deepEqual(src, { foo: { baz: 3 } });
  });

  it("ignores values that are not objects on the way", () => {
    const src = {
      foo: "bar",
      list: ["a", null, 1, { length: 2, keep: 1 }],
    };

    weedout(src, "foo.length");
    weedout(src, "list.length");

    assert.deepEqual(src, {
      foo: "bar",
      list: ["a", null, 1, { keep: 1 }],
    });
  });

  it("removes a key of every value of a map", () => {
    const src = {
      prices: { a: { cost: 1, name: "a" }, 0: [{ cost: 2, name: "b" }] },
      hydrated: new Map([["a", { cost: 1, name: "a" }]]),
    };

    weedout(src, "prices.$*.cost");
    weedout(src, "hydrated.$*.cost");

    assert.deepEqual(src, {
      prices: { a: { name: "a" }, 0: [{ name: "b" }] },
      hydrated: new Map([["a", { name: "a" }]]),
    });
  });

  it("removes every value of a map", () => {
    const src = { pins: { a: 1, 0: 2 }, hydrated: new Map([["a", 1]]) };

    weedout(src, "pins.$*");
    weedout(src, "hydrated.$*");

    assert.deepEqual(src, { pins: {}, hydrated: new Map() });
  });
});
