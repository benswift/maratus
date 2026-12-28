// Finds the comments and the lines of declarations, with the reader that makes the pages of
// Cinch's own library. `cinch doc extract` can't do this yet: it passes over constructors,
// fields, methods and operators, and gives their comments to whatever comes next.
//
//     node comments.mjs LIBRARY-DOCS.MJS MODULES.JSON RESULT.JSON
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const [reader, list, result] = process.argv.slice(2);
const { readDocs } = await import(pathToFileURL(reader));

// The reader knows fields that end with a comma. With one in front of each, it would give the
// comment of a field to the whole type.
const even = (text) => text.replace(/^(\s+)[{,] (?=[a-z][\w'-]*[!?]?\s*:)/gm, "$1  ");

const said = JSON.parse(readFileSync(list, "utf8")).map(({ name, file }) => {
  const { module, declarations, diagnostics } = readDocs(even(readFileSync(file, "utf8")));
  const typed = new Map([...declarations].filter(([key]) => key.startsWith("type:")).map(([key, { line }]) => [key.slice(5), line]));
  // In `data Size = { width: Nat }` on one line, the comment above is about the type alone.
  const same = (key, line) => key.startsWith("member:") && typed.get(key.slice(7, key.lastIndexOf("."))) === line;
  const found = [...declarations].map(([key, { line, doc }]) => ({ key, line, doc: same(key, line) ? undefined : doc }));
  return { name, doc: module, declarations: found, diagnostics };
});
writeFileSync(result, JSON.stringify(said));
