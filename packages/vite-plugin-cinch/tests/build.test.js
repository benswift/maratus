import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { readBinary } from "../src/wasm.js";
import { counter, project, size } from "./project.js";

const files = {
  "index.html": '<script type="module" src="/src/main.js"></script>',
  "src/main.js": `import { load } from "./count/counter.cinch?wasm";
const { instantiate } = await load();
const counter = instantiate();
document.title = String(counter.next(counter.create(1, 1)));
`,
  "src/count/counter.cinch": counter,
  "src/count/steps/size.cinch": size("0.5"),
};

test("a build has the module as a hashed asset, and nothing of the source", async () => {
  const site = project(files);
  await site.build();
  const assets = readdirSync(join(site.root, "dist/assets"));
  const [wasm] = assets.filter((name) => /^counter-[\w-]{8}\.wasm$/.test(name));
  assert.ok(wasm, `no hashed asset in ${assets}`);
  const binary = readFileSync(join(site.root, "dist/assets", wasm));
  assert.deepEqual(readBinary(binary).imports, []);
  assert.ok(!binary.includes("steps/size"), "the binary has names in it");

  const [script] = assets.filter((name) => name.endsWith(".js"));
  const text = readFileSync(join(site.root, "dist/assets", script), "utf8");
  assert.match(text, new RegExp(`/assets/${wasm.replaceAll(".", "\\.")}`));
  assert.ok(
    !text.includes(site.root) && !text.includes("wrapping-add"),
    "the script has the source in it",
  );

  // Another base, and the same module: the cache has it.
  const started = performance.now();
  await site.build({ base: "/elsewhere/", build: { outDir: "dist2" } });
  assert.ok(performance.now() - started < 2000, "it compiled again");
  const again = readdirSync(join(site.root, "dist2/assets"));
  assert.ok(again.includes(wasm));

  site.write({ "src/count/steps/size.cinch": size("0.25") });
  await site.build();
  const changed = readdirSync(join(site.root, "dist/assets")).filter((name) =>
    name.endsWith(".wasm"),
  );
  assert.notDeepEqual(changed, [wasm], "an edit to an import didn't change the hash");
});

test("instances have a memory each, survive growth and can be disposed of", async () => {
  const site = project(files);
  const { load } = await site.load("/src/count/counter.cinch?wasm");
  assert.equal(load(), load(), "it's compiled once");
  const { instantiate } = await load();
  const [one, other] = [instantiate(), instantiate()];

  const counter = one.create(1, 4);
  other.create(10, 4);
  assert.equal(one.next(counter), 1.5);
  assert.equal(other.next(other.create(10, 4)), 10.5);

  const numbers = one.numbers(counter, 3);
  const before = numbers.view;
  assert.deepEqual([...before], [1.5, 0, 0]);
  before[2] = 7;
  assert.equal(numbers.view, before, "the view is kept while the memory stays where it is");

  // More than a page, so the memory has to grow.
  one.create(5, 100_000);
  assert.equal(before.length, 0, "the memory didn't grow, so this test shows nothing");
  assert.deepEqual([...numbers.view], [1.5, 0, 7]);
  assert.equal(one.next(counter), 2);

  assert.equal(one.largest(), 4294967295);
  assert.equal(one.wide(0n), 2n ** 64n - 1n);

  one.dispose();
  assert.throws(() => one.next(counter), /counter\.cinch was disposed/);
  assert.throws(() => numbers.view, /counter\.cinch was disposed/);
  one.dispose();
  assert.equal(other.next(other.create(10, 4)), 10.5, "the other instance still works");
});
