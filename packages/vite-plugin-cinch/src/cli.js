#!/usr/bin/env node
// The functions that don't depend on Vite: declarations for TypeScript, and native tests.

import { spawn } from "node:child_process";
import { existsSync, globSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { mkdtemp, rm } from "node:fs/promises";
import { basename, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

import { findTools, runCinch, stage } from "./compiler.js";
import { declarations } from "./declarations.js";
import { describe, SourceError } from "./interface.js";
import { readModule } from "./source.js";
import { CinchError, readProgram } from "./sources.js";

const help = `Usage:
  vite-plugin-cinch types [--check] [--out FILE] [FOLDER]
      Write TypeScript declarations for the Cinch modules in FOLDER, by default to
      FOLDER/cinch-wasm.d.ts. With --check, only report whether this file is up to date.
  vite-plugin-cinch test [--folder FOLDER]... FILE...
      Build Cinch programs for this machine, and run them. Their imports have to be in the
      same folder or in one of the FOLDERs. A program passes if its exit status is 0.
`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    check: { type: "boolean", default: false },
    out: { type: "string" },
    folder: { type: "string", multiple: true, default: [] },
    help: { type: "boolean", short: "h", default: false },
  },
});
const [command, ...rest] = positionals;

if (values.help || !(command === "types" || (command === "test" && rest.length))) {
  (values.help ? process.stdout : process.stderr).write(help);
  process.exitCode = values.help ? 0 : 2;
} else {
  try {
    process.exitCode = command === "types" ? types(rest[0] ?? ".") : await test(rest);
  } catch (error) {
    process.stderr.write(`${message(error)}\n`);
    process.exitCode = 1;
  }
}

/** @param {unknown} error @param {string} [file] */
function message(error, file) {
  if (!(error instanceof CinchError || error instanceof SourceError)) throw error;
  const found = error instanceof CinchError ? (error.file ?? file) : file;
  const place = error.place ? `:${error.place.line}:${error.place.column}` : "";
  return found ? `${relative(process.cwd(), found)}${place}: ${error.message}` : error.message;
}

/** @param {string} folder */
function types(folder) {
  const skipped = new Set(["node_modules", "dist", "build"]);
  const files = globSync("**/*.cinch", {
    cwd: folder,
    exclude: (name) => skipped.has(basename(name)) || basename(name).startsWith("."),
  })
    .map((file) => ({
      file: join(folder, file),
      module: readModule(readFileSync(join(folder, file), "utf8")),
    }))
    .filter(({ module }) => module.exports.length > 0);

  const problems = files.flatMap(({ file }, i) => {
    const twin = files.slice(0, i).find((other) => basename(other.file) === basename(file));
    return twin
      ? [`${file}: ${twin.file} has the same name, and their imports can't be distinguished in TypeScript.`]
      : [];
  });
  const modules = files.flatMap(({ file, module }) => {
    try {
      return [{ file: basename(file), interface: describe(module) }];
    } catch (error) {
      problems.push(message(error, file));
      return [];
    }
  });
  if (problems.length) {
    process.stderr.write(`${problems.join("\n")}\n`);
    return 1;
  }

  const out = values.out ?? join(folder, "cinch-wasm.d.ts");
  const text = declarations(modules);
  const before = existsSync(out) ? readFileSync(out, "utf8") : null;
  if (values.check && before !== text) {
    process.stderr.write(`${out} is out of date. Run \`vite-plugin-cinch types\`.\n`);
    return 1;
  }
  if (before !== text) writeFileSync(out, text);
  process.stdout.write(`${out}: ${modules.map(({ file }) => file).join(", ") || "no modules"}\n`);
  return 0;
}

/** @param {string[]} files */
async function test(files) {
  const tools = findTools();
  const folder = await mkdtemp(join(tmpdir(), "cinch-test-"));
  /** @param {string} file @param {number} index */
  const one = async (file, index) => {
    const started = performance.now();
    const staged = join(folder, String(index));
    const program = readProgram({
      file: resolve(file),
      folders: values.folder.map((path) => resolve(path)),
      library: tools.library,
      browser: false,
    });
    await stage(program, staged);
    const binary = join(staged, "program");
    await runCinch(
      tools.cinch,
      ["build", "--no-specialise-arguments", `${program.entry.name}.cinch`, "-o", binary],
      staged,
      program.sources,
    );
    const { code, output } = await finish(binary);
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    process.stdout.write(
      `${output}${file}: ${code === 0 ? "passed" : `failed (${code})`}, ${seconds} s\n`,
    );
    return code === 0;
  };
  try {
    const waiting = files.map((file, index) => ({ file, index }));
    /** @type {boolean[]} */
    const results = [];
    const worker = async () => {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        const { file, index } = next;
        results.push(
          await one(file, index).catch((error) => {
            process.stderr.write(`${message(error, file)}\n`);
            return false;
          }),
        );
      }
    };
    await Promise.all(Array.from({ length: Math.min(8, availableParallelism()) }, worker));
    return results.every(Boolean) ? 0 : 1;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** @param {string} binary @returns {Promise<{ code: number | string, output: string }>} */
function finish(binary) {
  return new Promise((done, fail) => {
    const child = spawn(binary, { stdio: ["ignore", "pipe", "pipe"] });
    /** @type {Buffer[]} */
    const output = [];
    child.stdout.on("data", (chunk) => output.push(chunk));
    child.stderr.on("data", (chunk) => output.push(chunk));
    child.on("error", fail);
    child.on("close", (code, signal) =>
      done({ code: code ?? signal ?? "?", output: String(Buffer.concat(output)) }),
    );
  });
}
