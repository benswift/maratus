// What's in the fields of a live page, in Chrome, in Firefox and in the browser that stories use.
// First the same random steps in all of them, compared after each one. Then steps while the
// server's answers are late.
//
//     node tests/fields.mjs PROGRAM [STORIES] [SEED]
//
// PROGRAM is tests/programs/fields.cinch.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chrome, whichChrome } from "./tools/chrome.mjs";
import { firefox, whichFirefox } from "./tools/firefox.mjs";

const [program, stories = 240, seed = 1] = process.argv.slice(2);
if (!whichChrome()) {
  console.log("There's no Chrome here. Set CHROME to one");
  process.exit(77);
}
const steps = 9;
let failed = 0;
const check = (name, passed, more = "") => {
  if (!passed) failed++;
  console.log(passed ? "ok  " : "FAIL", name, more);
};
const pause = (time) => new Promise((done) => setTimeout(done, time));

/** Random numbers that are the same for the same seed. */
const randomFrom = (seed) => {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    below: (limit) => Math.floor(next() * limit),
    oneOf: (list) => list[Math.floor(next() * list.length)],
  };
};

// The page

const selectors = {
  Bare: "[name=bare]",
  Solo: "[name=solo]",
  Alone: "[name=alone]",
  Give: "[phx-click=give]",
  Nothing: "[phx-click=nothing]",
};
for (const [start, form, button] of [
  ["", "form:nth-of-type(1)", "Send"],
  ["Free ", "form:nth-of-type(2)", "Keep"],
]) {
  for (const kind of ["Text", "Long", "Box", "Pick"])
    selectors[start + kind] = `${form} [name=${kind.toLowerCase()}]`;
  for (const way of ["a", "b", "c"]) selectors[`${start}Way ${way}`] = `${form} [value=${way}]`;
  selectors[button] = `${form} button`;
}
for (const list of ["Row", "Kept"])
  for (const row of ["a", "b", "c"])
    selectors[`${list} ${row}`] = `[name=${list.toLowerCase()}][value=${row}]`;
const isText = (label) => /Text|Long|Bare|Solo/.test(label),
  isPick = (label) => label.endsWith("Pick"),
  isWay = (label) => label.includes("Way");
const isButton = (label) => ["Send", "Keep", "Give", "Nothing"].includes(label);
const words = ["one", " two ", "given", "a line", "x"],
  options = ["one", "two", "three"];

/** What's in a field now: its text, whether it's ticked, or null if it isn't there. */
const contentOf = (selector) => {
  const field = document.querySelector(selector);
  return ["checkbox", "radio"].includes(field?.type) ? field.checked : (field?.value ?? null);
};

/** Gives the page two functions. `described` says what's in it, in the words of
 *  `cinchweb/testing/page` without the buttons, and `waiting` how many events have no answer. */
const prepare = () => {
  globalThis.described = () =>
    [...document.querySelectorAll("p")]
      .map((row) => {
        const field = row.querySelector("input, textarea, select"),
          text = row.querySelector("label").firstChild.data;
        const mark = field.checked ? "x" : " ";
        const content =
          { checkbox: `[${mark}] ${row.textContent}`, radio: `(${mark}) ${row.textContent}` }[
            field.type
          ] ?? `${text} "${field.value}"`;
        return content.replace(/\s+/g, " ").trim();
      })
      .concat(`${document.querySelector("output").textContent} events`);

  const [view] = cinchwebSocket.views.values(),
    { pushEvent } = view;
  let count = 0;
  view.pushEvent = function (...given) {
    count++;
    const push = pushEvent.apply(this, given);
    for (const status of ["ok", "error"]) push.receive(status, () => count--);
    return push;
  };
  globalThis.waiting = () => count;
};

const visit = async (page, address) => {
  await page.go(address);
  await page.until(() => document.documentElement.dataset.live === "connected");
  await page.run(prepare);
};

/** Takes a step like a person does. */
const take = async (page, [verb, label, given]) => {
  const selector = selectors[label];
  if (verb === "enter") await page.press("Enter");
  else if (verb === "fill" || verb === "choose")
    await page.run(
      (selector, given) => {
        const field = document.querySelector(selector);
        field.focus();
        if (field.options) {
          field.value = given;
          for (const type of ["input", "change"])
            field.dispatchEvent(new Event(type, { bubbles: true }));
        } else {
          field.select();
          document.execCommand("insertText", false, given);
        }
      },
      selector,
      given,
    );
  else await page.click(selector);
};

/** A step for this field or button that people can take now. */
const stepFor = async (page, label, random) => {
  if (isButton(label)) return ["click", label];
  const now = await page.run(contentOf, selectors[label]);
  if (now === null) return null;
  if (isText(label)) return ["fill", label, random.oneOf(words.filter((text) => text !== now))];
  if (isPick(label))
    return ["choose", label, random.oneOf(options.filter((option) => option !== now))];
  if (isWay(label)) return now ? null : ["tick", label];
  return [now ? "untick" : "tick", label];
};

/** One of these, or Enter in the field that was just filled in. */
const nextStep = async (page, last, labels, random) =>
  last?.[0] === "fill" && !last[1].endsWith("Long") && random.below(5) === 0
    ? ["enter"]
    : stepFor(page, random.oneOf(labels), random);

// The same steps in both

const everything = Object.keys(selectors);

/** `name` is the story's own, because the server keeps what the others have done in it. */
const compared = async (page, address, name, random) => {
  await visit(page, `${address}/?${name}`);
  const story = [];
  let turn = 0;
  while (story.length < steps) {
    const step =
      random.below(8) === 0
        ? ["others"]
        : await nextStep(page, story.at(-1)?.step, everything, random);
    if (!step) continue;
    if (step[0] === "others") await fetch(`${address}/others?${name}`, { method: "POST" });
    else await take(page, step);
    if (step[0] === "others" || step[1] === "Give") turn = (turn + 1) % 4;
    await page.until(
      (turn) => waiting() === 0 && document.querySelector("[data-turn]").dataset.turn === turn,
      { given: [String(turn)] },
    );
    story.push({ step, shown: await page.run(() => described()) });
  }
  return story;
};

// Late answers

/** Lets the server's messages arrive up to a tenth of a second late, in their order, and notes
 *  what they change in the fields. None arrive while the page is held. */
const delay = () => {
  const { conn } = cinchwebSocket,
    { onmessage } = conn,
    queue = [];
  let due = 0,
    isHeld = false;
  globalThis.changes = [];
  const arrive = () => {
    const before = described();
    onmessage.call(conn, queue.shift());
    described()
      .slice(0, -1)
      .forEach((after, at) => after !== before[at] && changes.push([before[at], after]));
  };
  const catchUp = () => {
    for (; due > 0 && !isHeld; due--) arrive();
  };
  conn.onmessage = (event) => {
    queue.push(event);
    setTimeout(() => {
      due++;
      catchUp();
    }, 100 * Math.random());
  };
  globalThis.hold = (state) => {
    isHeld = state;
    catchUp();
  };
};

/** What the server makes of a text or a choice, and what a form has after it's sent. */
const isFine = (story) => {
  const did = (name) =>
    story.some(
      ([verb, label], at) =>
        label === name ||
        (verb === "enter" && (story[at - 1][1] === "Text" ? "Send" : "Keep") === name),
    );
  return ([before, after]) => {
    if (
      after === before.replace(/" (.*) "$/, '"$1"') ||
      (before === "(x) Way c" && after === "( ) Way c") ||
      after === "(x) Way a"
    )
      return true;
    return (
      did(/Free|Bare/.test(after) ? "Keep" : "Send") && /""$|^\( \)|^\[ \]|Pick "one"$/.test(after)
    );
  };
};

const late = async (page, address, name, number, random) => {
  // The others give the second form something else, and then it matters who was first.
  const labels = everything.filter(
    (label) => label !== "Give" && (number % 2 || !["Send", "Keep"].includes(label)),
  );
  await visit(page, `${address}/?${name}`);
  await page.run(delay);
  const story = [];
  while (story.length < steps) {
    // Nothing arrives while a step is chosen and taken, because that could change what it's for.
    await page.run(() => hold(true));
    const step = await nextStep(page, story.at(-1), labels, random);
    // The server is about to tick A itself if the last one was C.
    const isAfterC = story.findLast(([, label]) => label?.startsWith("Way"))?.[1] === "Way c";
    const isFit =
      step && !(step[0] === "enter" && number % 2 === 0) && !(step[1] === "Way a" && isAfterC);
    if (isFit) {
      await take(page, step);
      story.push(step);
    }
    await page.run(() => hold(false));
    if (!isFit) continue;
    // A change comes with the whole form. So one right after Send would have what was just sent.
    if (step[1] === "Send" || (step[0] === "enter" && story.at(-2)[1] === "Text"))
      await page.until(() => waiting() === 0);
    await pause(random.below(60));
  }
  await page.until(() => waiting() === 0);
  return {
    story,
    shown: await page.run(() => described()),
    changes: await page.run(() => changes),
  };
};

// Both browsers

/** What the browser in `cinchweb/testing/story` has after each step. */
const replayed = (folder, all) => {
  const file = join(folder, "steps");
  writeFileSync(
    file,
    all.map((story) => story.map((step) => step.join("\t")).join("\n")).join("\n\n"),
  );
  const output = execFileSync(program, ["replay", file], { encoding: "utf8", maxBuffer: 1 << 28 });
  return output
    .trimEnd()
    .split("\n\n")
    .map((story) =>
      story
        .split("\n")
        .slice(1)
        .map((line) =>
          line
            .split("\t")
            .map((part) => part.trim())
            .filter((part) => !/^\[(Send|Keep)\]$/.test(part))
            .map((part) => part.replace(/^\[Give\] \[Nothing\] (\d+)$/, "$1 events")),
        ),
    );
};

/** Checks these stories, and shows the shortest that have something wrong. */
const report = (name, all, wrong) =>
  check(
    name,
    wrong.length === 0,
    wrong.length === 0
      ? ""
      : `not in ${wrong.length} of ${all.length}:\n    ${wrong
          .sort((one, other) => one.length - other.length)
          .slice(0, 4)
          .join("\n    ")}`,
  );
const listed = (story) => story.map((step) => step.join(" ")).join(", ");
const apart = (name, shown, there = []) =>
  shown
    .flatMap((part, at) =>
      part === there[at] ? [] : [`\n      ${name} has ${part}, and the story ${there[at]}`],
    )
    .join("");

const inBrowser = async (name, browser, lanes, address, folder) => {
  const same = [],
    slow = [],
    problems = [];
  await Promise.all(
    Array.from({ length: lanes }, async (_, lane) => {
      const page = await browser.open();
      for (let number = lane; number < stories; number += lanes) {
        const random = randomFrom(seed * 100_000 + number);
        same[number] = await compared(page, address, `${name}${number}`, random);
        if (number % 4 === 0)
          slow[number / 4] = await late(page, address, `${name}-late${number}`, number / 4, random);
      }
      problems.push(...page.problems);
      await page.close();
    }),
  );
  check(
    `${name}: the pages reported no problem`,
    problems.length === 0,
    problems.slice(0, 3).join("\n"),
  );

  const there = replayed(
    folder,
    same.map((story) => story.map(({ step }) => step)),
  );
  report(
    `${name}: the same as in ${same.length} random stories with ${same.flat().length} steps`,
    same,
    same.flatMap((story, number) => {
      const at = story.findIndex(({ shown }, n) => shown.join() !== there[number]?.[n]?.join());
      return at < 0
        ? []
        : [
            `${listed(story.slice(0, at + 1).map(({ step }) => step))}${apart(name, story[at].shown, there[number]?.[at])}`,
          ];
    }),
  );

  const ends = replayed(
    folder,
    slow.map(({ story }) => story),
  );
  report(
    `${name}: and at the end of ${slow.length} with late answers`,
    slow,
    slow.flatMap(({ story, shown }, number) => {
      const end = ends[number]?.at(-1);
      return shown.join() === end?.join() ? [] : [`${listed(story)}${apart(name, shown, end)}`];
    }),
  );
  report(
    `${name}: a late answer never brings back what was there before`,
    slow,
    slow.flatMap(({ story, changes }) => {
      const wrong = changes.filter((change) => !isFine(story)(change));
      return wrong.length === 0
        ? []
        : [
            `${listed(story)}\n      ${wrong.map((change) => change.join(" became ")).join("\n      ")}`,
          ];
    }),
  );
};

const server = spawn(program, ["serve"], { stdio: ["ignore", "pipe", "inherit"] });
process.on("exit", () => server.kill());
const address = await new Promise((ready) =>
  server.stdout.once("data", (data) => ready(String(data).trim())),
);
const folder = mkdtempSync(join(tmpdir(), "fields-"));
const browsers = [["Chrome", chrome, 6]];
if (whichFirefox()) browsers.push(["Firefox", firefox, 3]);
else console.log("There's no Firefox here, so only Chrome takes the steps. FIREFOX can name one");
try {
  for (const [name, start, lanes] of browsers) {
    const browser = await start();
    await inBrowser(name, browser, lanes, address, folder).catch((error) =>
      check(`${name}: ${error.message}`, false, error.stack),
    );
    await browser.close();
  }
} finally {
  rmSync(folder, { recursive: true, force: true });
}
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
