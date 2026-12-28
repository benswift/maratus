// The framework in a real Chrome, and in a Firefox if there's one: pages that load again while
// somebody works on them, and live pages that two people have open.
//
//     node tests/browser.mjs COMMAND COUNTER
//
// COMMAND is cinchweb, and COUNTER is tests/programs/counter.cinch, built.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chrome, whichChrome } from "./tools/chrome.mjs";
import { firefox, whichFirefox } from "./tools/firefox.mjs";

const [command, counter] = process.argv.slice(2).map((file) => resolve(file));
if (!whichChrome()) {
  console.log("There's no Chrome here. Set CHROME to one");
  process.exit(77);
}
let failed = 0, where = "";
const check = (name, passed, more = "") => {
  if (!passed) failed++;
  console.log(passed ? "ok  " : "FAIL", `${where}, ${name}`, more);
};
const pause = (time) => new Promise((done) => setTimeout(done, time));

/** Starts a server, and waits until it says where it is. */
async function start(program, words, options = {}) {
  const child = spawn(program, words, { stdio: ["ignore", "pipe", "pipe"], ...options });
  process.once("exit", () => child.kill());
  const gone = new Promise((done) => child.once("exit", done));
  const address = await new Promise((done, stop) => {
    let said = "";
    const hear = (data) => {
      said += data;
      const found = /http:\/\/[\w.]+:\d+/.exec(said);
      if (found) done(found[0]);
    };
    child.stdout.on("data", hear);
    child.stderr.on("data", hear);
    child.once("exit", () => stop(new Error(`${program} ended: ${said}`)));
  });
  return { address, stop: () => (child.kill(), gone) };
}

const text = (selector, wanted) => document.querySelector(selector)?.textContent.includes(wanted);
const complaint = (wanted) => document.querySelector("cinchweb-problems")?.shadowRoot.textContent.includes(wanted);

async function developing(browser, folder) {
  await new Promise((done) => spawn(command, ["new", "garden"], { cwd: folder }).once("exit", done));
  const garden = join(folder, "garden"), hello = join(garden, "content/posts/hello.md");
  const server = await start(command, ["dev", "--port", "0"], { cwd: garden });
  const front = await browser.open(server.address + "/");
  const post = await browser.open(server.address + "/posts/hello/");
  await pause(300);
  check("dev: pages without complaints", front.problems.length + post.problems.length === 0, [...front.problems, ...post.problems].join("\n"));

  await front.run(() => { window.mark = "still here"; });
  const source = readFileSync(hello, "utf8");
  writeFileSync(hello, source + "\nMore words.\n");
  const took = await post.until(text, { given: ["main", "More words."] });
  check("dev: a saved post shows by itself", took < 2000, `after ${took} ms`);
  await pause(300);
  check("dev: a page that hasn't changed stays", await front.run(() => window.mark === "still here"));

  writeFileSync(hello, source.replace("---\n", "---\ndate: [what\n"));
  await post.until(complaint, { given: ["content/posts/hello.md:"] });
  check("dev: a mistake shows above the page", await post.run(text, "main", "More words."));
  await front.until(complaint, { given: ["content/posts/hello.md:"] });
  check("dev: on every page", true);
  writeFileSync(hello, source.replace(/^title: .*$/m, "title: Another title"));
  await post.until(text, { given: ["h1", "Another title"] });
  await post.until(() => !document.querySelector("cinchweb-problems"));
  await front.until(text, { given: ["main", "Another title"] });
  check("dev: and goes when it's right again, and the list has the new title", true);

  writeFileSync(join(garden, "content/posts/long.md"), "---\ntitle: Long\ndate: 2026-01-01\n---\n\n" + "A paragraph.\n\n".repeat(200));
  await pause(500);
  await post.go(server.address + "/posts/long/");
  await post.run(() => window.scrollTo({ top: 1500, behavior: "instant" }));
  writeFileSync(join(garden, "content/posts/long.md"), "---\ntitle: Longer\ndate: 2026-01-01\n---\n\n" + "A paragraph.\n\n".repeat(200));
  await post.until(text, { given: ["h1", "Longer"] });
  await post.until(() => Math.abs(window.scrollY - 1500) < 200);
  check("dev: a page stays where it was scrolled to", true);

  const { port } = new URL(server.address);
  await server.stop();
  renameSync(join(garden, "content/posts/long.md"), join(garden, "content/posts/longest.md"));
  const second = await start(command, ["dev", "--port", port], { cwd: garden });
  await front.until(() => document.querySelector('main a[href="/posts/longest/"]'));
  check("dev: pages come back after a restart", true);
  await second.stop();
}

async function living(browser) {
  const server = await start(counter, ["0"]);
  const url = server.address + "/";
  const ada = await browser.open(url), ben = await browser.open(url);
  const connected = () => document.documentElement.dataset.live === "connected" && document.querySelector("[data-phx-main], [data-phx-session]") !== null;
  await Promise.all([ada.until(connected), ben.until(connected)]);
  await pause(200);

  // Everything that belongs to the reader and not to the server
  await ben.click("#name");
  await ben.type(" and what I haven't saved");
  await ben.run(() => {
    window.mark = "still here";
    window.field = document.querySelector("#name");
    window.field.setSelectionRange(2, 5);
    const own = document.querySelector("#own");
    own.append(Object.assign(document.createElement("b"), { textContent: "drawn by a script" }));
    document.querySelector("#mine").value = "mine";
  });
  const kept = () => {
    const field = document.querySelector("#name");
    return {
      page: window.mark === "still here", element: field === window.field, focus: document.activeElement === field,
      selection: `${field.selectionStart}-${field.selectionEnd}`, text: field.value,
      own: document.querySelector("#own").textContent, mine: document.querySelector("#mine").value,
    };
  };
  const wanted = JSON.stringify({ page: true, element: true, focus: true, selection: "2-5", text: "Ada and what I haven't saved", own: "drawn by a script", mine: "mine" });

  await ada.click("#more");
  await ada.until(() => document.querySelector("#count").textContent === "2");
  const took = await ben.until(() => document.querySelector("#heard").textContent === "1");
  check("live: another person's change arrives", took < 1000, `after ${took} ms`);
  check("live: and leaves text, focus, selection and the browser's own elements", JSON.stringify(await ben.run(kept)) === wanted, JSON.stringify(await ben.run(kept)));
  check("live: each page has its own state", await ben.run(() => document.querySelector("#count").textContent === "0"));
  const agree = async (when) => {
    const wrong = (await Promise.all([ada, ben].map((page) => page.differences()))).flat();
    check(`live: the pages are what the server has sent${when}`, !wrong.length, wrong.join("\n"));
  };
  await agree("");

  const { port } = new URL(server.address);
  await server.stop();
  await Promise.all([ada, ben].map((page) => page.until(() => document.documentElement.dataset.live === "disconnected")));
  const second = await start(counter, [port]);
  const back = await Promise.all([ada, ben].map((page) => page.until(connected, { limit: 20_000 })));
  await pause(300);
  check("live: both come back after a restart", Math.max(...back) < 10_000, `after ${back.join(" and ")} ms`);
  check("live: with everything in its place", JSON.stringify(await ben.run(kept)) === wanted, JSON.stringify(await ben.run(kept)));
  await ben.press("Enter");
  await ben.until(text, { given: ["#shown", "Ada and what I haven't saved"] });
  check("live: and what was typed can be saved", true);
  await ada.click("#more");
  await Promise.all([ada.until(() => document.querySelector("#count").textContent === "2"), ben.until(() => document.querySelector("#heard").textContent === "1")]);
  check("live: news arrive again", true);
  await agree(", also after a restart");

  // tests/programs/connection.cinch is a model of these two.
  const before = await ada.run(() => Number(document.querySelector("#count").textContent));
  await ada.run(() => {
    const socket = window.cinchwebSocket, hear = socket.conn.onmessage;
    for (const one of socket.channels) one.timeout = 50;
    socket.conn.onmessage = (event) => setTimeout(() => hear(event), 400);
  });
  await ada.click("#more");
  await ada.until(() => document.querySelector("#heard").textContent === "2");
  check("live: an answer that comes too late still counts", await ada.run((count) => document.querySelector("#count").textContent === String(count + 2), before),
    await ada.run(() => document.querySelector("#count").textContent));
  const heard = await ada.run(() => {
    const change = (join) => window.cinchwebSocket._onMessage(JSON.stringify([join, null, "lv:live", "diff", { 1: "99" }]));
    const now = () => document.querySelector("#heard").textContent;
    change("0");
    const old = now();
    change(window.cinchwebSocket.channels[0].joinRef());
    return [old, now()];
  });
  check("live: news for an earlier connection doesn't", heard.join() === "2,99", heard.join());
  await second.stop();
}

const folder = mkdtempSync(join(tmpdir(), "cinchweb-"));
const browsers = { Chrome: chrome };
if (whichFirefox()) browsers.Firefox = firefox;
else console.log("There's no Firefox here, so only Chrome looks at the pages. FIREFOX can name one");
try {
  for (const [name, open] of Object.entries(browsers)) {
    where = name;
    const browser = await open(), own = join(folder, name);
    mkdirSync(own);
    for (const part of [() => developing(browser, own), () => living(browser)]) {
      await part().catch((error) => check(error.message, false, error.stack));
    }
    await browser.close();
  }
} finally {
  rmSync(folder, { recursive: true, force: true });
}
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
