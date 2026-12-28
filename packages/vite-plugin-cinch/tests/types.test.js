import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { counter, project, size } from "./project.js";

const cli = fileURLToPath(new URL("../src/cli.js", import.meta.url));
const tsc = fileURLToPath(new URL("../node_modules/typescript/bin/tsc", import.meta.url));

const types = (/** @type {string[]} */ ...args) =>
  spawnSync(process.execPath, [cli, "types", ...args], { encoding: "utf8" });

test("TypeScript checks the calls from the declarations, without Vite or the compiler", () => {
  const site = project({
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        target: "ES2024",
        module: "ESNext",
        moduleResolution: "bundler",
        types: [],
      },
    }),
    "src/counter.cinch": counter,
    "src/steps/size.cinch": size("0.5"),
    "src/right.ts": `import { load, type Counter } from "./counter.cinch?wasm";
const { instantiate } = await load();
const module = instantiate();
const counter: Counter = module.create(1, 2);
export const total: number = module.next(counter) + module.numbers(counter, 2).view.length;
export const big: bigint = module.wide(3n);
`,
  });
  const check = () =>
    spawnSync(process.execPath, [tsc, "-p", "."], { cwd: site.root, encoding: "utf8" }).stdout;

  assert.match(check(), /Cannot find module '\.\/counter\.cinch\?wasm'/);
  const folder = join(site.root, "src");
  assert.equal(types("--check", folder).status, 1, "a missing file is up to date");
  assert.equal(types(folder).status, 0);
  assert.equal(types("--check", folder).status, 0);
  assert.equal(check(), "");

  const declared = readFileSync(join(folder, "cinch-wasm.d.ts"), "utf8");
  assert.match(declared, /create\(first: number, howMany: number\): Counter;/);
  assert.match(declared, /A counter that starts at `first`\./);

  site.write({
    "src/wrong.ts": `import { load } from "./counter.cinch?wasm";
const module = (await load()).instantiate();
module.next(3);
module.create("1", 2);
module.wide(3);
module.previous();
`,
  });
  const errors = check();
  for (const line of [3, 4, 5, 6]) assert.match(errors, new RegExp(`wrong\\.ts\\(${line},`));

  site.write({ "src/counter.cinch": counter.replaceAll("largest", "highest") });
  assert.match(types("--check", folder).stderr, /out of date/);
});

test("two modules with one name are an error, because TypeScript can't tell them apart", () => {
  const site = project({ "a/same.cinch": counter, "b/same.cinch": counter });
  const { status, stderr } = types(site.root);
  assert.equal(status, 1);
  assert.match(stderr, /has the same name/);
});
