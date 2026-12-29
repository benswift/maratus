// What `maratus schema` says about migrations and statements that are wrong. Each case makes
// one change to those of tests/data, and names what the tool has to say about it. It's tried in a
// project that only has SQLite, and in one that has PostgreSQL as well. Then there's where the
// tool writes the module, and how that's laid out.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const here = import.meta.dirname
const base = join(here, 'data')
const tool = join(here, '..', 'tools', 'schema.sh')
mkdirSync(join(here, '..', 'build'), { recursive: true })
const scratch = mkdtempSync(join(here, '..', 'build', 'schema.'))

const sqlite = 'migrations/sqlite/0001-things.sql'
const postgres = 'migrations/postgres/0001-things.sql'
const loans = { sqlite: 'migrations/sqlite/0002-loans.sql', postgres: 'migrations/postgres/0002-loans.sql' }
const own = 'statements.sql'
const made = 'src/schema.cinch'

// The databases that a project has
const projects = { sqlite: ['sqlite'], both: ['sqlite', 'postgres'] }

// Another statement in place of `latest-loan`, and a new migration for each database
const instead = (sql) => [own, 'SELECT max(lent_at) AS latest FROM loan WHERE may_see(loan.id);', sql]
const migration = (name, sql) => ['sqlite', 'postgres'].map((engine) => [`migrations/${engine}/0005-${name}.sql`, null, sql])
const view = migration('view', 'CREATE VIEW named AS SELECT id, name FROM thing;\n')
// A changed statement that's right only makes the module out of date.
const fine = /^src\/schema\.cinch doesn't fit the migrations and statements any more\. Run `maratus schema`\s*$/

// The name of a case, its edits, what the tool has to say, and the projects that it's for, if
// it isn't for all of them. An edit has a file, what to replace there, and with what.
const cases = [
  ['nothing changed', [], null],
  ['a module that is out of date', [[sqlite, 'email TEXT,', 'email TEXT, phone TEXT,'], [postgres, 'email text,', 'email text, phone text,']], /src\/schema\.cinch doesn't fit the migrations and statements any more\. Run `maratus schema`/],
  ['a module that somebody has written', [[made, 'maratus schema', 'hand']], /src\/schema\.cinch isn't from this command, which would replace it/],
  ['two modules', [['src/other/schema.cinch', null, '-- `maratus schema` writes this']], /src\/(other\/)?schema\.cinch and src\/(other\/)?schema\.cinch are both from this command/],
  ['a column that only SQLite has', [[sqlite, 'email TEXT,', 'email TEXT, phone TEXT,']], /there's no thing\.phone, which SQLite has/, 'both'],
  ['a column that only PostgreSQL has', [[postgres, 'email text,', 'email text, phone text,']], /there's no thing\.phone, which PostgreSQL has/, 'both'],
  ['another type', [[postgres, 'code text UNIQUE', 'code bigint UNIQUE']], /thing\.code is bigint on PostgreSQL, and TEXT on SQLite/, 'both'],
  ['a type that programs here have no use for', [[postgres, 'name text', 'name varchar(20)']], /thing\.name is character varying\(20\)\. Use bigint, text/, 'both'],
  ['a flag that could be 7', [[sqlite, 'DEFAULT 0 CONSTRAINT thing_flag_check CHECK (flag IN (0, 1))', 'DEFAULT 0']], /thing\.flag is boolean on PostgreSQL, and INTEGER on SQLite, which needs a CHECK/, 'both'],
  ['NULL on one side', [[postgres, 'email text,', 'email text NOT NULL,']], /thing\.email can be NULL only on SQLite/, 'both'],
  ['a default on one side', [[postgres, 'boolean NOT NULL DEFAULT false', 'boolean NOT NULL']], /thing\.flag has a default only on SQLite/, 'both'],
  ['a reference on one side', [[postgres, 'parent_id bigint REFERENCES thing (id)', 'parent_id bigint']], /thing\.parent_id refers to thing on SQLite, and to nothing on PostgreSQL/, 'both'],
  ['a reference that ends in another way', [[loans.postgres, ' ON DELETE CASCADE', '']], /loan\.thing_id has ON DELETE CASCADE on SQLite, and NO ACTION on PostgreSQL/, 'both'],
  ['a unique index on one side', [[sqlite, 'code TEXT UNIQUE', 'code TEXT']], /nothing makes the same rows unique as thing_code_key/, 'both'],
  ['a check on one side', [[sqlite, "CONSTRAINT thing_name_check CHECK (name <> '')", '']], /thing has no CONSTRAINT thing_name_check/, 'both'],
  ['another list of options', [[loans.postgres, "'back', 'not found'", "'back', 'lost'"]], /loan\.state can be out, back, not found on SQLite, and out, back, lost on PostgreSQL/, 'both'],
  ['options that would have the same name', [[loans.sqlite, "'back', 'not found'", "'not-found', 'not found'"], [loans.postgres, "'back', 'not found'", "'not-found', 'not found'"]], /loan\.state: two of its texts would be called not-found in the module/],
  ['a statement with the name of a table', [[own, 'name: latest-loan', 'name: loan']], /src\/schema\.cinch would have two things called loan\. Rename/],
  ['a table that takes a text for a number', [[sqlite, ') STRICT;', ');']], /^migrations\/sqlite: thing isn't STRICT, .* End its CREATE TABLE with "\) STRICT;"\s*$/],
  ['one that no statement uses', migration('notes', 'CREATE TABLE note (body TEXT NOT NULL);\n'), /^migrations\/sqlite: note isn't STRICT/],
  ['a type that SQLite has and programs here have no use for', [[sqlite, 'code TEXT', 'code BLOB']], /^migrations\/sqlite: thing\.code is BLOB\. Use INTEGER or TEXT\s*$/, 'sqlite'],
  ['a statement that gives such a value', [instead('SELECT avg(lent_at) AS latest FROM loan WHERE may_see(loan.id);')], /^statements\.sql:\d+: latest-loan: latest is REAL\. Use INTEGER or TEXT\s*$/, 'sqlite'],
  ['a mistake in the SQL of SQLite', [[sqlite, ') STRICT;', ') STRIKT;']], /STRIKT/],
  ['a mistake in the SQL of PostgreSQL', [[postgres, 'boolean', 'boolan']], /type "boolan" does not exist/, 'both'],
  ['a statement without a policy', [[own, 'FROM loan WHERE may_see(loan.id);', 'FROM loan;']], /latest-loan doesn't say who may see loan\. Add may_see\(loan\.id\)/],
  ['one that forgets the second table', [[own, 'may_see(loan.id) AND may_see(thing.id)', 'may_see(loan.id)']], /loans-of doesn't say who may see thing\. Add may_see\(thing\.id\)/],
  ['a policy about no table', [[own, 'may_see(thing.id)', 'may_see(other.id)']], /other/],
  ['a table after a comma', [instead('SELECT max(loan.lent_at) AS latest FROM loan, thing WHERE may_see(loan.id);')], /latest-loan doesn't say who may see thing\./],
  ['a table in quotes, with a short name', [instead('SELECT max(loan.lent_at) AS latest FROM loan JOIN "thing" t ON t.id = loan.thing_id WHERE may_see(loan.id);')], /latest-loan doesn't say who may see t\. Add may_see\(t\.id\) to its conditions, or the line "-- open: thing"/],
  ['a table after a comment', [instead('SELECT max(loan.lent_at) AS latest FROM loan JOIN /* here */ thing ON thing.id = loan.thing_id WHERE may_see(loan.id);')], /latest-loan doesn't say who may see thing\./],
  ['a table twice', [instead('SELECT max(loan.lent_at) AS latest FROM loan, loan AS other WHERE may_see(loan.id);')], /latest-loan doesn't say who may see other\. .* "-- open: loan"/],
  ['a table again in a subquery', [instead("SELECT max(lent_at) AS latest FROM loan WHERE may_see(loan.id) AND EXISTS (SELECT 1 FROM loan WHERE state = 'out');")], /latest-loan doesn't say who may see loan\./],
  ['a table that an update reads', [[own, "SET state = 'back' WHERE may_see(loan.id) AND id = :loan RETURNING id", "SET state = 'back' FROM thing WHERE may_see(loan.id) AND loan.id = :loan RETURNING loan.id"]], /bring-back doesn't say who may see thing\./],
  ['a view', [...view, instead('SELECT max(id) AS latest FROM named;')], /latest-loan uses the view named/],
  ['a view that everybody may see', [...view, instead('-- open: named\nSELECT max(id) AS latest FROM named;')], fine],
  ['a policy that OR makes useless', [instead("SELECT max(lent_at) AS latest FROM loan WHERE may_see(loan.id) OR state = 'out';")], /latest-loan: may_see\(loan\.id\) keeps no rows out where it is/],
  ['a policy only for the wrong side of a join', [instead('SELECT max(loan.lent_at) AS latest FROM loan LEFT JOIN thing ON thing.id = loan.thing_id AND may_see(thing.id) AND may_see(loan.id);')], /^statements\.sql:[\d: ]+latest-loan: may_see\(loan\.id\) keeps no rows out where it is.*\s*$/],
  ['a policy that is only a result', [instead('SELECT lent_at AS latest, may_see(loan.id) AS seen FROM loan;')], /latest-loan: may_see\(loan\.id\) keeps no rows out where it is/],
  ['a policy about a subquery', [instead('SELECT max(l.lent_at) AS latest FROM (SELECT id, lent_at FROM loan) l WHERE may_see(l.id);')], /may_see\(l\.id\) is about no table of the statement[^]*doesn't say who may see loan\./],
  ['a table with a policy in each place', [instead('SELECT max(loan.lent_at) AS latest FROM loan LEFT JOIN thing ON thing.id = loan.thing_id AND may_see(thing.id), loan AS other WHERE may_see(other.id) AND (may_see(loan.id) AND other.id <> loan.id);')], fine],
  ['a subquery with the name of a table', [instead('WITH thing AS (SELECT lent_at FROM loan WHERE may_see(id)) SELECT max(lent_at) AS latest FROM thing;')], fine],
  ['an open table that the statement has no use for', [[own, '-- open: loan\n', '-- open: loan, thing\n']], /forget-loans has the line "-- open: thing", and doesn't use thing/],
  ['a statement with a wrong column', [[own, 'loan.due_on, loan.lent_at', 'loan.due_on, loan.lent']], /lent/],
  ['one that only SQLite knows', [[own, 'max(lent_at) AS latest', "CAST(strftime('%s', 'now') AS INTEGER) AS latest"]], /latest-loan: PostgreSQL says function strftime/, 'both'],
  ['one with other types on PostgreSQL', [[own, 'max(lent_at) AS latest', 'sum(id) AS latest']], /latest is numeric on PostgreSQL, and has to be bigint/, 'both'],
]

// A copy of the project with some databases, and without the module.
function copied(project, name) {
  const folder = join(scratch, project, name)
  mkdirSync(join(folder, 'src'), { recursive: true })
  cpSync(join(base, own), join(folder, own))
  for (const engine of projects[project]) cpSync(join(base, 'migrations', engine), join(folder, 'migrations', engine), { recursive: true })
  return folder
}

// The module that a project has to get. One without PostgreSQL has none of its migrations there.
const whole = readFileSync(join(base, made), 'utf8')
const modules = { both: whole, sqlite: whole.replace(/( {2}, postgres =)\n[^]*\n {6}\]\n/, '$1 []\n') }

// Copy the project, make the change, and see what the tool says. A file that isn't there yet has
// nothing to replace.
async function check(project, [name, edits, wanted], number) {
  const folder = copied(project, String(number))
  writeFileSync(join(folder, made), modules[project])
  for (const [file, before, after] of edits) {
    const engine = file.split('/').at(-2)
    if (projects.both.includes(engine) && !projects[project].includes(engine)) continue
    if (before === null) mkdirSync(dirname(join(folder, file)), { recursive: true })
    const text = before === null ? '' : readFileSync(join(folder, file), 'utf8')
    assert(before === null || text.includes(before), `${name}: ${file} has no ${JSON.stringify(before)}`)
    writeFileSync(join(folder, file), before === null ? after : text.replace(before, after))
  }
  const outcome = await run('sh', [tool, '--check'], { cwd: folder }).then(() => ({ failed: false, said: '' }), (error) => ({ failed: true, said: error.stderr }))
  const title = `${name} (${project})`
  if (wanted === null) return outcome.failed ? `${title}: ${outcome.said}` : null
  if (!outcome.failed) return `${title}: the tool found nothing wrong`
  return wanted.test(outcome.said) ? null : `${title}: it said ${outcome.said}`
}

// The tool finds its module in any folder of src, and otherwise writes src/schema.cinch.
async function places() {
  for (const project of Object.keys(projects)) {
    const [first, moved] = [copied(project, 'first'), copied(project, 'moved')]
    mkdirSync(join(moved, 'src/shop'))
    writeFileSync(join(moved, 'src/shop/schema.cinch'), '-- `maratus schema` writes this\n')
    await Promise.all([first, moved].map((folder) => run('sh', [tool], { cwd: folder })))
    assert.equal(readFileSync(join(first, made), 'utf8'), modules[project])
    assert.equal(readFileSync(join(moved, 'src/shop/schema.cinch'), 'utf8'), modules[project])
    assert(!existsSync(join(moved, made)), 'there are two modules')
  }
}

// The module of `maratus new --data` is up to date.
const template = join(here, '../templates/data')
const fresh = () => run('sh', [tool, '--check'], { cwd: template })

// `cinch fmt` leaves the modules as they are. Only Stage 3 has it.
async function layout() {
  const cinch = join(process.env.CINCH_HOME, 'build/bootstrap/stage3/cinch')
  if (!existsSync(cinch)) return console.log('there is no Stage 3 to format the module with')
  for (const project of [base, template]) {
    const copy = join(scratch, 'formatted.cinch')
    cpSync(join(project, made), copy)
    await run(cinch, ['fmt', copy])
    assert.equal(readFileSync(copy, 'utf8'), readFileSync(join(project, made), 'utf8'))
  }
}

try {
  const waiting = cases.flatMap((one, number) => Object.keys(projects)
    .filter((project) => project === (one[3] ?? project))
    .map((project) => [project, one, number]))
  const count = waiting.length + 3
  const wrong = []
  const worker = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const problem = await check(...next)
      if (problem) wrong.push(problem)
    }
  }
  const alone = (one) => one().catch((error) => wrong.push(`${one.name}: ${error.message}`))
  // The first one builds the checker, if there's none yet.
  await alone(fresh)
  await Promise.all([...Array.from({ length: 6 }, worker), alone(places), alone(layout)])
  for (const one of wrong) console.error(one)
  console.log(`${count - wrong.length} of ${count} cases are as they should be`)
  process.exitCode = wrong.length ? 1 : 0
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
