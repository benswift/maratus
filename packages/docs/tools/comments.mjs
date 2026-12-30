// Extract the comments and the line numbers of declarations, with the parser that is also used for
// the documentation of Cinch's standard library. This isn't possible with `cinch doc extract` yet:
// constructors, fields, methods and operators are skipped there, and their comments are assigned to
// the next declaration.
//
//     node comments.mjs LIBRARY-DOCS.MJS MODULES.JSON RESULT.JSON
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const [reader, list, result] = process.argv.slice(2);
const { readDocs } = await import(pathToFileURL(reader));

// Only fields that are followed by a comma are supported in the parser. With a comma before each
// field, the comment of a field would be assigned to the whole type.
const even = (text) => text.replace(/^(\s+)[{,] (?=[a-z][\w'-]*[!?]?\s*:)/gm, "$1  ");

const said = JSON.parse(readFileSync(list, "utf8")).map(({ name, file }) => {
  const { module, declarations, diagnostics } = readDocs(even(readFileSync(file, "utf8")));
  const typed = new Map([...declarations].filter(([key]) => key.startsWith("type:")).map(([key, { line }]) => [key.slice(5), line]));
  // In `data Size = { width: Nat }` on one line, the comment above only refers to the type.
  const same = (key, line) => key.startsWith("member:") && typed.get(key.slice(7, key.lastIndexOf("."))) === line;
  const found = [...declarations].map(([key, { line, doc }]) => ({ key, line, doc: same(key, line) ? undefined : doc }));
  return { name, doc: module, declarations: found, diagnostics };
});
writeFileSync(result, JSON.stringify(said));
