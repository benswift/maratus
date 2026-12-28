// Keeps what a manual needs of the interface files that the compiler wrote, in place. Two
// thirds of them are the insides of functions, and those can be nested thousands of times.
//
//     node types.mjs FOLDER
import { globSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const wanted = [
  "types", "type_aliases", "signatures", "values", "instances", "fixities",
  // A manual only counts these.
  "contracts", "open_variants", "meta_rules", "meta_schemas", "units",
];
const [folder] = process.argv.slice(2);
for (const name of globSync("**/*.cinchif", { cwd: folder })) {
  const file = join(folder, name);
  const { exports } = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ exports: Object.fromEntries(wanted.filter((part) => part in exports).map((part) => [part, exports[part]])) }));
}
