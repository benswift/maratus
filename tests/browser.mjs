// The framework in a real Chrome, and in a Firefox if there's one: pages that load again while
// somebody works on them, and live pages that two people have open.
//
//     node tests/browser.mjs COMMAND COUNTER [PART]...
//
// COMMAND is maratus, and COUNTER is tests/programs/counter.cinch, built. The parts are dev,
// live, notes and forms.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chrome, whichChrome } from "./tools/chrome.mjs";
import { firefox, whichFirefox } from "./tools/firefox.mjs";

const [command, counter] = process.argv.slice(2, 4).map((file) => resolve(file)), words = process.argv.slice(4);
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

const servers = [];
process.once("exit", () => servers.forEach((one) => one.kill()));

/** Starts a server, and waits until it says where it is. */
async function start(program, words, options = {}) {
  const child = spawn(program, words, { stdio: ["ignore", "pipe", "pipe"], ...options });
  servers.push(child);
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
  return { address, pid: child.pid, stop: () => (child.kill(), gone) };
}

const connected = () => document.documentElement.dataset.live === "connected";
const text = (selector, wanted) => document.querySelector(selector)?.textContent.includes(wanted);
const complaint = (wanted) => document.querySelector("maratus-problems")?.shadowRoot.textContent.includes(wanted);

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
  await front.run(() => {
    const late = document.createElement("script");
    Object.assign(late, { src: "/_maratus/dev.js" }).dataset.changes = 0;
    document.head.append(late);
  });
  await front.until(() => !window.mark);
  check("dev: a page from before a change shows it, even if its script came later", true);

  writeFileSync(hello, source.replace("---\n", "---\ndate: [what\n"));
  await post.until(complaint, { given: ["content/posts/hello.md:"] });
  check("dev: a mistake shows above the page", await post.run(text, "main", "More words."));
  await front.until(complaint, { given: ["content/posts/hello.md:"] });
  check("dev: on every page", true);
  writeFileSync(hello, source.replace(/^title: .*$/m, "title: Another title"));
  await post.until(text, { given: ["h1", "Another title"] });
  await post.until(() => !document.querySelector("maratus-problems"));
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
  const notice = () => document.querySelector("body > [role=alert]")?.textContent ?? "";
  const said = await ada.until(() => document.querySelector("body > [role=alert]"));
  check("live: after two seconds without a connection, a page says so", said > 1500 && said < 3500 && (await ada.run(notice)).startsWith("The connection is gone."), `after ${said} ms`);
  const second = await start(counter, [port]);
  const back = await Promise.all([ada, ben].map((page) => page.until(connected, { limit: 20_000 })));
  await pause(300);
  check("live: both come back after a restart", Math.max(...back) < 10_000, `after ${back.join(" and ")} ms`);
  check("live: and don't say that any more", (await ada.run(notice)) + (await ben.run(notice)) === "");
  check("live: with everything in its place", JSON.stringify(await ben.run(kept)) === wanted, JSON.stringify(await ben.run(kept)));
  await ben.press("Enter");
  await ben.until(text, { given: ["#shown", "Ada and what I haven't saved"] });
  check("live: and what was typed can be saved", true);
  await ada.click("#more");
  await Promise.all([ada.until(() => document.querySelector("#count").textContent === "2"), ben.until(() => document.querySelector("#heard").textContent === "1")]);
  check("live: news arrive again", true);
  await agree(", also after a restart");

  // tests/programs/connection.cinch is a model of this.
  await ada.run(() => {
    line.hear = (_, pass) => {
      window.late = pass;
      line.hear = (_, pass) => pass();
    };
  });
  await ada.click("#more");
  await ada.until(() => Boolean(window.late));
  await ada.run(() => line.cut());
  await ada.until(() => document.documentElement.dataset.live === "disconnected");
  await ada.run(() => line.mend());
  await ada.until(connected);
  const now = () => document.querySelector("#live").innerHTML;
  const shown = await ada.run(now);
  await ada.run(() => window.late());
  check("live: an answer over an earlier connection doesn't count", (await ada.run(now)) === shown && (await ada.run(() => document.querySelector("#count").textContent)) === "0");
  await second.stop();
}

/** Everything else that `live.js` does, on a page that writes down each event. */
async function noting(browser) {
  const server = await start(counter, ["0"]), url = server.address + "/notes";
  const answered = () => document.documentElement.dataset.live === "connected" && !line.asked.length;
  const notes = () => document.querySelector("#notes").textContent;
  /** Opens the page, and does something in it before its script runs. */
  const open = async (first = () => {}) => {
    const page = await browser.open();
    await page.before(() => {
      const calls = (window.calls = []), good = {};
      for (const name of ["mounted", "beforeUpdate", "updated", "destroyed", "disconnected", "reconnected"])
        good[name] = function () { calls.push(`${this.el.id} ${name}${name.endsWith("ed") && this.el.dataset.count ? ` ${this.el.dataset.count}` : ""}`); };
      window.maratusHooks = { good, bad: { mounted() { window.push = this.pushEvent; throw new Error("not mounted"); }, updated() { throw new Error("not updated"); } } };
      // The page asks every 30 seconds whether the server is still there, and waits as long.
      for (const [name, short] of [["setInterval", 300], ["setTimeout", 3000]]) {
        const real = window[name];
        window[name] = (what, time, ...given) => real(what, time === 30_000 ? short : time, ...given);
      }
    });
    await page.before(`() => document.addEventListener("readystatechange", () => document.readyState === "interactive" && (${first})())`);
    await page.go(url);
    await page.until(answered);
    return page;
  };
  const agree = async (page, when) => {
    const wrong = await page.differences();
    check(`notes: the page is what the server has sent ${when}`, !wrong.length, wrong.join("\n"));
  };

  const page = await open(() => {
    document.querySelector("#about").open = true;
  });
  const about = () => {
    const { open, className, dataset, textContent } = document.querySelector("#about");
    return [open, className, dataset.mine, textContent].join();
  };
  await page.run(() => {
    document.querySelector("#about").classList.add("mine");
    document.querySelector("#about").dataset.mine = "yes";
    push("one");
  });
  await page.until(answered);
  check("notes: what somebody has opened stays open, and an attribute of a script stays", (await page.run(about)) === "true,used,yes,About1", await page.run(about));
  await page.run(() => {
    document.querySelector("#about").classList.add("mine");
    document.querySelector("#about").open = false;
    push("two");
  });
  await page.until(answered);
  check("notes: also one that the server has as well, until that changes it", (await page.run(about)) === "false,used mine,yes,About2", await page.run(about));
  await page.run(() => {
    document.querySelector("#about").classList.remove("mine");
    delete document.querySelector("#about").dataset.mine;
  });

  const calls = await page.run(() => window.calls.splice(0));
  check("notes: a hook hears of its element", calls.join() === ["good mounted 0", "gone mounted", "good beforeUpdate", "gone beforeUpdate", "good updated 0", "gone updated", "good reconnected 0", "gone reconnected",
    "good beforeUpdate", "gone beforeUpdate", "good updated 1", "gone destroyed", "good beforeUpdate", "good updated 2"].join(), calls.join());
  check("notes: a mistake in another one is reported, and stops nothing", page.problems.splice(0).filter((one) => /not (mounted|updated)/.test(one)).length === 4, page.problems.join("\n"));

  await page.run(() => {
    const form = new FormData();
    form.append("a", "1&2=3%");
    form.append("a", "é?+ ");
    form.append("b", new File(["x"], "x"));
    push("form", form);
    push("pairs", [["c", 1], ["c", 2]]);
    push("name?&", { d: "" });
  });
  await page.until(answered);
  check("notes: what a script sends arrives as it is", (await page.run(notes)) === "one; two; form a=1&2=3% a=é?+ ; pairs c=1 c=2; name?& d=", await page.run(notes));

  // A button that waits
  const slow = () => {
    const button = document.querySelector("#slow");
    return [button.innerHTML, button.getAttribute("aria-disabled"), document.activeElement === button, line.asked.join()].join();
  };
  await page.run(() => line.hold(true));
  await page.click("#slow");
  await page.click("#slow");
  check("notes: a button that waits says so, keeps the focus and does nothing", (await page.run(slow)) === "Wait,true,true,slow?by=2", await page.run(slow));
  await agree(page, "while a button waits");
  await page.run(() => line.hold(false));
  await page.until(answered);
  check("notes: and then it's as before", (await page.run(slow)) === "<b>Go</b> on 6,,true,", await page.run(slow));
  await page.run(() => line.hold(true));
  await page.click("#slow");
  await page.run(() => line.cut());
  await page.until(() => document.documentElement.dataset.live === "disconnected");
  check("notes: also when the connection breaks before the answer", (await page.run(slow)) === "<b>Go</b> on 6,,true,", await page.run(slow));
  await page.click("#slow");
  const waits = await page.run(slow);
  await page.run(() => (line.hold(false), line.mend()));
  await page.until(answered);
  check("notes: one that's pressed meanwhile waits for the next one", waits === "Wait,true,true," && (await page.run(slow)) === "<b>Go</b> on 1,,true,", `${waits} ${await page.run(slow)}`);
  check("notes: which starts the page again", (await page.run(notes)) === "slow by=2", await page.run(notes));

  // Keys and focus
  await page.run(() => document.querySelector("#watched").focus());
  await page.press("x");
  await page.run(() => document.querySelector("#watched").blur());
  await page.until(answered);
  check("notes: a field says when somebody comes, goes and presses a key", (await page.run(notes)) === "slow by=2; focus from=field watched=w _target=watched; key from=field watched=w _target=watched key=x; window from=window key=x; blur from=field watched=xw _target=watched", await page.run(notes));

  // Fields whose names a form has properties for
  await page.click("#id");
  await page.type("4");
  await page.until(answered);
  await page.click("#send");
  await page.until(answered);
  const odd = (await page.run(notes)).split("; ").slice(-2).join("; ");
  check("notes: a form has all of its fields, and the button", /^odd children=1 attributes=2 id=4 _target=id; send children=1 attributes=2 id=4 elements=\d+$/.test(odd), odd);

  await page.run(() => {
    window.field = document.querySelector('[name="row-c"]');
    field.focus();
    field.value = "typed";
    field.setSelectionRange(1, 3, "backward");
    document.querySelector("#turn").click();
  });
  await page.until(answered);
  const row = await page.run(() => [document.querySelector("li input") === field, document.activeElement === field, field.value, field.selectionStart, field.selectionEnd].join());
  check("notes: a field that moves keeps the focus and what's in it", row === "true,true,typed,1,3", row);
  await agree(page, "at the end");

  // Connections that end
  await page.run(() => {
    window.mark = "still here";
    calls.length = 0;
  });
  process.kill(server.pid, "SIGSTOP");
  const silent = await page.until(() => document.documentElement.dataset.live === "disconnected");
  process.kill(server.pid, "SIGCONT");
  await page.until(answered);
  check("notes: a server that doesn't answer any more counts as gone", silent < 8000 && (await page.run(() => window.mark)) === "still here", `after ${silent} ms`);
  const told = (await page.run(() => calls)).join();
  const back = "good beforeUpdate,good updated 0,gone mounted,good reconnected 0,gone reconnected", sent = "good beforeUpdate,gone beforeUpdate,good updated 1,gone destroyed";
  check("notes: a hook hears of that too", new RegExp(`^good disconnected \\d+,${back},${sent}$`).test(told), told);
  check("notes: the server gets what's still in the form", (await page.run(notes)) === "odd children=1 attributes=2 id=4", await page.run(notes));
  const states = await page.run(async () => {
    const seen = [], pause = (time) => new Promise((done) => setTimeout(done, time));
    line.end(1013);
    seen.push(document.documentElement.dataset.live);
    await pause(1500);
    seen.push(document.documentElement.dataset.live);
    return seen.join();
  });
  const later = await page.until(answered);
  check("notes: a page that can't be shown now comes back after some seconds", states === "waiting,waiting" && later > 400 && later < 4500 && (await page.run(() => window.mark)) === "still here", `${states} ${later + 1500} ms`);
  await page.run(() => { document.cookie = "session=somebody"; line.end(1006); });
  await page.until(() => window.mark === undefined && document.documentElement.dataset.live === "connected");
  check("notes: a page loads again if somebody else has signed in", true);
  await page.run(() => { window.mark = "still here"; line.end(4000); });
  await pause(500);
  check("notes: but not twice in a few seconds", (await page.run(() => [window.mark, document.documentElement.dataset.live].join())) === "still here,refused");
  await server.stop();
}

/** Forms that others save too. The page waits a second after the last key before it tells the
 *  server what somebody has typed. */
async function forming(browser) {
  const server = await start(counter, ["0"]), url = server.address + "/card";
  const answered = () => document.documentElement.dataset.live === "connected" && !line.asked.length;
  /** The events since the last call, without the texts of the form. */
  let heard = 0;
  const events = async (page) => {
    await page.until(answered);
    const all = (await page.run(() => document.querySelector("#notes").textContent)).split("; "), some = all.slice(heard);
    heard = all.length;
    return some.map((one) => one.replace(/version=\d+ /, "")).join("; ");
  };
  const open = async () => {
    heard = 0;
    const page = await browser.open(url);
    await page.until(answered);
    return page;
  };
  const go = (page, id) => page.run((id) => document.getElementById(id).focus(), id);
  const others = (name, text) => fetch(`${server.address}/save?name=${name}&text=${text}`, { redirect: "manual" });
  const hidden = () => ["version", "title-from", "note-from", "title", "note"].map((id) => document.getElementById(id).value).join();
  const where = () => document.activeElement.id;

  const page = await open();
  await page.click("#title");
  await page.run(() => document.querySelector("#title").setSelectionRange(3, 3));
  await page.type("m");
  await go(page, "note");
  const left = await events(page);
  check("forms: the server gets a text at once when somebody leaves the field", left === "typed title=Adam note= _target=title; left title=Adam _target=title", left);
  await page.type("n");
  await page.press("Enter");
  await pause(1300);
  const saved = await events(page);
  check("forms: and once, if they send the form before that", saved === "save title=Adam note=n _target=note", saved);

  await page.run(() => line.hold(true));
  await page.type("o");
  await go(page, "title");
  await page.type("s");
  await go(page, "note");
  await page.type("t");
  await go(page, "save");
  const asked = await page.run(() => line.asked.filter((words) => words.startsWith("typed")).map((words) => words.replace(/.*?&_target/, "_target")).join("; "));
  check("forms: an event names each field with a change that has no answer yet, the newest last", asked === "_target=note; _target=note&_target=title; _target=title&_target=note", asked);
  await page.run(() => line.hold(false));
  await events(page);

  await go(page, "title");
  await page.type("x");
  await others("title", "Eve");
  await others("note", "new");
  await page.until(() => document.querySelector("#note").value === "new");
  const during = await page.run(hidden);
  await go(page, "save");
  await events(page);
  const after = await page.run(hidden);
  check("forms: until there's an answer, a hidden field around a changed one stays too", /^1,1,3,\w*x\w*,new$/.test(during) && /^3,2,3,\w*x\w*,new$/.test(after), `${during} ${after}`);

  await page.go(server.address + "/notes");
  check("forms: the browser asks before it leaves one that isn't saved", page.questions.splice(0).join() === "beforeunload");

  // The error is there once somebody has left the field, and moves the button.
  const second = await open();
  await second.click("#title");
  await second.run(() => {
    document.querySelector("#title").select();
    document.execCommand("delete");
  });
  const before = await second.run(() => document.querySelector("#save").getBoundingClientRect().top);
  await second.click("#save", { hold: 300 });
  const pressed = await events(second);
  const moved = await second.run(() => document.querySelector("#save").getBoundingClientRect().top);
  check("forms: a click counts, though an error is about to move the button", /; save title= note= _target=title(; left)?$/.test(pressed) && moved > before + 10, `${pressed} ${moved - before}`);
  check("forms: after that, the focus goes where the server says", (await second.run(where)) === "title", await second.run(where));
  await second.run(() => line.hold(true));
  await second.click("#save");
  await go(second, "note");
  await second.run(() => line.hold(false));
  await events(second);
  check("forms: unless somebody has gone on already", (await second.run(where)) === "note", await second.run(where));

  await go(second, "title");
  await second.type("Eve");
  await second.press("Enter");
  await events(second);
  await second.go(server.address + "/notes");
  check("forms: the browser doesn't ask if it's saved", second.questions.splice(0).join() === "", second.questions.join());
  const third = await open();
  await third.click("#note");
  await third.type("o");
  await third.go(server.address + "/notes");
  check("forms: but if the server hasn't heard of a change", third.questions.splice(0).join() === "beforeunload");
  check("forms: the pages reported no problem", !page.problems.length && !second.problems.length && !third.problems.length, page.problems.concat(second.problems, third.problems).join("\n"));
  await server.stop();
}

const folder = mkdtempSync(join(tmpdir(), "maratus-"));
const browsers = { Chrome: chrome };
if (whichFirefox()) browsers.Firefox = firefox;
else console.log("There's no Firefox here, so only Chrome looks at the pages. FIREFOX can name one");
try {
  for (const [name, open] of Object.entries(browsers)) {
    where = name;
    const browser = await open(), own = join(folder, name);
    mkdirSync(own);
    const parts = { dev: developing, live: living, notes: noting, forms: forming };
    for (const [part, run] of Object.entries(parts))
      if (!words.length || words.includes(part)) await run(browser, own).catch((error) => check(error.message, false, error.stack));
    await browser.close();
  }
} finally {
  rmSync(folder, { recursive: true, force: true });
}
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
