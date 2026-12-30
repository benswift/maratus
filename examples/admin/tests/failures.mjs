// What people see when the database is locked, gone or hanging or the disk is full, and what's
// left when the program is killed:
//
//     maratus build && maratus postgres run node tests/failures.mjs [PART]...
//
// It stops and starts that PostgreSQL, so nothing else should use it.
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pause } from "./tools/admin.mjs";
import { check, onBoth } from "./tools/parts.mjs";
import { picture } from "./tools/picture.mjs";
import { visitor } from "./tools/visitor.mjs";

const bin = (name, ...words) => execFileSync(join(process.env.POSTGRES_BIN, name), words, { stdio: "pipe", encoding: "utf8" });
const data = process.env.POSTGRES_DATA, sockets = dirname(process.env.POSTGRES_SOCKET);

/** The processes of PostgreSQL, with the first one first. */
const processes = () => {
  const first = readFileSync(join(data, "postmaster.pid"), "utf8").split("\n")[0];
  return [first, ...execFileSync("pgrep", ["-P", first], { encoding: "utf8" }).trim().split("\n")].map(Number);
};

const postgres = {
  stop: () => bin("pg_ctl", "-D", data, "-m", "immediate", "-w", "stop"),
  start: () => bin("pg_ctl", "-D", data, "-l", join(data, "../server.log"), "-o", `-k ${sockets} -c listen_addresses= -c fsync=off`, "-w", "start"),
  signal: (signal) => processes().forEach((one) => process.kill(one, signal)),
};

/** Lets nobody else change people, until the function that it gives is called. */
const lock = {
  SQLite: async (server) => {
    const other = new DatabaseSync(join(server.folder, "admin.db"), { timeout: 5000 });
    other.exec("BEGIN IMMEDIATE");
    return () => other.close();
  },
  PostgreSQL: async () => {
    const other = spawn(join(process.env.POSTGRES_BIN, "psql"), ["-XqAt", "-h", sockets, "-U", "admin", "-d", "postgres"], { stdio: ["pipe", "pipe", "inherit"] });
    other.stdin.write("BEGIN; LOCK TABLE person IN EXCLUSIVE MODE; SELECT 'locked';\n");
    await new Promise((done) => other.stdout.once("data", done));
    return () => new Promise((done) => { other.once("exit", done); other.stdin.end("ROLLBACK;\n"); });
  },
};

/** Lets the server write files up to this size, as if the disk was full after that. */
const limit = (server, size) => execFileSync("prlimit", ["--pid", String(server.pid), `--fsize=${size}:unlimited`]);
/** Only Linux can do that to a program that runs already. */
const cannotLimit = (name, part) => process.platform !== "linux" && (console.log(`skip ${name}: ${part}: this needs Linux`), true);

/** Makes every change fail, until the function that it gives is called. SQLite can still read. */
const breakdown = {
  SQLite: async (server) => {
    limit(server, 1024);
    return () => limit(server, "unlimited");
  },
  PostgreSQL: async () => {
    postgres.stop();
    return () => postgres.start();
  },
};

const until = async (true_, limit = 10_000) => {
  const end = performance.now() + limit;
  while (!await true_()) {
    if (performance.now() > end) return false;
    await pause(20);
  }
  return true;
};
const timed = async (promise) => { const from = performance.now(), value = await promise; return [value, Math.round(performance.now() - from)]; };
const versionIn = (page) => /name="form\.version" value="(\d+)"/.exec(page.html ?? page.text)?.[1];
const save = (page, fields) => page.event("save", [...Object.entries({ "form.version": versionIn(page), "form.do": "save", ...fields }), ...Object.keys(fields).map((name) => ["_target", name])]);
const plain = (html) => html.replaceAll("&#39;", "'").replaceAll("&amp;", "&");
const says = (answer, text) => plain(typeof answer === "string" ? answer : JSON.stringify(answer)).includes(text);
const person = (server, id) => server.sql(`SELECT name, version FROM person WHERE id = ${id}`)[0].join(" ");

const parts = {
  async "a lock"(server, name) {
    const [edda, vera] = await Promise.all([visitor(server, 2), visitor(server, 1)]);
    const form = await edda.open("/people/2/edit"), before = person(server, 2);
    const release = await lock[name](server);
    const saving = timed(save(form, { name: "Too early" }));
    const [list, waited] = await timed(vera.request("GET", "/people"));
    const [late, took] = await saving;
    check(`${name}: a save gives up when another program has the lock`, says(late, "so nothing has changed. Try again") && person(server, 2) === before, `${took} ms ${JSON.stringify(late).slice(0, 300)}`);
    check(`${name}: and others wait no longer than that`, list.status === 200 && waited < took + 500, waited);
    const posted = await edda.request("POST", "/people/2/edit", { form: { "form.version": versionIn(form), "form.do": "save", name: "From a browser without scripts" } });
    check(`${name}: a form without scripts comes back with what was typed`, posted.status === 422 && says(posted.text, "so nothing has changed. Try again") && says(posted.text, "From a browser without scripts"), `${posted.status} ${posted.text.slice(0, 200)}`);
    await release();
    const second = await save(form, { name: "After the lock" });
    check(`${name}: the same form can be saved once the lock is gone`, person(server, 2).startsWith("After the lock"), JSON.stringify(second).slice(0, 300));
    form.close();
  },

  async "a breakdown"(server, name) {
    if (name === "SQLite" && cannotLimit(name, "a breakdown")) return;
    const [edda, vera] = await Promise.all([visitor(server, 2), visitor(server, 1)]);
    const [form, list, record] = await Promise.all([edda.open("/people/3/edit"), vera.open("/people"), vera.open("/people/3")]);
    const before = person(server, 3), canRead = name === "SQLite";
    const repair = await breakdown[name](server);
    const [late, took] = await timed(save(form, { name: "Into the void" }));
    check(`${name}: a save says that the database isn't answering`, says(late, "The database isn't available, so nothing has changed"), `${took} ms ${JSON.stringify(late).slice(0, 300)}`);
    const [page, posted, signed] = await Promise.all([
      vera.request("GET", "/people"),
      edda.request("POST", "/people/3/edit", { form: { "form.version": versionIn(form), "form.do": "save", name: "Into the void" } }),
      vera.request("POST", "/sign-in", { form: { account: "3" } }),
    ]);
    check(`${name}: pages ${canRead ? "can still be read" : "say so with a 503, and when to try again"}`, canRead ? page.status === 200 : page.status === 503 && page.headers.get("retry-after") === "5" && says(page.text, "<h1>Not available at the moment</h1>") && says(page.text, "/admin.css"), `${page.status} ${page.text.slice(0, 300)}`);
    check(`${name}: so do posted forms, and signing in`, posted.status === (canRead ? 422 : 503) && signed.status === 503, `${posted.status} ${signed.status}`);
    const opened = canRead ? null : await vera.open("/people/3").catch((error) => error.message);
    if (!canRead) check(`${name}: nobody can open a live page meanwhile`, says(opened, "503"), JSON.stringify(opened));
    await repair();
    check(`${name}: nothing has changed`, person(server, 3) === before, person(server, 3));
    const again = await save(form, { name: "After the breakdown" });
    check(`${name}: the same form can be saved at once when the database is back`, person(server, 3).startsWith("After the breakdown"), JSON.stringify(again).slice(0, 300));
    check(`${name}: and pages that were open the whole time show it`, await until(() => says(list.news, "After the breakdown") && says(record.news, "After the breakdown")), JSON.stringify([list.news, record.news]).slice(0, 600));
    for (const one of [form, list, record]) one.close();
  },

  async "news that can't be read"(server, name) {
    const [ada, vera] = await Promise.all([visitor(server, 4), visitor(server, 1)]);
    const [publication, tag] = server.sql("SELECT publication_id, tag_id FROM publication_tag JOIN publication ON id = publication_id WHERE state = 'published' ORDER BY 1, 2 LIMIT 1")[0];
    const record = await vera.open(`/publications/${publication}`);
    const version = () => server.sql(`SELECT version FROM tag WHERE id = ${tag}`)[0][0];
    // The page shows the authors too, and a change to a tag doesn't read them.
    server.sql("ALTER TABLE authorship RENAME TO hidden");
    const renamed = await ada.request("POST", `/tags/${tag}/edit`, { form: { "form.version": version(), "form.do": "save", name: "Renamed meanwhile" } });
    check(`${name}: a page that can't read its news says so`, renamed.status === 303 && await until(() => says(record.news, "This page may be out of date")), `${renamed.status} ${JSON.stringify(record.news).slice(0, 300)}`);
    await pause(3500);
    check(`${name}: and says it once`, record.news.length === 1, JSON.stringify(record.news).slice(0, 600));
    server.sql("ALTER TABLE hidden RENAME TO authorship");
    const [caught, took] = await timed(until(() => says(record.news, "Renamed meanwhile")));
    check(`${name}: it catches up by itself afterwards`, caught && took < 4000, caught ? took : JSON.stringify(record.news).slice(0, 600));
    const quiet = record.news.length;
    await pause(3500);
    check(`${name}: and then stops trying`, record.news.length === quiet && !says(record.news.at(-1), "may be out of date"), JSON.stringify(record.news.slice(quiet)));
    record.close();
  },

  async "a full disk"(server, name) {
    if (cannotLimit(name, "a full disk")) return;
    const edda = await visitor(server, 2), before = server.uploads().length;
    const form = await edda.request("GET", "/people/4/portrait");
    const send = () => {
      const body = new FormData();
      body.set("form.version", versionIn(form));
      body.set("portrait", new Blob([picture(900, 600, "teal")], { type: "image/png" }), "portrait.png");
      return edda.request("POST", "/people/4/portrait", { body });
    };
    limit(server, 1024);
    const full = await send();
    limit(server, "unlimited");
    check(`${name}: a picture that doesn't fit on the disk isn't kept`, full.status === 422 && says(full.text, "The picture can't be saved at the moment") && server.uploads().length === before, `${full.status} ${server.uploads()}`);
    const kept = await send();
    check(`${name}: and can be sent again once there's room`, kept.status === 303 && server.uploads().length === before + 1, `${kept.status} ${server.uploads()}`);
  },

  async "a database that restarts"(server, name) {
    if (name === "SQLite") return;
    const [edda, vera] = await Promise.all([visitor(server, 2), visitor(server, 1)]);
    const form = await edda.open("/people/5/edit");
    postgres.stop();
    postgres.start();
    const list = await vera.request("GET", "/people");
    check(`${name}: a restart between two requests changes nothing`, list.status === 200, list.status);

    // Break the connection of a save that waits for a lock.
    const release = await lock[name](server), before = person(server, 5);
    const saving = save(form, { name: "Cut off" });
    await until(() => server.sql("SELECT count(*) FROM pg_stat_activity WHERE application_name = 'maratus' AND wait_event_type = 'Lock'")[0][0] === "1");
    server.sql("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = 'maratus'");
    const [cut, took] = await timed(saving);
    await release();
    check(`${name}: a save whose connection breaks changes nothing`, says(cut, "nothing has changed") && person(server, 5) === before && took < 500, `${took} ms ${JSON.stringify(cut).slice(0, 300)}`);
    await save(form, { name: "On a new connection" });
    check(`${name}: and works on a new connection`, person(server, 5).startsWith("On a new connection"), person(server, 5));
    form.close();
  },

  async "a database that hangs"(server, name) {
    if (name === "SQLite") return;
    const vera = await visitor(server, 1);
    postgres.signal("SIGSTOP");
    const [first, long] = await timed(vera.request("GET", "/people"));
    check(`${name}: a request gives up after three seconds`, first.status === 503 && long < 4000, long);
    const waits = [];
    for (const end = performance.now() + 6000; performance.now() < end;) {
      const [page, took] = await timed(fetch(`${server.address}/_maratus/theme.css`));
      const [, other] = await timed(vera.request("GET", "/people"));
      waits.push(took, other);
      await pause(50);
    }
    const waited = Math.round(waits.reduce((sum, one) => sum + one, 0));
    check(`${name}: and then most requests don't wait at all`, waited < 2500 && Math.max(...waits) < 1500, `${waited} ms of 6000, at most ${Math.max(...waits)}`);
    postgres.signal("SIGCONT");
    const [back, took] = await timed(until(async () => (await vera.request("GET", "/people")).status === 200, 15_000));
    check(`${name}: they work again soon after it goes on`, back, took);
  },

  async "a program that's killed"(server, name) {
    const ada = await visitor(server, 4);
    // Everybody gets one new name after the other, with the version that it leads to.
    const last = new Map(server.sql("SELECT id, version FROM person"));
    let answered = 0;
    const saving = [...last.keys()].map(async (id) => {
      for (;;) {
        const version = Number(last.get(id));
        const saved = await ada.request("POST", `/people/${id}/edit`, { form: { "form.version": version, "form.do": "save", name: `Number ${id}.${version + 1}` } }).catch(() => null);
        if (saved?.status !== 303) return saved?.status ?? "cut off";
        last.set(id, version + 1);
        answered++;
      }
    });
    await until(() => answered >= 100);
    await server.stop("SIGKILL");
    const ends = await Promise.all(saving);
    await server.start();
    const wrong = server.sql("SELECT id, version, name FROM person").filter(([id, version, now]) => now !== `Number ${id}.${version}` || version < last.get(id) || version > last.get(id) + 1);
    check(`${name}: every save that was answered is there after a kill, and none is half done`, !wrong.length && answered >= 100 && ends.every((one) => one === "cut off"), `${answered} answered, ${ends}, ${JSON.stringify(wrong)}`);
    check(`${name}: and people are still signed in`, (await ada.request("GET", "/people")).status === 200);
  },
};

process.exit(await onBoth(parts));
