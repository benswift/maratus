// Create small projects outside this repository, to test the plugin in the same way as it's used.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";

import { build, createServer } from "vite";

import cinch from "../src/index.js";

const plugin = fileURLToPath(new URL("..", import.meta.url));

/**
 * @param {Record<string, string>} files the content of each file, by its path in the project
 * @param {{ folders?: string[] }} [options] the options of the plugin
 */
export function project(files, options) {
  // On macOS, the path of the temporary folder contains a symbolic link, and files are identified
  // by their real paths in Vite.
  const root = realpathSync(mkdtempSync(join(tmpdir(), "vite-plugin-cinch-")));
  after(() => rmSync(root, { recursive: true, force: true }));
  const write = (/** @type {Record<string, string>} */ files) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
  };
  mkdirSync(join(root, "node_modules"));
  symlinkSync(plugin, join(root, "node_modules/vite-plugin-cinch"));
  symlinkSync(join(plugin, "node_modules/vite"), join(root, "node_modules/vite"));
  write({ "package.json": '{ "private": true, "type": "module" }', ...files });

  /** @satisfies {import("vite").InlineConfig} */
  const config = { root, configFile: false, logLevel: "silent", plugins: [cinch(options)] };
  return {
    root,
    write,
    build: (/** @type {import("vite").InlineConfig} */ more = {}) => build({ ...config, ...more }),
    serve: async () => {
      const server = await createServer({ ...config, server: { port: 0, host: "127.0.0.1" } });
      after(() => server.close());
      return server.listen();
    },
    /** Load a module in Node, as in a test runner or a server-side renderer. */
    async load(/** @type {string} */ path) {
      const server = await createServer({
        ...config,
        server: { middlewareMode: true, ws: false },
        appType: "custom",
      });
      after(() => server.close());
      return server.ssrLoadModule(path);
    },
  };
}

/** A module with a counter, in memory that remains allocated between calls. */
export const counter = `-- A counter for the tests of the plugin.

import browser/memory (F32Array, Handle, after, read, write)
import browser/memory as memory
import data/machine

import steps/size (step)

type Counter = Handle

-- | A counter that starts at \`first\`.
-- There is space for \`how-many\` counts.
create: (first: F32) -> (how-many: I32) -> [Global, IO] Counter
create first how-many = do
  block <- memory/allocate (wrapping-add-i64 (i32-to-i64 how-many) 1)
  write block first
  memory/to-handle block

-- | Increase the count.
next: (counter: Counter) -> [IO] F32
next counter = do
  let block = memory/from-handle counter
  count <- read block
  write block (add-f32 count step)
  add-f32 count step

numbers: (counter: Counter) -> (how-many: I32) -> F32Array
numbers counter how-many = memory/f32-array (memory/from-handle counter) (i32-to-i64 how-many)

largest: Unit -> U32
largest _ = 4294967295

wide: (n: U64) -> U64
wide n = wrapping-sub-u64 n 1

foreign export ccall "create" create: F32 -> I32 -> [Global, IO] Counter
foreign export ccall "next" next: Counter -> [IO] F32
foreign export ccall "numbers" numbers: Counter -> I32 -> F32Array
foreign export ccall "largest" largest: Unit -> U32
foreign export ccall "wide" wide: U64 -> U64
`;

export const size = (/** @type {string} */ step) => `-- The number that is added in each step.

export step

step: F32
step = ${step}
`;
