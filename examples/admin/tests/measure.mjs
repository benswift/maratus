// Measure the admin on SQLite and then on PostgreSQL: the response times, the amount of transferred
// data, and the resources that are used for thousands of open pages.
//
//     maratus build --release
//     ADMIN=build/release/admin maratus postgres run node tests/measure.mjs
//
// The test fails if a number is above its limit.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { admin, pause } from "./tools/admin.mjs";
import { visitor } from "./tools/visitor.mjs";

let failed = 0;
const say = (name, value, unit, limit = Infinity) => {
  const fine = value <= limit, shown = value < 10 ? value.toFixed(1) : Math.round(value).toLocaleString("en");
  if (!fine) failed++;
  console.log(`  ${name.padEnd(58)}${shown.padStart(8)} ${unit}${fine ? "" : `, over the limit of ${limit}`}`);
};
const size = (value) => Buffer.byteLength(typeof value === "string" ? value : JSON.stringify(value));
const versionIn = (html) => /name="form\.version" value="(\d+)"/.exec(html)[1];
const until = async (done) => { while (!done()) await pause(2); };
/** Call a function many times, with 20 calls in parallel. */
const crowd = async (count, make) => {
  const all = [];
  while (all.length < count) all.push(...await Promise.all(Array.from({ length: 20 }, make)));
  return all;
};

/** Change the position of a person in a separate request. */
const change = async (who, id, job) => {
  const { text } = await who.request("GET", `/people/${id}/edit`);
  const saved = await who.request("POST", `/people/${id}/edit`, { form: { "form.version": versionIn(text), "form.do": "save", job } });
  if (saved.status !== 303) throw new Error(`the change isn't saved: ${saved.status}`);
};

async function pages(ada) {
  for (const path of ["/people", "/people/2", "/people/2/edit"]) {
    const from = performance.now();
    for (let i = 0; i < 300; i++) await ada.request("GET", path);
    say(`${path}, one after the other`, (performance.now() - from) / 300, "ms");
  }
  const from = performance.now();
  for (let i = 0; i < 100; i++) await change(ada, 2, `Position ${i}`);
  say("opening a form and saving it", (performance.now() - from) / 100, "ms");
}

async function sizes(server, vera, edda) {
  const list = await vera.open("/people"), form = await edda.open("/people/2/edit");
  say("the list of people as HTML", size(list.html), "bytes");
  say("the page that is sent for the connection", size(list.page), "bytes");
  say("a form as HTML", size(form.html), "bytes");
  say("the page that is sent for the connection", size(form.page), "bytes");
  const version = versionIn(form.html), about = (name, job) => form.event(name, { "form.version": version, job, _target: "job" });
  say("the response to a typed text", size(await about("typed", "Reader in Loops")), "bytes", 1000);
  await about("typed", "x".repeat(300));
  say("the response when the focus leaves a field with a text that's too long", size(await about("left", "x".repeat(300))), "bytes", 1000);
  say("the response without a change", size(await about("left", "x".repeat(300))), "bytes", 200);
  await edda.request("POST", "/people/2/edit", { form: { "form.version": version, "form.do": "save", job: "Reader in Loops" } });
  await until(() => list.news.length && form.news.length);
  say("a changed row, for a list", size(list.news[0]), "bytes", 1000);
  say("the same, for an open form", size(form.news[0]), "bytes", 3000);
  list.close();
  form.close();
}

async function many(server, vera, ada) {
  const before = server.memory(), open = await crowd(1000, () => vera.open("/people"));
  say("each of 1,000 open lists", (server.memory() - before) * 1024 / 1000, "kB", 200);
  for (const [name, times] of [["a change", 1], ["ten changes", 10]]) {
    const waits = [], seen = open.map((page) => page.news.length);
    let on = true;
    const others = (async () => {
      while (on) {
        const from = performance.now();
        await ada.request("GET", "/tags");
        waits.push(performance.now() - from);
        await pause(5);
      }
    })();
    const from = performance.now();
    for (let i = 0; i < times; i++) await change(ada, 2 + i, `${name}, number ${i}`);
    const last = `${name}, number ${times - 1}`;
    await until(() => open.every((page, i) => page.news.length > seen[i] && JSON.stringify(page.news.slice(seen[i])).includes(last)));
    say(`until all of them have ${name}`, performance.now() - from, "ms");
    on = false;
    await others;
    say("the longest response time of other requests in the meantime", Math.max(...waits), "ms", 250);
  }
  for (const page of open) page.close();
  await Promise.all(open.map((page) => page.gone));
}

async function leaving(server, vera) {
  const rounds = [];
  for (let round = 0; round < 4; round++) {
    await crowd(1000, async () => { const page = await vera.open("/people/2"); page.close(); await page.gone; });
    vera.received.length = 0;
    rounds.push(server.memory());
  }
  say("memory after 1,000 pages were opened and closed", rounds[0], "MB");
  say("after 4,000", rounds[3], "MB", rounds[0] + 5);
  await crowd(5000, async () => { await vera.request("GET", "/people/2"); vera.received.length = 0; });
  say("after 5,000 pages without a connection", server.memory(), "MB", rounds[0] + 5);
  await crowd(2000, async () => {
    const stop = new AbortController();
    const asked = fetch(`${server.address}/people`, { headers: { cookie: vera.cookie }, signal: stop.signal }).catch(() => {});
    setTimeout(() => stop.abort(), Math.random() * 10);
    await asked;
  });
  say("after 2,000 cancelled requests", server.memory(), "MB", rounds[0] + 5);
}

mkdirSync("build", { recursive: true });
const folder = mkdtempSync(resolve("build/measure-"));
try {
  for (const [name, database] of [["SQLite", `sqlite:${join(folder, "admin.db")}`], ["PostgreSQL", `postgres:${process.env.POSTGRES_SOCKET}`]]) {
    console.log(name);
    const server = await admin(database, folder, { uploads: join(folder, name) });
    say("memory at the start", server.memory(), "MB");
    const [vera, edda, ada] = await Promise.all([1, 2, 4].map((account) => visitor(server, account)));
    await pages(ada);
    await sizes(server, vera, edda);
    await many(server, vera, ada);
    await leaving(server, vera);
    await server.stop();
  }
} finally {
  rmSync(folder, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
