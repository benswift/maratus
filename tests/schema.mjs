// What `cinchweb schema` says about migrations and statements that are wrong. Each case makes
// one change to those of tests/data, and names what the tool has to say about it. Then there's
// where it writes the module, and how that's laid out.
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

const cases = [
  ['nothing changed', [], null],
  ['a module that is out of date', [[sqlite, 'email TEXT,', 'email TEXT, phone TEXT,'], [postgres, 'email text,', 'email text, phone text,']], /src\/schema\.cinch doesn't fit the migrations and statements any more\. Run `cinchweb schema`/],
  ['a module that somebody has written', [[made, 'cinchweb schema', 'hand']], /src\/schema\.cinch isn't from this command, which would replace it/],
  ['two modules', [['src/other/schema.cinch', null, '-- `cinchweb schema` writes this']], /src\/(other\/)?schema\.cinch and src\/(other\/)?schema\.cinch are both from this command/],
  ['a column that only SQLite has', [[sqlite, 'email TEXT,', 'email TEXT, phone TEXT,']], /there's no thing\.phone, which SQLite has/],
  ['a column that only PostgreSQL has', [[postgres, 'email text,', 'email text, phone text,']], /there's no thing\.phone, which PostgreSQL has/],
  ['another type', [[postgres, 'code text UNIQUE', 'code bigint UNIQUE']], /thing\.code is bigint on PostgreSQL, and TEXT on SQLite/],
  ['a type that programs here have no use for', [[postgres, 'name text', 'name varchar(20)']], /thing\.name is character varying\(20\)\. Use bigint, text/],
  ['a flag that could be 7', [[sqlite, 'DEFAULT 0 CONSTRAINT thing_flag_check CHECK (flag IN (0, 1))', 'DEFAULT 0']], /thing\.flag is boolean on PostgreSQL, and INTEGER on SQLite, which needs a CHECK/],
  ['NULL on one side', [[postgres, 'email text,', 'email text NOT NULL,']], /thing\.email can be NULL only on SQLite/],
  ['a default on one side', [[postgres, 'boolean NOT NULL DEFAULT false', 'boolean NOT NULL']], /thing\.flag has a default only on SQLite/],
  ['a reference on one side', [[postgres, 'parent_id bigint REFERENCES thing (id)', 'parent_id bigint']], /thing\.parent_id refers to thing on SQLite, and to nothing on PostgreSQL/],
  ['a reference that ends in another way', [[loans.postgres, ' ON DELETE CASCADE', '']], /loan\.thing_id has ON DELETE CASCADE on SQLite, and NO ACTION on PostgreSQL/],
  ['a unique index on one side', [[sqlite, 'code TEXT UNIQUE', 'code TEXT']], /nothing makes the same rows unique as thing_code_key/],
  ['a check on one side', [[sqlite, "CONSTRAINT thing_name_check CHECK (name <> '')", '']], /thing has no CONSTRAINT thing_name_check/],
  ['another list of options', [[loans.postgres, "'back', 'not found'", "'back', 'lost'"]], /loan\.state can be out, back, not found on SQLite, and out, back, lost on PostgreSQL/],
  ['options that would have the same name', [[loans.sqlite, "'back', 'not found'", "'not-found', 'not found'"], [loans.postgres, "'back', 'not found'", "'not-found', 'not found'"]], /loan\.state: two of its texts would be called not-found in the module/],
  ['a statement with the name of a table', [[own, 'name: latest-loan', 'name: loan']], /src\/schema\.cinch would have two things called loan\. Rename/],
  ['a table that takes a text for a number', [[sqlite, ') STRICT;', ');']], /^migrations\/sqlite: thing isn't STRICT, .* End its CREATE TABLE with "\) STRICT;"\s*$/],
  ['one that no statement uses', ['sqlite', 'postgres'].map((engine) => [`migrations/${engine}/0004-notes.sql`, null, 'CREATE TABLE note (body TEXT NOT NULL);\n']), /^migrations\/sqlite: note isn't STRICT/],
  ['a mistake in the SQL of SQLite', [[sqlite, ') STRICT;', ') STRIKT;']], /STRIKT/],
  ['a mistake in the SQL of PostgreSQL', [[postgres, 'boolean', 'boolan']], /type "boolan" does not exist/],
  ['a statement without a policy', [[own, 'FROM loan WHERE may_see(loan.id);', 'FROM loan;']], /latest-loan doesn't say who may see loan\. Add may_see\(loan\.id\)/],
  ['one that forgets the second table', [[own, 'may_see(loan.id) AND may_see(thing.id)', 'may_see(loan.id)']], /loans-of doesn't say who may see thing\. Add may_see\(thing\.id\)/],
  ['a policy about no table', [[own, 'may_see(thing.id)', 'may_see(other.id)']], /other/],
  ['a statement with a wrong column', [[own, 'loan.due_on, loan.lent_at', 'loan.due_on, loan.lent']], /lent/],
  ['one that only SQLite knows', [[own, 'max(lent_at) AS latest', "CAST(strftime('%s', 'now') AS INTEGER) AS latest"]], /latest-loan: PostgreSQL says function strftime/],
  ['one with other types on PostgreSQL', [[own, 'max(lent_at) AS latest', 'sum(id) AS latest']], /latest is numeric on PostgreSQL, and has to be bigint/],
]

// A copy of the project, without the module.
function copied(name) {
  const folder = join(scratch, name)
  mkdirSync(join(folder, 'src'), { recursive: true })
  for (const part of ['migrations', own]) cpSync(join(base, part), join(folder, part), { recursive: true })
  return folder
}

// Copy the project, make the change, and see what the tool says. A file that isn't there yet has
// nothing to replace.
async function check([name, edits, wanted], number) {
  const folder = copied(String(number))
  cpSync(join(base, made), join(folder, made))
  for (const [file, before, after] of edits) {
    if (before === null) mkdirSync(dirname(join(folder, file)), { recursive: true })
    const text = before === null ? '' : readFileSync(join(folder, file), 'utf8')
    assert(before === null || text.includes(before), `${name}: ${file} has no ${JSON.stringify(before)}`)
    writeFileSync(join(folder, file), before === null ? after : text.replace(before, after))
  }
  const outcome = await run('sh', [tool, '--check'], { cwd: folder }).then(() => ({ failed: false, said: '' }), (error) => ({ failed: true, said: error.stderr }))
  if (wanted === null) return outcome.failed ? `${name}: ${outcome.said}` : null
  if (!outcome.failed) return `${name}: the tool found nothing wrong`
  return wanted.test(outcome.said) ? null : `${name}: it said ${outcome.said}`
}

// The tool finds its module in any folder of src, and otherwise writes src/schema.cinch.
async function places() {
  const [first, moved] = [copied('first'), copied('moved')]
  mkdirSync(join(moved, 'src/shop'))
  writeFileSync(join(moved, 'src/shop/schema.cinch'), '-- `cinchweb schema` writes this\n')
  await Promise.all([first, moved].map((folder) => run('sh', [tool], { cwd: folder })))
  const wanted = readFileSync(join(base, made), 'utf8')
  assert.equal(readFileSync(join(first, made), 'utf8'), wanted)
  assert.equal(readFileSync(join(moved, 'src/shop/schema.cinch'), 'utf8'), wanted)
  assert(!existsSync(join(moved, made)), 'there are two modules')
}

// The module of `cinchweb new --data` is up to date.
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
  const waiting = cases.map((one, number) => [one, number])
  const wrong = []
  const worker = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const problem = await check(...next)
      if (problem) wrong.push(problem)
    }
  }
  await Promise.all([...Array.from({ length: 6 }, worker), ...[places, fresh, layout].map((one) => one().catch((error) => wrong.push(`${one.name}: ${error.message}`)))])
  for (const one of wrong) console.error(one)
  console.log(`${cases.length + 3 - wrong.length} of ${cases.length + 3} cases are as they should be`)
  process.exitCode = wrong.length ? 1 : 0
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
