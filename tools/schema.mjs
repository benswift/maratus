// What the compiler has to know of a project's databases, from its migrations. schema.sh calls
// this with a new PostgreSQL server at hand:
//
//     node schema.mjs CHECKER OUTPUT [--check]
//
// It runs the migrations of both databases, compares what they make, and checks the project's
// own statements on both. OUTPUT is a file of facts for the rules in `cinchweb/data/reflect`.
// With --check it writes nothing, and fails if the file isn't what it would write.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const [checker, output, mode] = process.argv.slice(2)
const problems = []
const wrong = (what) => problems.push(what)

function finish() {
  if (problems.length === 0) return
  for (const one of problems) console.error(one)
  process.exit(1)
}

// Run a program, and end with what it says if it fails.
function run(program, args, input) {
  try {
    return execFileSync(program, args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] })
  } catch (failed) {
    console.error((failed.stderr || failed.message).trim())
    process.exit(1)
  }
}

const socket = dirname(process.env.POSTGRES_SOCKET)
const psql = (args, input) =>
  run(join(process.env.POSTGRES_BIN, 'psql'), ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-h', socket, '-U', 'admin', '-d', 'postgres', ...args], input)

const migrations = (engine) => {
  const folder = join('migrations', engine)
  if (!existsSync(folder)) return []
  return readdirSync(folder).filter((name) => name.endsWith('.sql')).sort().map((name) => join(folder, name))
}
const files = { sqlite: migrations('sqlite'), postgres: migrations('postgres') }
if (files.sqlite.length === 0 || files.postgres.length === 0) {
  console.error('There have to be migrations in migrations/sqlite and in migrations/postgres.')
  process.exit(1)
}

// PostgreSQL says what each column is

for (const file of files.postgres) psql(['-1', '-f', file])

const catalog = JSON.parse(psql(['-c', `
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
      WHERE t.relnamespace = 'public'::regnamespace AND i.indisunique) i))`]))

const kinds = {
  bigint: 'whole', text: 'words', boolean: 'flag', date: 'day', 'timestamp with time zone': 'moment',
}
const usable = 'Use bigint, text, boolean, date or timestamptz'
const named = (row) => `${row.table_name}.${row.column_name}`

for (const column of catalog.columns) {
  column.kind = kinds[column.type]
  if (!column.kind) wrong(`migrations/postgres: ${named(column)} is ${column.type}. ${usable}`)
}

// The texts of a check such as `state IN ('draft', 'published')`
const options = new Map()
for (const check of catalog.constraints.filter((one) => one.kind === 'c' && one.columns.length === 1)) {
  const found = check.definition.match(/^CHECK \(\((\w+) = ANY \(ARRAY\[(.*)\]\)\)\)$/)
  if (found) options.set(`${check.table_name}.${check.columns[0]}`, [...found[2].matchAll(/'((?:[^']|'')*)'::text/g)].map((one) => one[1].replaceAll("''", "'")))
}
finish()

// Which table the number in a column is an id of
const parentOf = new Map()
for (const key of catalog.constraints.filter((one) => one.columns.length === 1)) {
  const name = `${key.table_name}.${key.columns[0]}`
  if (key.kind === 'p' && key.columns[0] === 'id') parentOf.set(name, key.table_name)
  if (key.kind === 'f' && /\(id\)/.test(key.definition)) parentOf.set(name, key.refers_to)
}

// SQLite, whose checker also looks at the statements

const pascal = (name) => name.split(/[_-]/).map((part) => part[0].toUpperCase() + part.slice(1)).join('')
const tables = [...new Set(catalog.columns.map((column) => column.table_name))]
const scratch = mkdtempSync(join(tmpdir(), 'cinchweb-schema.'))
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }))

// The checker follows a type from a column to the parameters and results of a statement. So it
// gets one for each column that holds more than a plain number or text.
const typed = (column) => {
  const parent = parentOf.get(named(column))
  if (parent) return `IdOf${pascal(parent)}`
  return { day: 'Date', moment: 'Moment' }[column.kind]
}
const header = [
  ...tables.map((table) => `-- table: ${table}`),
  ...catalog.columns.filter(typed).map((column) => `-- type: ${named(column)} ${typed(column)}`),
  ...[...options.keys()].map((name) => `-- enum: ${name} ${pascal(name.replace('.', '_'))}`),
  '-- function: may_see(id ANY) INTEGER',
]
const own = existsSync('statements.sql') ? readFileSync('statements.sql', 'utf8') : ''
writeFileSync(join(scratch, 'header.sql'), header.join('\n') + '\n')
writeFileSync(join(scratch, 'statements.sql'), own)
const made = join(scratch, 'sqlite.json')
try {
  execFileSync(checker, [made, '--schema', ...files.sqlite, '--migrations', ...files.sqlite, '--statements', join(scratch, 'header.sql'), join(scratch, 'statements.sql')], { stdio: 'pipe', encoding: 'utf8' })
} catch (failed) {
  console.error(failed.stderr.replaceAll(join(scratch, 'statements.sql'), 'statements.sql').replaceAll(join(scratch, 'header.sql'), 'migrations/sqlite').trim())
  process.exit(1)
}
const sqlite = JSON.parse(readFileSync(made, 'utf8'))

// Both have to make the same tables

const kindOf = (fact) => ({ Bool: 'flag', Date: 'day', Moment: 'moment' })[fact.type_name] ?? { INTEGER: 'whole', TEXT: 'words' }[fact.holds]
// What the compiler makes of it: the kind, or an id of a table, or one of the options of a column
const madeOf = (fact) => {
  const parent = /^IdOf(.*)$/.exec(fact.type_name)
  if (parent) return { kind: 'id', of_type: parent[1] }
  if (fact.type_name && kindOf(fact) === 'words') return { kind: 'choice', of_type: fact.type_name }
  return { kind: kindOf(fact) ?? '', of_type: '' }
}
const theirs = new Map(catalog.columns.map((column) => [named(column), column]))
const ours = sqlite.SqliteColumnFact.filter((column) => !column.table_name.startsWith('sqlite_'))
for (const column of ours) {
  const other = theirs.get(named(column))
  if (!other) { wrong(`migrations/postgres: there's no ${named(column)}, which SQLite has`); continue }
  const kind = kindOf(column)
  if (kind !== other.kind) wrong(`${named(column)} is ${other.type} on PostgreSQL, and ${column.declared_type || column.holds} on SQLite${other.kind === 'flag' ? ', which needs a CHECK that it is 0 or 1' : ''}`)
  if (column.is_nullable !== other.is_nullable) wrong(`${named(column)} can be NULL only on ${other.is_nullable ? 'PostgreSQL' : 'SQLite'}`)
  if ((column.has_default || column.numbers_rows) !== other.has_default) wrong(`${named(column)} has a default only on ${other.has_default ? 'PostgreSQL' : 'SQLite'}`)
}
for (const name of theirs.keys()) if (!ours.some((column) => named(column) === name)) wrong(`migrations/sqlite: there's no ${name}, which PostgreSQL has`)

const actions = { a: 'NO ACTION', r: 'RESTRICT', c: 'CASCADE', n: 'SET NULL', d: 'SET DEFAULT' }
const references = new Map(catalog.constraints.filter((one) => one.kind === 'f').map((one) => [`${one.table_name}.${one.columns.join(',')}`, one]))
const keys = Object.values(Object.groupBy(sqlite.SqliteForeignKeyFact, (key) => `${key.table_name} ${key.key_number}`))
  .map((parts) => ({ ...parts[0], columns: parts.sort((a, b) => a.ordinal - b.ordinal).map((part) => part.column_name) }))
for (const key of keys) {
  const name = `${key.table_name}.${key.columns.join(',')}`
  const other = references.get(name)
  references.delete(name)
  if (!other || other.refers_to !== key.parent_table) wrong(`${name} refers to ${key.parent_table} on SQLite, and to ${other?.refers_to ?? 'nothing'} on PostgreSQL`)
  else if (actions[other.on_delete] !== key.on_delete) wrong(`${name} has ON DELETE ${key.on_delete} on SQLite, and ${actions[other.on_delete]} on PostgreSQL`)
}
for (const [name, key] of references) wrong(`${name} refers to ${key.refers_to} on PostgreSQL, and to nothing on SQLite`)

// The names of what a table doesn't allow, which a program gets when a write fails
const uniques = catalog.indexes.map((index) => {
  const inside = index.definition.slice(index.definition.indexOf(' USING '))
  return { ...index, columns: ours.filter((column) => column.table_name === index.table_name && new RegExp(`\\b${column.column_name}\\b`).test(inside)).map((column) => column.column_name) }
})
const uniqueOnSqlite = sqlite.SqliteIndexFact.filter((index) => index.is_unique)
for (const index of uniques) {
  if (/_pkey$/.test(index.name)) continue
  const parts = uniqueOnSqlite.filter((one) => one.table_name === index.table_name)
    .map((one) => [one.index_name, sqlite.SqliteIndexColumnFact.filter((part) => part.index_name === one.index_name).map((part) => part.column_name).join(',')])
  if (!parts.some(([name, columns]) => name === index.name || columns === index.columns.join(','))) wrong(`migrations/sqlite: nothing makes the same rows unique as ${index.name}, which PostgreSQL has`)
}
const checks = catalog.constraints.filter((one) => one.kind === 'c')
const sqliteTables = Object.fromEntries(sqlite.SqliteTableFact.map((table) => [table.table_name, table.sql]))
for (const check of checks) {
  if (!new RegExp(`CONSTRAINT\\s+${check.name}\\b`, 'i').test(sqliteTables[check.table_name] ?? '')) wrong(`migrations/sqlite: ${check.table_name} has no CONSTRAINT ${check.name}, which PostgreSQL has`)
}
for (const [name, labels] of options) {
  const type = sqlite.SqliteEnumFact.find((one) => named(one) === name)?.type_name
  const found = sqlite.SqliteEnumValueFact.filter((one) => one.type_name === type).map((one) => one.label)
  if (found.join('\n') !== labels.join('\n')) wrong(`${name} can be ${found.join(', ')} on SQLite, and ${labels.join(', ')} on PostgreSQL`)
}
finish()

// The project's own statements

const typeOf = { whole: 'bigint', words: 'text', flag: 'boolean', day: 'date', moment: 'timestamp with time zone' }

// The parts of a statement: its text, the places of its parameters, and those of `may_see`.
function parts(sql, parameters) {
  const found = []
  let text = ''
  const add = (part) => { if (text) found.push({ part: 'text', text, alias: '', at: 0 }); text = ''; if (part) found.push(part) }
  const token = /'(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\n]*|\/\*[^]*?\*\/|::|:[a-z_]\w*|\bmay_see\s*\(\s*(?:(\w+)\.)?id\s*\)|[^]/gi
  for (const [word, alias] of sql.matchAll(token)) {
    if (word.startsWith('--') || word.startsWith('/*')) text += ' '
    else if (/^may_see/i.test(word)) add({ part: 'seen', text: '', alias: alias ?? '', at: 0 })
    else if (/^:[a-z_]/i.test(word)) add({ part: 'given', text: '', alias: '', at: parameters.findIndex((one) => one.sql_name === word) })
    else text += word
  }
  add()
  return found
}

// The tables that a statement names, with the names that it gives them.
function reads(sql) {
  const words = /\b(?:from|join|update|into)\s+(\w+)(?:\s+(?:as\s+)?(?!on\b|where\b|join\b|left\b|inner\b|cross\b|group\b|order\b|set\b|limit\b|union\b|using\b|natural\b|values\b|returning\b)(\w+))?/gi
  return [...sql.matchAll(words)].map(([, table, alias]) => ({ table, alias: alias ?? table })).filter((one) => tables.includes(one.table))
}

// `-- open: account` above a statement says that anybody may see all of a table there.
const open = new Map()
for (const [, before, name] of own.matchAll(/((?:^--.*\n)*)^-- name: (\S+)/gm)) {
  open.set(name, [...before.matchAll(/^-- open: (.*)$/gm)].flatMap((one) => one[1].split(',').map((table) => table.trim())))
}
for (const [, name, after] of own.matchAll(/^-- name: (\S+)\n((?:--.*\n)*)/gm)) {
  open.get(name)?.push(...[...after.matchAll(/^-- open: (.*)$/gm)].flatMap((one) => one[1].split(',').map((table) => table.trim())))
}

const statements = sqlite.SqliteStatementFact.map((statement) => {
  const mine = (facts) => facts.filter((one) => one.statement_name === statement.statement_name).sort((a, b) => a.ordinal - b.ordinal)
  const parameters = mine(sqlite.SqliteParameterFact)
  const results = mine(sqlite.SqliteResultFact)
  const pieces = parts(statement.sql, parameters)
  const named = reads(statement.sql.replace(/--[^\n]*/g, ''))
  const seen = pieces.filter((one) => one.part === 'seen')
  for (const one of seen) {
    const table = one.alias ? named.find((other) => other.alias === one.alias) : named[0]
    if (!table) wrong(`statements.sql: ${statement.statement_name}: may_see(${one.alias}.id) is about no table of the statement`)
    else Object.assign(one, { alias: table.alias, text: table.table })
  }
  for (const one of named) {
    if (!seen.some((other) => other.alias === one.alias) && !open.get(statement.statement_name)?.includes(one.table)) {
      wrong(`statements.sql: ${statement.statement_name} doesn't say who may see ${one.alias}. Add may_see(${one.alias}.id) to its conditions, or the line "-- open: ${one.table}" if everybody may`)
    }
  }
  return { ...statement, parameters, results, pieces }
})
finish()

if (statements.length > 0) {
  const asked = statements.map((statement) => {
    const text = statement.pieces.map((one) => one.part === 'text' ? one.text : one.part === 'seen' ? 'true' : `$${one.at + 1}`).join('')
    const types = statement.parameters.map((one) => typeOf[kindOf(one)])
    return `\\echo -- ${statement.statement_name}\nPREPARE "${statement.statement_name}"${types.length ? ` (${types.join(', ')})` : ''} AS ${text};`
  })
  const script = join(scratch, 'prepare.sql')
  writeFileSync(script, `${asked.join('\n')}\nSELECT jsonb_agg(p) FROM (SELECT name, result_types::text[] AS types FROM pg_prepared_statements) p;\n`)
  let prepared
  try {
    prepared = execFileSync(join(process.env.POSTGRES_BIN, 'psql'), ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-h', socket, '-U', 'admin', '-d', 'postgres', '-f', script], { encoding: 'utf8', stdio: 'pipe' })
  } catch (failed) {
    const name = failed.stdout.trim().split('\n').at(-1).replace('-- ', '')
    console.error(`statements.sql: ${name}: PostgreSQL says ${failed.stderr.trim().replace(/^.*?ERROR:\s*/s, '')}`)
    process.exit(1)
  }
  for (const { name, types } of JSON.parse(prepared.trim().split('\n').at(-1))) {
    const statement = statements.find((one) => one.statement_name === name)
    statement.results.forEach((result, at) => {
      const wanted = typeOf[kindOf(result)]
      if (types?.[at] !== wanted) wrong(`statements.sql: ${name}: ${result.field_name || result.sql_name || `column ${at + 1}`} is ${types?.[at]} on PostgreSQL, and has to be ${wanted ?? 'of another type. ' + usable}`)
    })
  }
}
finish()

// The facts, a line for each so that changes are easy to read

const kebab = (label) => label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const facts = {
  TableFact: sqlite.SqliteTableFact.filter((table) => tables.includes(table.table_name))
    .map((table) => ({ table_name: table.table_name, type_name: table.types_name, value_name: table.value_name })),
  ColumnFact: ours.map((column) => ({
    table_name: column.table_name, ordinal: column.ordinal, column_name: column.column_name, field_name: column.field_name,
    ...madeOf(column), is_nullable: column.is_nullable, has_default: column.has_default || column.numbers_rows,
  })),
  ChoiceFact: [...options.keys()].map((name) => ({ table_name: name.split('.')[0], column_name: name.split('.')[1], type_name: pascal(name.replace('.', '_')), value_name: kebab(name) })),
  OptionFact: [...options].flatMap(([name, labels]) => labels.map((label, ordinal) => ({ type_name: pascal(name.replace('.', '_')), ordinal, field_name: kebab(label), label }))),
  RuleFact: [
    ...uniques.map((index) => ({ rule_name: index.name, table_name: index.table_name, column_name: index.columns.at(-1) ?? '' })),
    ...checks.map((check) => ({ rule_name: check.name, table_name: check.table_name, column_name: check.columns[0] ?? '' })),
  ],
  StatementFact: statements.map((one) => ({ statement_name: one.statement_name, reads_only: one.reads_only, params_type: one.params_type, row_type: one.row_type, makes_row: one.makes_row })),
  PartFact: statements.flatMap((one) => one.pieces.map((piece, ordinal) => ({ statement_name: one.statement_name, ordinal, ...piece }))),
  ParameterFact: statements.flatMap((one) => one.parameters.map((p) => ({ statement_name: one.statement_name, ordinal: p.ordinal, field_name: p.field_name, ...madeOf(p), is_nullable: p.is_nullable }))),
  ResultFact: statements.flatMap((one) => one.results.map((r) => ({ statement_name: one.statement_name, ordinal: r.ordinal, field_name: r.field_name, ...madeOf(r), is_nullable: r.is_nullable }))),
  SqliteStepFact: sqlite.SqliteMigrationFact.map(({ number, migration_name, checksum, fingerprint, sql }) => ({ number, migration_name, checksum, fingerprint, sql })),
  SqliteEndFact: sqlite.SqliteShapeFact,
  PostgresStepFact: files.postgres.map((file, at) => ({ number: at + 1, migration_name: file.replace(/^.*\/|\.sql$/g, ''), sql: readFileSync(file, 'utf8') })),
}
const text = '{\n' + Object.entries(facts).map(([name, rows]) => `  ${JSON.stringify(name)}: [${rows.map((row) => `\n    ${JSON.stringify(row)}`).join(',')}${rows.length ? '\n  ' : ''}]`).join(',\n') + '\n}\n'

const before = existsSync(output) ? readFileSync(output, 'utf8') : ''
if (mode === '--check') {
  if (before !== text) {
    console.error(`${output} doesn't fit the migrations and statements any more. Run \`cinchweb schema\``)
    process.exit(1)
  }
} else if (before !== text) writeFileSync(output, text)
console.log(`${output}: ${tables.length} tables and ${statements.length} statements, the same on SQLite and PostgreSQL`)
