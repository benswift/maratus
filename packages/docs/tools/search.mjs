// Puts the search of a manual together: the matching of names and types from Cinch's own
// website, and the search field from here.
//
//     node search.mjs CINCH_HOME RESULT.JS
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join } from "node:path";

const [home, result] = process.argv.slice(2);
const matching = readFileSync(join(home, "website/src/lib/hoogle-search.ts"), "utf8");
const field = readFileSync(join(import.meta.dirname, "../client/search.js"), "utf8");
// A page that somebody opens from a disk can't load modules, so all of it is one script.
const alone = stripTypeScriptTypes(matching).replace(/^export /gm, "").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n");
mkdirSync(dirname(result), { recursive: true });
writeFileSync(result, `/* The part of this that matches names and types is website/src/lib/hoogle-search.ts from
   https://github.com/iand675/cinch, under the Apache License 2.0, without its types. */
(() => {
"use strict";
${alone}
${field}
})();
`);
