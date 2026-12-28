// What the tests of the admin share: checks, and the loop over the parts and the databases.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { admin, pause } from "./admin.mjs";

let failed = 0;

/** Prints one line. `more` says what was there instead, or how many milliseconds it took. */
export function check(name, passed, more = "") {
  if (!passed) failed++;
  console.log(passed ? "ok  " : "FAIL", name, passed && typeof more !== "number" ? "" : more);
}

/** Runs each part on SQLite and on PostgreSQL at the same time. With words on the command line,
 *  only those parts run whose names have one of them. A part gets what's `given`, its server and
 *  the name of the database. */
export async function onBoth(parts, ...given) {
  const words = process.argv.slice(2);
  const chosen = Object.entries(parts).filter(([part]) => !words.length || words.some((word) => part.includes(word)));
  mkdirSync("build", { recursive: true });
  const folder = mkdtempSync(resolve("build/test-"));
  const databases = [
    ["SQLite", `sqlite:${join(folder, "admin.db")}`, inSqlite(join(folder, "admin.db"))],
    ["PostgreSQL", `postgres:${process.env.POSTGRES_SOCKET}`, inPostgres(process.env.POSTGRES_SOCKET)],
  ];
  try {
    await Promise.all(databases.map(async ([name, database, sql]) => {
      const uploads = join(folder, name);
      const server = Object.assign(await admin(database, folder, { uploads }), {
        sql,
        /** For the files of the test itself. */
        folder,
        /** The names in the folder for uploads. */
        uploads: () => (existsSync(uploads) ? readdirSync(uploads) : []),
      });
      for (const [part, run] of chosen) {
        const late = pause(60_000).then(() => { throw new Error("this takes more than a minute"); });
        await Promise.race([run(...given, server, name), late]).catch((error) => check(`${name}: ${part}: ${error.message}`, false, error.stack));
      }
      await server.stop();
      if (failed) console.log(server.said());
    }));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  console.log(failed ? `${failed} FAILED` : "all passed");
  return failed ? 1 : 0;
}

/** Runs a statement beside the server. It returns the rows as lists of texts, with "" for NULL. */
const inSqlite = (file) => (text) => {
  const database = new DatabaseSync(file, { timeout: 5000 });
  try {
    return database.prepare(text).all().map((row) => Object.values(row).map((cell) => String(cell ?? "")));
  } finally {
    database.close();
  }
};

const inPostgres = (socket) => (text) =>
  execFileSync(join(process.env.POSTGRES_BIN, "psql"), ["-XqAt", "-F", "\x1f", "-R", "\x1e", "-v", "ON_ERROR_STOP=1", "-h", dirname(socket), "-U", "admin", "-d", "postgres", "-c", text], { encoding: "utf8" })
    .replace(/\n$/, "").split("\x1e").filter((row) => row !== "").map((row) => row.split("\x1f"));
