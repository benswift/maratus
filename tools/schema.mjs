// Write a Cinch module from a project's migrations and statements. schema.sh calls this with a
// new PostgreSQL server at hand:
//
//     node schema.mjs CHECKER [--check]
//
// It runs the migrations of both databases, compares what they make, and checks the project's
// own statements on both. The module is src/schema.cinch, or another schema.cinch below src if
// this has written it before. With --check it writes nothing, and fails if the module isn't what
// it would write.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { moduleOf, pascal } from "./schema-module.mjs";
import { usesIn } from "./schema-uses.mjs";

const [checker, mode] = process.argv.slice(2);
const problems = [];
const wrong = (what) => problems.push(what);

function finish() {
  if (problems.length === 0) return;
  for (const one of problems) console.error(one);
  process.exit(1);
}

// Run a program, and end with what it says if it fails.
function run(program, args, input) {
  try {
    return execFileSync(program, args, {
      input,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch (failed) {
    console.error((failed.stderr || failed.message).trim());
    process.exit(1);
  }
}

const socket = dirname(process.env.POSTGRES_SOCKET);
const psql = (args, input) =>
  run(
    join(process.env.POSTGRES_BIN, "psql"),
    [
      "-X",
      "-q",
      "-A",
      "-t",
      "-v",
      "ON_ERROR_STOP=1",
      "-h",
      socket,
      "-U",
      "admin",
      "-d",
      "postgres",
      ...args,
    ],
    input,
  );

const migrations = (engine) => {
  const folder = join("migrations", engine);
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => join(folder, name));
};
const files = { sqlite: migrations("sqlite"), postgres: migrations("postgres") };
if (files.sqlite.length === 0 || files.postgres.length === 0) {
  console.error("There have to be migrations in migrations/sqlite and in migrations/postgres.");
  process.exit(1);
}

const modules = (existsSync("src") ? readdirSync("src", { recursive: true }) : [])
  .map((name) => join("src", name))
  .filter((name) => basename(name) === "schema.cinch");
const written = modules.filter((name) =>
  readFileSync(name, "utf8").split("\n", 2).join("").includes("`cinchweb schema`"),
);
const output = written[0] ?? "src/schema.cinch";
if (written.length > 1)
  wrong(`${written.join(" and ")} are both from this command. Delete one of them`);
if (written.length === 0 && modules.includes(output))
  wrong(`${output} isn't from this command, which would replace it. Give it another name`);
finish();

// PostgreSQL says what each column is

for (const file of files.postgres) psql(["-1", "-f", file]);

const catalog = JSON.parse(
  psql([
    "-c",
    `
  SELECT json_build_object(
    'columns', (SELECT coalesce(json_agg(c ORDER BY c.at), '[]') FROM (
      SELECT t.relname AS table_name, a.attnum AS at, a.attname AS column_name,
        format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS is_nullable,
        a.atthasdef OR a.attidentity <> '' AS has_default
      FROM pg_attribute a JOIN pg_class t ON t.oid = a.attrelid
      WHERE t.relnamespace = 'public'::regnamespace AND t.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped) c),
    'constraints', (SELECT coalesce(json_agg(c ORDER BY c.name), '[]') FROM (
      SELECT c.conname AS name, t.relname AS table_name, c.contype AS kind, pg_get_constraintdef(c.oid) AS definition,
        f.relname AS refers_to, c.confdeltype AS on_delete,
        (SELECT coalesce(json_agg(a.attname ORDER BY k.n), '[]') FROM unnest(c.conkey) WITH ORDINALITY k (num, n)
          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.num) AS columns
      FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid LEFT JOIN pg_class f ON f.oid = c.confrelid
      WHERE t.relnamespace = 'public'::regnamespace) c),
    'indexes', (SELECT coalesce(json_agg(i ORDER BY i.name), '[]') FROM (
      SELECT x.relname AS name, t.relname AS table_name, pg_get_indexdef(i.indexrelid) AS definition
      FROM pg_index i JOIN pg_class x ON x.oid = i.indexrelid JOIN pg_class t ON t.oid = i.indrelid
      WHERE t.relnamespace = 'public'::regnamespace AND i.indisunique) i))`,
  ]),
);

const kinds = {
  bigint: "whole",
  text: "words",
  boolean: "flag",
  date: "day",
  "timestamp with time zone": "moment",
};
const usable = "Use bigint, text, boolean, date or timestamptz";
const named = (row) => `${row.table_name}.${row.column_name}`;

for (const column of catalog.columns) {
  column.kind = kinds[column.type];
  if (!column.kind) wrong(`migrations/postgres: ${named(column)} is ${column.type}. ${usable}`);
}

// The texts of a check such as `state IN ('draft', 'published')`
const options = new Map();
for (const check of catalog.constraints.filter(
  (one) => one.kind === "c" && one.columns.length === 1,
)) {
  const found = check.definition.match(/^CHECK \(\((\w+) = ANY \(ARRAY\[(.*)\]\)\)\)$/);
  if (found)
    options.set(
      `${check.table_name}.${check.columns[0]}`,
      [...found[2].matchAll(/'((?:[^']|'')*)'::text/g)].map((one) => one[1].replaceAll("''", "'")),
    );
}
finish();

// The comments above the tables and columns in a file of migrations, by their names.
function commentsIn(sql) {
  const found = new Map();
  let above = [];
  let table;
  for (const line of sql.split("\n")) {
    const comment = /^\s*-- ?(.*)$/.exec(line);
    if (comment) {
      above.push(comment[1].trimEnd());
      continue;
    }
    const made = /^\s*CREATE TABLE (?:IF NOT EXISTS )?"?(\w+)/i.exec(line);
    const added = /^\s*ALTER TABLE "?(\w+)"? ADD (?:COLUMN )?"?(\w+)/i.exec(line);
    if (made) table = made[1];
    const column = !made && table && /^\s+"?(\w+)/.exec(line);
    const name = made
      ? table
      : added
        ? `${added[1]}.${added[2]}`
        : column && `${table}.${column[1]}`;
    if (name && above.length) found.set(name, above);
    if (/^\s*\)|;\s*$/.test(line)) table = undefined;
    above = [];
  }
  return found;
}

// Which table the number in a column is an id of
const parentOf = new Map();
for (const key of catalog.constraints.filter((one) => one.columns.length === 1)) {
  const name = `${key.table_name}.${key.columns[0]}`;
  if (key.kind === "p" && key.columns[0] === "id") parentOf.set(name, key.table_name);
  if (key.kind === "f" && /\(id\)/.test(key.definition)) parentOf.set(name, key.refers_to);
}

// SQLite, whose checker also looks at the statements

// Names in the module. A type can't have one of Cinch's own, or hide one that most modules use.
const taken = new Set([
  "Array",
  "Bool",
  "Bytes",
  "Char",
  "Code",
  "F32",
  "F64",
  "I8",
  "I16",
  "I32",
  "I64",
  "Int",
  "Later",
  "Lazy",
  "List",
  "Managed",
  "Mut",
  "Name",
  "Nat",
  "Option",
  "Owned",
  "Query",
  "Ref",
  "Result",
  "Rule",
  "Secret",
  "Sigma",
  "String",
  "Symbol",
  "Syntax",
  "Tensor",
  "Thunk",
  "U8",
  "U16",
  "U32",
  "U64",
  "Unit",
]);
const tagOf = (name) => (taken.has(name) ? `${name}Table` : name);
// The checker puts `-col` after a word of Cinch, as in `type-col`.
const valueOf = (table) =>
  /col$/i.test(table.table_name) ? table.value_name : table.value_name.replace(/-col$/, "-columns");
const keywords = new Set([
  "as",
  "case",
  "catch",
  "class",
  "component",
  "contract",
  "data",
  "do",
  "effect",
  "else",
  "export",
  "extend",
  "fact",
  "foreign",
  "forget",
  "generate",
  "handle",
  "handler",
  "if",
  "import",
  "in",
  "instance",
  "law",
  "let",
  "macro",
  "meta",
  "module",
  "of",
  "opaque",
  "own",
  "prim",
  "proof",
  "record",
  "refine",
  "resolve",
  "resume",
  "return",
  "rewrite",
  "signature",
  "snapshot",
  "spec",
  "stage",
  "target",
  "then",
  "to",
  "try",
  "type",
  "upgrade",
  "using",
  "when",
  "where",
  "with",
]);
// 'not found' is `not-found`. What can't be a name has that of its column in front, as in
// `year2026` or `kind-case`, and a text without a letter or a digit has its place in the list.
const nameOf = (label, at, field) => {
  const name = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-(?=\d|$)/g, "");
  if (/^\d|^$/.test(name)) return field + (name || at + 1);
  return keywords.has(name) ? `${field}-${name}` : name;
};
const tables = [...new Set(catalog.columns.map((column) => column.table_name))];
const scratch = mkdtempSync(join(tmpdir(), "cinchweb-schema."));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));

// The checker follows a type from a column to the parameters and results of a statement. So it
// gets one for each column that holds more than a plain number or text.
const typed = (column) => {
  const parent = parentOf.get(named(column));
  if (parent) return `IdOf${pascal(parent)}`;
  return { day: "Date", moment: "Moment" }[column.kind];
};
const header = [
  ...tables.map((table) => `-- table: ${table}`),
  ...catalog.columns.filter(typed).map((column) => `-- type: ${named(column)} ${typed(column)}`),
  ...[...options.keys()].map((name) => `-- enum: ${name} ${pascal(name.replace(".", "_"))}`),
  "-- function: may_see(id ANY) INTEGER",
];
const own = existsSync("statements.sql") ? readFileSync("statements.sql", "utf8") : "";
writeFileSync(join(scratch, "header.sql"), header.join("\n") + "\n");
writeFileSync(join(scratch, "statements.sql"), own);
const made = join(scratch, "sqlite.json");
const notStrict = (table) =>
  wrong(
    `migrations/sqlite: ${table} isn't STRICT, so SQLite would also take a text for a number. End its CREATE TABLE with ") STRICT;"`,
  );
try {
  execFileSync(
    checker,
    [
      made,
      "--schema",
      ...files.sqlite,
      "--migrations",
      ...files.sqlite,
      "--statements",
      join(scratch, "header.sql"),
      join(scratch, "statements.sql"),
    ],
    { stdio: "pipe", encoding: "utf8" },
  );
} catch (failed) {
  // The checker wants to be told what such a table holds, and a project here can't do that.
  const loose = failed.stderr.matchAll(/"(\w+)" isn't a STRICT table|because (\w+) isn't STRICT/g);
  for (const table of new Set([...loose].map(([, one, other]) => one ?? other))) notStrict(table);
  finish();
  console.error(
    failed.stderr
      .replaceAll(join(scratch, "statements.sql"), "statements.sql")
      .replaceAll(join(scratch, "header.sql"), "migrations/sqlite")
      .trim(),
  );
  process.exit(1);
}
const sqlite = JSON.parse(readFileSync(made, "utf8"));

// Both have to make the same tables

const kindOf = (fact) =>
  ({ Bool: "flag", Date: "day", Moment: "moment" })[fact.type_name] ??
  { INTEGER: "whole", TEXT: "words" }[fact.holds];
// What the compiler makes of it: the kind, or an id of a table, or one of the options of a column
const madeOf = (fact) => {
  const parent = /^IdOf(.*)$/.exec(fact.type_name);
  if (parent) return { kind: "id", of: tagOf(parent[1]) };
  if (fact.type_name && kindOf(fact) === "words") return { kind: "choice", of: fact.type_name };
  return { kind: kindOf(fact) };
};
const theirs = new Map(catalog.columns.map((column) => [named(column), column]));
const onSqlite = new Map(
  sqlite.SqliteTableFact.filter(
    (table) => table.kind !== "view" && !table.table_name.startsWith("sqlite_"),
  ).map((table) => [table.table_name, table]),
);
for (const [name, { kind, is_strict }] of onSqlite)
  if (kind === "table" && !is_strict) notStrict(name);
const ours = sqlite.SqliteColumnFact.filter((column) => onSqlite.has(column.table_name));
for (const column of ours) {
  const other = theirs.get(named(column));
  if (!other) {
    wrong(`migrations/postgres: there's no ${named(column)}, which SQLite has`);
    continue;
  }
  const kind = kindOf(column);
  if (kind !== other.kind)
    wrong(
      `${named(column)} is ${other.type} on PostgreSQL, and ${column.declared_type || column.holds} on SQLite${other.kind === "flag" ? ", which needs a CHECK that it is 0 or 1" : ""}`,
    );
  if (column.is_nullable !== other.is_nullable)
    wrong(`${named(column)} can be NULL only on ${other.is_nullable ? "PostgreSQL" : "SQLite"}`);
  if ((column.has_default || column.numbers_rows) !== other.has_default)
    wrong(`${named(column)} has a default only on ${other.has_default ? "PostgreSQL" : "SQLite"}`);
}
for (const name of theirs.keys())
  if (!ours.some((column) => named(column) === name))
    wrong(`migrations/sqlite: there's no ${name}, which PostgreSQL has`);

const actions = { a: "NO ACTION", r: "RESTRICT", c: "CASCADE", n: "SET NULL", d: "SET DEFAULT" };
const references = new Map(
  catalog.constraints
    .filter((one) => one.kind === "f")
    .map((one) => [`${one.table_name}.${one.columns.join(",")}`, one]),
);
const keys = Object.values(
  Object.groupBy(sqlite.SqliteForeignKeyFact, (key) => `${key.table_name} ${key.key_number}`),
).map((parts) => ({
  ...parts[0],
  columns: parts.sort((a, b) => a.ordinal - b.ordinal).map((part) => part.column_name),
}));
for (const key of keys) {
  const name = `${key.table_name}.${key.columns.join(",")}`;
  const other = references.get(name);
  references.delete(name);
  if (!other || other.refers_to !== key.parent_table)
    wrong(
      `${name} refers to ${key.parent_table} on SQLite, and to ${other?.refers_to ?? "nothing"} on PostgreSQL`,
    );
  else if (actions[other.on_delete] !== key.on_delete)
    wrong(
      `${name} has ON DELETE ${key.on_delete} on SQLite, and ${actions[other.on_delete]} on PostgreSQL`,
    );
}
for (const [name, key] of references)
  wrong(`${name} refers to ${key.refers_to} on PostgreSQL, and to nothing on SQLite`);

// The names of what a table doesn't allow, which a program gets when a write fails
const uniques = catalog.indexes.map((index) => {
  const inside = index.definition.slice(index.definition.indexOf(" USING "));
  return {
    ...index,
    columns: ours
      .filter(
        (column) =>
          column.table_name === index.table_name &&
          new RegExp(`\\b${column.column_name}\\b`).test(inside),
      )
      .map((column) => column.column_name),
  };
});
const uniqueOnSqlite = sqlite.SqliteIndexFact.filter((index) => index.is_unique);
for (const index of uniques) {
  if (/_pkey$/.test(index.name)) continue;
  const parts = uniqueOnSqlite
    .filter((one) => one.table_name === index.table_name)
    .map((one) => [
      one.index_name,
      sqlite.SqliteIndexColumnFact.filter((part) => part.index_name === one.index_name)
        .map((part) => part.column_name)
        .join(","),
    ]);
  if (!parts.some(([name, columns]) => name === index.name || columns === index.columns.join(",")))
    wrong(
      `migrations/sqlite: nothing makes the same rows unique as ${index.name}, which PostgreSQL has`,
    );
}
const checks = catalog.constraints.filter((one) => one.kind === "c");
for (const check of checks) {
  if (
    !new RegExp(`CONSTRAINT\\s+${check.name}\\b`, "i").test(
      onSqlite.get(check.table_name)?.sql ?? "",
    )
  )
    wrong(
      `migrations/sqlite: ${check.table_name} has no CONSTRAINT ${check.name}, which PostgreSQL has`,
    );
}
for (const [name, labels] of options) {
  const type = sqlite.SqliteEnumFact.find((one) => named(one) === name)?.type_name;
  const found = sqlite.SqliteEnumValueFact.filter((one) => one.type_name === type).map(
    (one) => one.label,
  );
  if (found.join("\n") !== labels.join("\n"))
    wrong(`${name} can be ${found.join(", ")} on SQLite, and ${labels.join(", ")} on PostgreSQL`);
}
finish();

// The project's own statements

const typeOf = {
  whole: "bigint",
  words: "text",
  flag: "boolean",
  day: "date",
  moment: "timestamp with time zone",
};

// The parts of a statement: its text, the places of its parameters, and those of `may_see`.
function parts(sql, parameters) {
  const found = [];
  let text = "";
  const add = (part) => {
    if (text) found.push({ part: "text", text, alias: "", at: 0 });
    text = "";
    if (part) found.push(part);
  };
  const token =
    /'(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\n]*|\/\*[^]*?\*\/|::|:[a-z_]\w*|\bmay_see\s*\(\s*(?:(\w+)\.)?id\s*\)|[^]/gi;
  for (const [word, alias] of sql.matchAll(token)) {
    if (word.startsWith("--") || word.startsWith("/*")) text += " ";
    else if (/^may_see/i.test(word)) add({ part: "seen", text: "", alias: alias ?? "", at: 0 });
    else if (/^:[a-z_]/i.test(word))
      add({
        part: "given",
        text: "",
        alias: "",
        at: parameters.findIndex((one) => one.sql_name === word),
      });
    else text += word;
  }
  add();
  return found;
}

// `-- open: account` above a statement says that anybody may see all of a table there. The other
// comments there are for the module.
const open = new Map();
const above = new Map();
for (const [, before, name] of own.matchAll(/((?:^--.*\n)*)^-- name: (\S+)/gm)) {
  above.set(
    name,
    before
      .split("\n")
      .filter((line) => line && !line.startsWith("-- open:"))
      .map((line) => line.replace(/^-- ?/, "").trimEnd()),
  );
  open.set(
    name,
    [...before.matchAll(/^-- open: (.*)$/gm)].flatMap((one) =>
      one[1].split(",").map((table) => table.trim()),
    ),
  );
}
for (const [, name, after] of own.matchAll(/^-- name: (\S+)\n((?:--.*\n)*)/gm)) {
  open
    .get(name)
    ?.push(
      ...[...after.matchAll(/^-- open: (.*)$/gm)].flatMap((one) =>
        one[1].split(",").map((table) => table.trim()),
      ),
    );
}

const statements = sqlite.SqliteStatementFact.map((statement) => {
  const mine = (facts) =>
    facts
      .filter((one) => one.statement_name === statement.statement_name)
      .sort((a, b) => a.ordinal - b.ordinal);
  const parameters = mine(sqlite.SqliteParameterFact);
  return {
    ...statement,
    parameters,
    results: mine(sqlite.SqliteResultFact),
    pieces: parts(statement.sql, parameters),
  };
});
const policiesIn = (statement) => statement.pieces.filter((one) => one.part === "seen");
const asWritten = (policy) => `may_see(${policy.alias && `${policy.alias}.`}id)`;

// PostgreSQL gets each statement twice: as a prepared one, which has the types of its results,
// and as the body of a function, which has its tree. Each `may_see` in it has a number there.
function onPostgres() {
  const most = Math.max(...statements.map((statement) => policiesIn(statement).length));
  const marks = Array.from(
    { length: most },
    (_, number) =>
      `CREATE FUNCTION may_see_${number}(anyelement) RETURNS boolean LANGUAGE sql AS 'SELECT true';`,
  );
  const asked = statements.map((statement, number) => {
    const policies = policiesIn(statement);
    const text = statement.pieces
      .map((one) => {
        if (one.part === "text") return one.text;
        return one.part === "given"
          ? `$${one.at + 1}`
          : asWritten(one).replace("may_see", `may_see_${policies.indexOf(one)}`);
      })
      .join("");
    const types = statement.parameters.map((one) => typeOf[kindOf(one)]).join(", ");
    return `\\echo -- ${statement.statement_name}
PREPARE statement_${number}${types && ` (${types})`} AS ${text};
CREATE FUNCTION statement_${number}(${types}) RETURNS void LANGUAGE sql BEGIN ATOMIC ${text}; END;`;
  });
  const script = join(scratch, "statements-on-postgres.sql");
  writeFileSync(
    script,
    [
      ...marks,
      ...asked,
      `SELECT json_build_object(
    'types', (SELECT json_object_agg(name, result_types::text[]) FROM pg_prepared_statements),
    'trees', (SELECT json_object_agg(proname, prosqlbody::text) FROM pg_proc WHERE proname ~ '^statement_[0-9]+$'),
    'marks', (SELECT coalesce(json_object_agg(oid::text, substr(proname, 9)::int), '{}') FROM pg_proc WHERE proname ~ '^may_see_[0-9]+$'),
    'relations', (SELECT json_object_agg(oid::text, relname) FROM pg_class WHERE relnamespace = 'public'::regnamespace));`,
    ].join("\n"),
  );
  try {
    const said = execFileSync(
      join(process.env.POSTGRES_BIN, "psql"),
      [
        "-X",
        "-q",
        "-A",
        "-t",
        "-v",
        "ON_ERROR_STOP=1",
        "-h",
        socket,
        "-U",
        "admin",
        "-d",
        "postgres",
        "-f",
        script,
      ],
      { encoding: "utf8", stdio: "pipe", maxBuffer: 2 ** 28 },
    );
    return JSON.parse(said.trim().split("\n").at(-1));
  } catch (failed) {
    const name = failed.stdout.trim().split("\n").at(-1).replace("-- ", "");
    console.error(
      `statements.sql: ${name}: PostgreSQL says ${failed.stderr.trim().replace(/^.*?ERROR:\s*/s, "")}`,
    );
    process.exit(1);
  }
}

if (statements.length > 0) {
  const { types, trees, marks, relations } = onPostgres();
  for (const [number, statement] of statements.entries()) {
    const name = `statements.sql: ${statement.statement_name}`;
    const { uses, about } = usesIn(
      trees[`statement_${number}`],
      relations,
      new Map(Object.entries(marks)),
    );
    for (const [at, policy] of policiesIn(statement).entries()) {
      const use = about.get(at);
      if (!use || use.isView)
        wrong(`${name}: ${asWritten(policy)} is about no table of the statement`);
      else Object.assign(policy, { alias: use.alias, text: use.name });
    }
    const free = open.get(statement.statement_name) ?? [];
    for (const table of free) {
      if (!uses.some((use) => use.name === table))
        wrong(`${name} has the line "-- open: ${table}", and doesn't use ${table}`);
    }
    for (const use of uses.filter((one) => !one.isSeen && !free.includes(one.name))) {
      const line = `the line "-- open: ${use.name}" if everybody may`;
      if (use.isView)
        wrong(
          `${name} uses the view ${use.name}, and may_see can only be about a table. Use the tables themselves, or add ${line} see all of it`,
        );
      else if ([...about.values()].includes(use))
        wrong(
          `${name}: may_see(${use.alias}.id) keeps no rows out where it is. Put it after WHERE, or after the ON of the join that adds ${use.alias}, with AND between it and the other conditions`,
        );
      else
        wrong(
          `${name} doesn't say who may see ${use.alias}. Add may_see(${use.alias}.id) to its conditions, or ${line}`,
        );
    }
    statement.results.forEach((result, at) => {
      const type = types[`statement_${number}`]?.[at];
      const wanted = typeOf[kindOf(result)];
      if (type !== wanted)
        wrong(
          `${name}: ${result.field_name || result.sql_name || `column ${at + 1}`} is ${type} on PostgreSQL, and has to be ${wanted ?? `of another type. ${usable}`}`,
        );
    });
  }
}
finish();
// The module

const optionsOf = (column) => {
  const name = `${column.table_name}.${column.column_name}`;
  const field = column.field_name.replace(/-col$/, "");
  const all = options.get(name).map((label, at) => ({ label, field: nameOf(label, at, field) }));
  for (const one of all)
    if (all.find((other) => other.field === one.field) !== one)
      wrong(`${name}: two of its texts would be called ${one.field} in the module`);
  return {
    type: pascal(name.replace(".", "_")),
    value: `${valueOf(onSqlite.get(column.table_name))}-${field}`,
    options: all,
  };
};
const valued = (values) =>
  values.map((value) => ({
    field: value.field_name,
    ...madeOf(value),
    nullable: value.is_nullable,
  }));
const comments = new Map(
  [...files.postgres, ...files.sqlite].flatMap((file) => [
    ...commentsIn(readFileSync(file, "utf8")),
  ]),
);
const { text, twice } = moduleOf({
  tables: [...onSqlite.values()].map((table) => ({
    name: table.table_name,
    type: tagOf(pascal(table.table_name)),
    value: valueOf(table),
    comment: comments.get(table.table_name),
    columns: ours
      .filter((column) => column.table_name === table.table_name)
      .map((column) => ({
        name: column.column_name,
        field: column.field_name,
        ...madeOf(column),
        nullable: column.is_nullable,
        hasDefault: column.has_default || column.numbers_rows,
        comment: comments.get(named(column)),
        choices: options.has(named(column)) ? optionsOf(column) : undefined,
      })),
    rules: [
      ...uniques.map((index) => ({ ...index, column: index.columns.at(-1) })),
      ...checks.map((check) => ({ ...check, column: check.columns[0] })),
    ]
      .filter((rule) => rule.table_name === table.table_name)
      .sort((a, b) => (a.name < b.name ? -1 : 1))
      .map((rule) => [rule.name, rule.column ?? ""]),
  })),
  statements: statements.map((one) => ({
    name: one.statement_name,
    comment: above.get(one.statement_name),
    readsOnly: one.reads_only,
    paramsType: one.params_type,
    rowType: one.row_type,
    takes: valued(one.parameters),
    gives: valued(one.results),
    pieces: one.pieces,
  })),
  migrations: {
    sqlite: sqlite.SqliteMigrationFact.map(({ migration_name, checksum, fingerprint, sql }) => ({
      name: migration_name,
      checksum,
      fingerprint,
      sql,
    })),
    shape: sqlite.SqliteShapeFact[0].shape,
    postgres: files.postgres.map((file) => ({
      name: basename(file, ".sql"),
      sql: readFileSync(file, "utf8"),
    })),
  },
});
for (const name of new Set(twice))
  wrong(`${output} would have two things called ${name}. Rename a table, a column or a statement`);
finish();

if (mode === "--check") {
  if (!existsSync(output) || readFileSync(output, "utf8") !== text) {
    console.error(
      `${output} doesn't fit the migrations and statements any more. Run \`cinchweb schema\``,
    );
    process.exit(1);
  }
} else if (!existsSync(output) || readFileSync(output, "utf8") !== text)
  writeFileSync(output, text);
const count = (all, what) => `${all.length} ${what}${all.length === 1 ? "" : "s"}`;
console.log(
  `${output}: ${count(tables, "table")} and ${count(statements, "statement")}, the same on SQLite and PostgreSQL`,
);
