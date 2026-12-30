// Run the admin with many simulated users for some time, on SQLite and on PostgreSQL in parallel,
// and check whether the memory, the number of open files or the response times increase:
//
//     maratus build --release
//     ADMIN=build/release/admin maratus postgres run node tests/soak.mjs [MINUTES]
//
// There is a line for each minute, and the test fails if the last ones are worse than the second.
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { admin, pause } from "./tools/admin.mjs";
import { picture } from "./tools/picture.mjs";
import { visitor } from "./tools/visitor.mjs";

const minutes = Number(process.argv[2] ?? 10),
  open = 200;
const paths = [
  "/people",
  "/people?q=a&sort=-name",
  "/people/2",
  "/people/2/edit",
  "/publications",
  "/publications?authors=2",
  "/publications/1",
  "/events",
  "/talks",
  "/tags",
];
const versionIn = (html) => /name="form\.version" value="(\d+)"/.exec(html)[1];
const one = (all) => all[Math.floor(Math.random() * all.length)];

async function soak(name, database, folder) {
  const server = await admin(database, folder, { uploads: join(folder, name) });
  const files = () => readdirSync(`/proc/${server.pid}/fd`).length;
  const atStart = files(),
    people = await Promise.all([1, 2, 4].map((account) => visitor(server, account))),
    ada = people[2];
  const done = {
      pages: 0,
      opened: 0,
      saved: 0,
      pictures: 0,
      "too late": 0,
      "cut off": 0,
      "signed in": 0,
    },
    wrong = new Map();
  let on = true,
    waits = [];

  /** Repeat an action until the time is over, and count the errors. */
  const always = async (every, act) => {
    while (on) {
      try {
        await act();
      } catch (error) {
        if (on) wrong.set(error.message, (wrong.get(error.message) ?? 0) + 1);
      }
      await pause(every * (0.5 + Math.random()));
    }
  };
  // Not all entries are visible to everybody.
  const own = new Map();
  for (const who of people) {
    const all = await Promise.all(paths.map((path) => who.request("GET", path)));
    own.set(who, paths.filter((_, at) => all[at].status === 200));
  }
  const anywhere = (who) => one(own.get(who));
  const visit = async (who) => {
    const path = anywhere(who),
      from = performance.now(),
      { status } = await who.request("GET", path);
    waits.push(performance.now() - from);
    who.received.length = 0;
    done.pages++;
    if (status !== 200) throw new Error(`${path}: ${status}`);
  };
  const save = async (id, fields) => {
    const { text } = await ada.request("GET", `/people/${id}/edit`);
    count(
      "saved",
      await ada.request("POST", `/people/${id}/edit`, {
        form: { "form.version": versionIn(text), "form.do": "save", ...fields },
      }),
    );
  };
  /**
   * Two changes of one person can happen at the same time. The page then has to contain a message
   * that the second one isn't saved.
   */
  const count = (what, { status, text }) => {
    if (status === 303) done[what]++;
    else if (status === 422 && /has changed|same moment/.test(text)) done["too late"]++;
    else throw new Error(`${what}: ${status} ${/class="notice bad">.*?<\/span>([^<]*)/.exec(text)?.[1]}`);
  };

  const pages = [];
  const come = async () => {
    const who = one(people),
      page = await who.open(anywhere(who));
    done.opened++;
    pages.push(page);
  };
  while (pages.length < open) await Promise.all(Array.from({ length: 20 }, come));

  const small = picture(20, 20, 7);
  const work = [
    ...[1, 2, 3, 4].map(() => always(20, () => visit(one(people)))),
    // A person leaves, in some cases without closing the connection, and another one arrives.
    ...[1, 2].map(() =>
      always(50, async () => {
        pages.splice(Math.floor(Math.random() * pages.length), 1)[0].close();
        await come();
      }),
    ),
    ...[1, 2].map(() =>
      always(200, () =>
        save(2 + Math.floor(Math.random() * 4), {
          job: `Position ${Math.floor(Math.random() * 1000)}`,
        }),
      ),
    ),
    // Somebody types in a form for a row that is also changed by others.
    always(100, async () => {
      const page = one(pages);
      if (page.html.includes('name="form.version"'))
        await page.event("typed", { job: "Reader", _target: "job" });
      page.news.length = 0;
    }),
    always(100, async () => {
      const stop = new AbortController();
      setTimeout(() => stop.abort(), Math.random() * 10);
      await fetch(`${server.address}/people`, {
        headers: { cookie: ada.cookie },
        signal: stop.signal,
      })
        .then((answer) => answer.text())
        .catch(() => {});
      done["cut off"]++;
    }),
    always(2000, async () => {
      const { text } = await ada.request("GET", "/people/3/portrait"),
        form = new FormData();
      form.set("form.version", versionIn(text));
      form.set("portrait", new Blob([small], { type: "image/png" }), "small.png");
      count("pictures", await ada.request("POST", "/people/3/portrait", { body: form }));
    }),
    always(500, async () => {
      await visitor(server, 1);
      done["signed in"]++;
    }),
  ];

  const seen = [];
  for (let minute = 1; minute <= minutes; minute++) {
    await pause(60_000);
    const all = waits.sort((a, b) => a - b),
      at = (share) => all[Math.floor(all.length * share)] ?? 0;
    waits = [];
    seen.push({ memory: server.memory(), files: files(), median: at(0.5), late: at(0.99) });
    const now = seen.at(-1);
    console.log(
      `${name.padEnd(10)} minute ${String(minute).padStart(2)}: ${Math.round(now.memory)} MB, ${now.files} files, ${all.length} pages in ${now.median.toFixed(1)} ms, 1% after ${now.late.toFixed(1)} and the last after ${at(0.9999).toFixed(0)}`,
    );
  }
  on = false;
  await Promise.all(work);
  for (const page of pages) page.close();
  await Promise.all(pages.map((page) => page.gone));
  // In Node, the connections of requests remain open for some time.
  for (let i = 0; i < 60 && files() > atStart; i++) await pause(500);
  console.log(
    `${name.padEnd(10)} at the end: ${Math.round(server.memory())} MB, ${files()} files, ${Object.entries(
      done,
    )
      .map(([what, count]) => `${count} ${what}`)
      .join(", ")}`,
  );

  const second = seen[1] ?? seen[0],
    last = seen.at(-1);
  const worse = [
    ...[...wrong].map(([what, times]) => `${what} (${times} times)`),
    last.memory > second.memory + 10 && "the memory increases continually",
    files() > atStart && `${files()} files are open, and ${atStart} were at the start`,
    last.late > Math.max(20, second.late * 2) && "the response times increase continually",
  ].filter(Boolean);
  for (const what of worse) console.log(`FAIL ${name}: ${what}`);
  await server.stop();
  return worse.length;
}

mkdirSync("build", { recursive: true });
const folder = mkdtempSync(resolve("build/soak-"));
let failed = 0;
try {
  const both = ["sqlite", "postgres"].map((name) => join(folder, name));
  for (const one of both) mkdirSync(one);
  const found = await Promise.all([
    soak("SQLite", `sqlite:${join(both[0], "admin.db")}`, both[0]),
    soak("PostgreSQL", `postgres:${process.env.POSTGRES_SOCKET}`, both[1]),
  ]);
  failed = found.reduce((sum, count) => sum + count, 0);
} finally {
  rmSync(folder, { recursive: true, force: true });
}
console.log(failed ? `${failed} FAILED` : "passed");
process.exit(failed ? 1 : 0);
