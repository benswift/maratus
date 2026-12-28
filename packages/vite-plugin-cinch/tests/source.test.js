import assert from "node:assert/strict";
import { test } from "node:test";

import { findCulprits, sourceOf } from "../src/blame.js";
import { readMessage } from "../src/compiler.js";
import { describe } from "../src/interface.js";
import { findDefinition, readModule, readSignature, withoutComments } from "../src/source.js";
import { counter } from "./project.js";

test("comments, strings and characters are blanked, and the places stay", () => {
  const text = `a {- b {- "c" -} -- d -} e -- f "g\nh "-- i" '"' j'`;
  const code = withoutComments(text);
  assert.equal(code.length, text.length);
  assert.equal(code.replace(/ +/g, " "), "a e \nh j'");
  assert.equal(code.indexOf("e"), text.indexOf(" e ") + 1);
});

test("a signature gives its parameters and its result, without the effects", () => {
  assert.deepEqual(readSignature(" (across: I32) -> F64 -> [Global, IO] Field"), {
    parameters: [
      { name: "across", type: "I32" },
      { name: null, type: "F64" },
    ],
    result: "Field",
  });
  assert.deepEqual(readSignature("Unit -> [IO]\n  Unit"), { parameters: [], result: "Unit" });
});

test("a module gives its imports, exports, comments and names", () => {
  const module = readModule(counter);
  assert.deepEqual(
    module.imports.map(({ name }) => name),
    ["browser/memory", "browser/memory", "data/machine", "steps/size"],
  );
  assert.deepEqual(module.aliases, new Map([["Counter", "Handle"]]));
  const [create] = module.exports;
  assert.deepEqual(create.docs, [
    "A counter that starts at `first`.",
    "It has room for as many counts as `how-many` says.",
  ]);
  // The names are in the definition, and not beside the export.
  assert.deepEqual(create.signature.parameters, [
    { name: "first", type: "F32" },
    { name: "how-many", type: "I32" },
  ]);
  assert.equal(
    create.place.line,
    counter.split("\n").findIndex((line) => line.startsWith("foreign export")) + 1,
  );
});

test("commented and quoted imports don't count, and conditional ones are marked", () => {
  const { imports, serverOnly } = readModule(`-- import a
{- import b -}
#![meta(server-only)]
#[when(target/os == Linux)]
import c/d (e)
text = "
import f"
import g
import syntax web/html as html
import syntax as s
`);
  assert.deepEqual(
    imports.map(({ name, conditional, place }) => [name, conditional, place.line]),
    [
      ["c/d", true, 5],
      ["g", false, 8],
      ["web/html", false, 9],
      ["syntax", false, 10],
    ],
  );
  assert.deepEqual(serverOnly, { line: 3, column: 1 });
});

test("only types that JavaScript can pass are allowed", () => {
  const exporting =
    (/** @type {string} */ type, more = "") =>
    () =>
      describe(readModule(`${more}foreign export ccall "f" f: ${type}\n`));
  assert.throws(exporting("String -> I32"), /`String` can't cross/);
  assert.throws(exporting("F32Array -> Unit"), /can only be a result/);
  assert.throws(exporting("Loop -> Unit", "type Loop = Loop\n"), /`Loop` can't cross/);
  assert.throws(
    () => describe(readModule('foreign export ccall "dispose" f: I32 -> I32\n')),
    /has a `dispose` already/,
  );
  assert.throws(
    () => describe(readModule('foreign export ccall "a-b" f: I32 -> I32\n')),
    /isn't a name in JavaScript/,
  );
  assert.throws(() => describe(readModule("f: I32\n")), /Nothing here is for JavaScript/);
  assert.deepEqual(
    exporting("Size -> Size", "type Size = Count\ntype Count = I32\n")().handles,
    [],
  );
});

test("the compiler's messages lead to the real file", () => {
  const source = { name: "a/b", file: "/project/a/b.cinch", text: "", module: readModule("") };
  const sources = new Map([["a/b", source]]);
  for (const output of [
    "cinch: 3:7: a problem (in a/b.cinch)",
    "cinch: a/b.cinch: 3:7: a problem",
  ]) {
    const { message, file, place } = readMessage(output, sources);
    assert.deepEqual([message, file, place], ["a problem", source.file, { line: 3, column: 7 }]);
  }
  assert.equal(readMessage("cinch: something else", sources).message, "something else");
});

test("a function that needs the heap is found through the ones that call it", () => {
  const ir = `define i32 @"start"() {
  %a = call i32 @"m/x.go$evk2"()
}
define i32 @"m/x.go$evk2"() {
  call void @cinch_free(i64 0)
}
define i32 @"m/x.unused"() {
  call void @cinch_free(i64 0)
}
declare void @cinch_free(i64)
`;
  assert.deepEqual(findCulprits(ir, ["start"], new Set(["cinch_free"])), [
    { name: "m/x.go$evk2", needs: ["cinch_free"], path: ["start"] },
  ]);
  assert.deepEqual(sourceOf("m/x.go$evk2"), { module: "m/x", name: "go" });
  assert.deepEqual(sourceOf("m/x.go.lam0.app"), { module: "m/x", name: "go" });
  assert.deepEqual(findDefinition("-- go: no\nprim go: I32\n", "go"), { line: 2, column: 6 });
});
