// Generate the script of a manual from the code for matching names and types on Cinch's own website,
// and the code for the search field and for the examples from this package.
//
//     node search.mjs CINCH_HOME RESULT.JS
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join } from "node:path";

const [home, result] = process.argv.slice(2);
const matching = readFileSync(join(home, "website/src/lib/hoogle-search.ts"), "utf8");
const own = ["program.js", "search.js", "examples.js"].map((name) => readFileSync(join(import.meta.dirname, "../client", name), "utf8").replace(/^export /gm, ""));
// All of the code is in one script, because modules can't be loaded by a page that was opened from
// a disk.
const alone = stripTypeScriptTypes(matching).replace(/^export /gm, "").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n");
mkdirSync(dirname(result), { recursive: true });
writeFileSync(result, `/* The part of this that matches names and types is website/src/lib/hoogle-search.ts from
   https://github.com/iand675/cinch, under the Apache License 2.0, without its types. */
(() => {
"use strict";
${alone}
${own.join("\n")}
})();
`);
