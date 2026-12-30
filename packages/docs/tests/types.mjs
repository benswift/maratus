// Generate the manuals of real packages, and compare the types in the search index with those on
// Cinch's own website.
//
//     node tests/types.mjs PROGRAM PACKAGE...
import { execFileSync } from "node:child_process";
import { globSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [program, ...packages] = process.argv.slice(2).map((name) => resolve(name));
const { pretty_scheme } = await import(pathToFileURL(join(process.env.CINCH_HOME, "website/scripts/cinch-type-format.mjs")));
const folder = mkdtempSync(join(tmpdir(), "types-"));
process.once("exit", () => rmSync(folder, { recursive: true, force: true }));

// In a manual, there is no `forall` at the start of a type if the variables are in the order of
// their first use. Any other order is relevant for calls in which the types are passed explicitly.
const withoutPlainForall = (type) => {
  const [start, names] = /^forall((?: [a-z][\w'-]*)+)\. /.exec(type) ?? [];
  if (!start) return type;
  const body = type.slice(start.length), variables = names.trim().split(" ");
  const used = new Set(body.match(/[A-Za-z_][\w'-]*/g).filter((word) => variables.includes(word)));
  return [...used].join(" ") === variables.join(" ") ? body : type;
};

let failed = 0;
for (const [at, source] of packages.entries()) {
  const data = join(folder, `${at}`), manual = join(folder, `${at}-manual`);
  execFileSync(program, ["read", source, "--out", data]);
  execFileSync(program, ["pages", data, "--out", manual]);
  const { entries } = new Function(`${readFileSync(join(manual, "search-index.js"), "utf8")}; return manualIndex;`)();
  const byName = new Map(entries.filter(({ k }) => k === "v").map((one) => [`${one.m} ${one.n}`, one]));

  let same = 0;
  const different = [];
  for (const file of globSync("modules/**/*.cinchdoc", { cwd: data })) {
    const { module, declarations } = JSON.parse(readFileSync(join(data, file), "utf8"));
    for (const { kind, name, scheme } of declarations) {
      if (kind !== "value") continue;
      const entry = byName.get(`${module} ${name}`);
      // If a name is re-exported, the entry belongs to the other module.
      if (!entry) continue;
      const wanted = withoutPlainForall(pretty_scheme(scheme)), found = entry.s.slice(entry.s.indexOf(": ") + 2);
      if (found === wanted) same++;
      else different.push(`${module}.${name}\n  is        ${found}\n  should be ${wanted}\n  from      ${scheme}`);
    }
  }
  const { name } = JSON.parse(readFileSync(join(data, "package.json"), "utf8"));
  const passed = same > 0 && !different.length;
  if (!passed) failed++;
  console.log(`${passed ? "ok  " : "FAIL"} ${name}: ${same} types are the same as on the website of Cinch, and ${different.length} are different`);
  if (different.length) console.log(different.slice(0, 12).join("\n"));
}
process.exit(failed ? 1 : 0);
