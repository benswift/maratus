// Compile the examples of each page to WebAssembly, and run them with unchanged values. An example
// with another result than on this computer isn't included in the answer.
//
//     node interactive.mjs ASKED.json MADE.json
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { gzipSync } from "node:zlib";

import { machine } from "../client/program.js";

const [asked, made] = process.argv.slice(2);
const { cinch, root, out, pages } = JSON.parse(readFileSync(asked, "utf8"));
// These tools and the runtime are installed by `upstream/toolchain.sh`.
const tool = (name) => join(cinch, "wasm", name);
const target = "wasm32-unknown-unknown", features = "-mattr=+simd128,+bulk-memory";
const run = promisify(execFile);
mkdirSync(out, { recursive: true });

/** The compressed program for a page, or nothing if it can't be compiled for a browser. */
async function program(name) {
  const file = join(out, basename(name));
  // For some code, the compiler would use all available memory. This limit isn't available on macOS.
  const isPossible = await run("sh", ["-c", 'ulimit -v 16777216 2>/dev/null; exec "$@"', "sh", join(cinch, "seed/target/release/cinch"),
    "emit-ir", "--no-specialise-arguments", "--target", target, `${name}.cinch`, "-o", `${file}.ll`], { cwd: root, maxBuffer: 1e8 })
    .then(() => true, (error) => void (process.env.MANUAL_DEBUG && console.error(String(error.stderr || error))));
  if (!isPossible) return {};
  // With the default limits for inlining, a program is larger by a third or more.
  await run(tool("opt"), ["-O2", "-inline-threshold=50", "-inlinehint-threshold=50", features, `${file}.ll`, "-o", `${file}.bc`]);
  await run(tool("llc"), ["-O2", "-filetype=obj", features, `${file}.bc`, "-o", `${file}.o`]);
  // Functions that don't exist in a browser are imported from the page, which ends the program if
  // one of them is called.
  await run(tool("wasm-ld"), ["--no-entry", "--gc-sections", "--strip-all", "--allow-undefined", "--stack-first",
    "-z", "stack-size=1048576", "--max-memory=33554432", "--wrap=cinch_io_write", "--wrap=cinch_io_read",
    ...["main", "cinch_bytes_len", "cinch_bytes_data", "cinch_bytes_new_uninit"].map((one) => `--export=${one}`),
    `${file}.o`, tool("libcinchruntime.a"), "-o", `${file}.wasm`]);
  const packed = gzipSync(readFileSync(`${file}.wasm`), { level: 9 });
  writeFileSync(`${file}.wasm.gz`, packed);
  return { file: `${file}.wasm.gz`, packed };
}

/** The examples with the right results. In a browser, there is a limit of two seconds for each one. */
async function checked(packed, examples) {
  const { compiled, run } = machine(), module = await compiled(packed), right = [];
  for (const { number, values, text, isHtml } of examples) {
    const begun = performance.now();
    const found = await run(module, number, values).catch((error) => ({ error }));
    const is = !found.error && (isHtml ? found.html : found.text) === text && performance.now() - begun < 1000;
    if (is) right.push({ number, kinds: found.kinds });
    else if (process.env.MANUAL_DEBUG) console.error(number, values, found, text);
  }
  return right;
}

const answers = [], waiting = [...pages.entries()];
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let next; (next = waiting.shift());) {
    const [at, { module, examples }] = next;
    answers[at] = await program(module)
      .then(async ({ file, packed }) => ({ file, examples: file ? await checked(packed, examples) : [] }))
      .catch((error) => ({ why: String(error.stderr || error.message), examples: [] }));
  }
}));
writeFileSync(made, JSON.stringify(answers));
