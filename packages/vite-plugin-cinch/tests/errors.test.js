import assert from "node:assert/strict";
import { relative } from "node:path";
import { describe, test } from "node:test";

import { project } from "./project.js";

/** Builds a page with one Cinch module, and gives the error with its place. */
async function failure(/** @type {Record<string, string>} */ files, options = {}) {
  const site = project(
    {
      "index.html": '<script type="module" src="/main.js"></script>',
      "main.js": 'import { load } from "./browser.cinch?wasm";\nload();\n',
      ...files,
    },
    options,
  );
  const error = await site.build().then(
    () => assert.fail("it built"),
    (/** @type {any} */ error) => error,
  );
  const [{ message, loc }] = error.errors ?? [error];
  return { message, place: loc && `${relative(site.root, loc.file)}:${loc.line}` };
}

const start = "-- For a test.\n\nimport data/machine\n";
const exporting = (/** @type {string} */ type) => `\nforeign export ccall "go" go: ${type}\n`;

describe("a mistake has an error with the file and the line", { concurrency: true }, () => {
  test("a type error in an imported module", async () => {
    const { message, place } = await failure({
      "browser.cinch": `${start}import part/one (one)\n\ngo: Unit -> I32\ngo _ = one\n${exporting("Unit -> I32")}`,
      "part/one.cinch": "-- One.\n\nimport data/machine\n\nexport one\n\none: I32\none = True\n",
    });
    assert.equal(place, "part/one.cinch:8");
    assert.match(message, /type mismatch/);
  });

  test("a syntax error", async () => {
    const { place } = await failure({
      "browser.cinch": `${start}\ngo: = 1\n${exporting("Unit -> I32")}`,
    });
    assert.equal(place, "browser.cinch:5");
  });

  test("an import that isn't there", async () => {
    const { message, place } = await failure({
      "browser.cinch": `${start}import part/two (two)\n\ngo: Unit -> I32\ngo _ = two\n${exporting("Unit -> I32")}`,
    });
    assert.equal(place, "browser.cinch:4");
    assert.match(message, /no module `part\/two`/);
  });

  test("a file that hides part of the library", async () => {
    const { message, place } = await failure({
      "browser.cinch": `${start}import data (one)\n\ngo: Unit -> I32\ngo _ = one\n${exporting("Unit -> I32")}`,
      "data.cinch":
        "-- One.\n\nimport data/machine\nimport data/float\n\nexport one\n\none: I32\none = 1\n",
    });
    assert.equal(place, "data.cinch:4");
    assert.match(message, /`data\.cinch` hides the library's folder `data`/);
  });

  test("a name that the compiler keeps for itself", async () => {
    const { message, place } = await failure({
      "main.js": 'import { load } from "./prelude.cinch?wasm";\nload();\n',
      "prelude.cinch": `${start}\ngo: I32 -> I32\ngo n = n\n${exporting("I32 -> I32")}`,
    });
    assert.match(place, /^prelude\.cinch:/);
    assert.match(message, /prelude is the reserved/);
  });

  test("a module that's only for servers", async () => {
    const { message, place } = await failure(
      {
        "browser.cinch": `${start}import pages/home (title)\n\ngo: Unit -> I32\ngo _ = title\n${exporting("Unit -> I32")}`,
        "shared/pages/home.cinch":
          "-- A page.\n\nimport secrets (key)\n\nexport title\n\ntitle = key\n",
        "shared/secrets.cinch": "-- Keys.\n#![meta(server-only)]\n\nexport key\n\nkey = 1\n",
      },
      { folders: ["shared"] },
    );
    assert.equal(place, "shared/pages/home.cinch:3");
    assert.match(message, /`secrets` is only for servers/);
    assert.match(message, /browser → pages\/home → secrets/);
  });

  test("a part of the library that needs a server", async () => {
    const { message, place } = await failure({
      "browser.cinch": `${start}import effect/file as file\n\ngo: Unit -> I32\ngo _ = 1\n${exporting("Unit -> I32")}`,
    });
    assert.equal(place, "browser.cinch:4");
    assert.match(message, /`effect\/file` works with files/);
  });

  test("a C function", async () => {
    const { message, place } = await failure({
      "browser.cinch": `${start}\nforeign import ccall "getpid" process-id: I32 -> [IO] I32\n\ngo: I32 -> [IO] I32\ngo n = process-id n\n${exporting("I32 -> [IO] I32")}`,
    });
    assert.equal(place, "browser.cinch:5");
    assert.match(message, /`getpid` is a C function/);
  });

  test("a function that needs the heap", async () => {
    const { message, place } = await failure({
      "browser.cinch": `${start}import part/list (total)\n\ngo: I32 -> I32\ngo n = total n\n${exporting("I32 -> I32")}`,
      "part/list.cinch": `-- Adds.

import data/machine

export total

total: I32 -> I32
total n = add-all (upto n n) 0

upto: I32 -> I32 -> List I32
upto n count = if n == 0 then Nil else Cons n (Cons count Nil)

add-all: List I32 -> I32 -> I32
add-all numbers sum = case numbers of
  Nil -> sum
  Cons first rest -> add-all rest (wrapping-add-i32 sum first)
`,
    });
    assert.match(message, /reserve 256 MB/);
    assert.match(message, /part\/list\.cinch:\d+: `\w+` needs the heap/);
    assert.match(place, /^part\/list\.cinch:/);
  });

  test("a library function that needs the heap", async () => {
    const { message, place } = await failure({
      "browser.cinch": `${start}import data/float\n\ngo: F64 -> F64\ngo x = pow-f64 x 1.5\n${exporting("F64 -> F64")}`,
    });
    assert.equal(place, "browser.cinch:6");
    assert.match(message, /`go` needs the heap, through `[\w-]+` from `data\/float`/);
  });

  test("a type that can't cross", async () => {
    const { message, place } = await failure({
      "browser.cinch": `${start}\ngo: String -> I32\ngo _ = 1\n${exporting("String -> I32")}`,
    });
    assert.equal(place, "browser.cinch:8");
    assert.match(message, /`String` can't cross/);
  });
});
