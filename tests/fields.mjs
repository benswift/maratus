// What's in the fields of a live page, in Chrome, in Firefox and in the browser that stories use.
// First the same random steps in all of them, compared after each one. Then steps while the
// server's answers are late, and steps before the page's script is there. After those, somebody
// goes to another page and comes back.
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
  Reason: "[name=reason]",
  Filter: "[name=filter]",
  Bare: "[name=bare]",
  Solo: "[name=solo]",
  Alone: "[name=alone]",
  Land: "[name=land]",
  Town: "[name=town]",
  Add: "[phx-click=add]",
  Mark: "[phx-click=mark]",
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
for (const row of ["a", "b", "c"]) {
  selectors[`Row ${row}`] = `[name=row][value=${row}]`;
  selectors[`Kept ${row}`] = `[name="kept[]"][value=${row}]`;
}
for (const number of [1, 2, 3])
  selectors[`Line ${number}`] = `form:nth-of-type(6) p:nth-of-type(${number}) input`;
const isText = (label) => /Text|Long|Bare|Solo|Reason|Filter|Line/.test(label),
  isPick = (label) => /Pick|Land|Town/.test(label),
  isWay = (label) => label.includes("Way");
const isButton = (label) => ["Send", "Keep", "Add", "Mark", "Give", "Nothing"].includes(label);
const words = ["one", " two ", "given", "a line", "x"];

/** What's in a field now: its text, whether it's ticked, or null if it isn't there. */
const contentOf = (selector) => {
  const field = document.querySelector(selector);
  return ["checkbox", "radio"].includes(field?.type) ? field.checked : (field?.value ?? null);
};

const optionsOf = (selector) =>
  Array.from(document.querySelector(selector).options, (option) => option.value);

/** Gives the page four functions. `described` says what's in it, in the words of
 *  `maratus/testing/page` without the buttons. `waiting` says how many events have no answer,
 *  `forget` drops those that were sent before the connection broke, and `isSettled` says that the
 *  page is connected and no form is on its way. */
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
      .concat(document.querySelector("output").textContent);

  const [view] = maratusSocket.views.values(),
    { pushEvent } = view,
    pushes = new Set();
  view.pushEvent = function (...given) {
    const push = pushEvent.apply(this, given);
    push.type = given[0];
    pushes.add(push);
    for (const status of ["ok", "error"]) push.receive(status, () => pushes.delete(push));
    return push;
  };
  globalThis.waiting = () => pushes.size;
  globalThis.forget = () => {
    for (const push of pushes) if (push.sent) pushes.delete(push);
  };
  globalThis.isSettled = () =>
    document.documentElement.dataset.live === "connected" &&
    ![...pushes].some((push) => push.type === "submit");
};

/** Opens a window that's taller than the page. In a smaller one, Firefox can scroll between
 *  pressing the mouse and releasing it, when rows further up have gone and come back. */
const open = (browser) => browser.open(undefined, { height: 1600 });

const connected = async (page) => {
  await page.until(() => document.documentElement.dataset.live === "connected");
  await page.run(prepare);
};
const visit = async (page, address) => {
  await page.go(address);
  await connected(page);
};

const cut = async (page) => {
  await page.run(() => {
    maratusSocket.manualClose = true;
    maratusSocket.conn.close();
  });
  await page.until(() => document.documentElement.dataset.live === "disconnected");
  await page.run(() => forget());
};
/** Connects the page again. If the server's messages are late, the answer to this is too. */
const connect = async (page) => {
  const isLate = await page.run(() => {
    maratusSocket.manualClose = false;
    maratusSocket.connect();
    globalThis.slow?.();
    return Boolean(globalThis.slow);
  });
  if (!isLate) await page.until(() => document.documentElement.dataset.live === "connected");
};

const put = (selector, given) => {
  const field = document.querySelector(selector);
  field.focus();
  if (field.options) {
    field.value = given;
    for (const type of ["input", "change"]) field.dispatchEvent(new Event(type, { bubbles: true }));
  } else {
    field.select();
    document.execCommand("insertText", false, given);
  }
};

/** Takes a step like a person does. */
const take = async (page, [verb, label, given]) => {
  const selector = selectors[label];
  if (verb === "disconnect") await cut(page);
  else if (verb === "reconnect") await connect(page);
  else if (verb === "enter") await page.press("Enter");
  else if (verb === "fill" || verb === "choose") await page.run(put, selector, given);
  else await page.click(selector);
};

/** A step for this field or button that people can take now. */
const stepFor = async (page, label, random) => {
  if (isButton(label)) return ["click", label];
  const now = await page.run(contentOf, selectors[label]);
  if (now === null) return null;
  if (isText(label)) return ["fill", label, random.oneOf(words.filter((text) => text !== now))];
  if (isPick(label)) {
    const options = await page.run(optionsOf, selectors[label]);
    return ["choose", label, random.oneOf(options.filter((option) => option !== now))];
  }
  if (isWay(label)) return now ? null : ["tick", label];
  return [now ? "untick" : "tick", label];
};

/** One of these, or Enter in the field that was just filled in. */
const nextStep = async (page, last, labels, random) =>
  last?.[0] === "fill" && !/Long|Line/.test(last[1]) && random.below(5) === 0
    ? ["enter"]
    : labels.length > 0 && stepFor(page, random.oneOf(labels), random);

// The same steps in both

const everything = Object.keys(selectors);
/** A few of these for one story, so that several of its steps are about the same field. */
const few = (labels, random) => labels.filter(() => random.below(5) === 0);

/** `name` is the story's own, because the server keeps what the others have done in it. */
const compared = async (page, address, name, random) => {
  await visit(page, `${address}/?${name}`);
  const story = [],
    labels = few(everything, random);
  let turn = 0,
    isOn = true;
  while (story.length < steps) {
    const step =
      [["others"], [isOn ? "disconnect" : "reconnect"]][random.below(isOn ? 9 : 5)] ??
      (await nextStep(page, story.at(-1)?.step, labels, random));
    // Stories have no clicks while the page isn't connected.
    if (!step || (!isOn && (step[0] === "enter" || isButton(step[1])))) continue;
    if (step[0] === "others") await fetch(`${address}/others?${name}`, { method: "POST" });
    else await take(page, step);
    if (step[0] === "others" || step[1] === "Give") turn = (turn + 1) % 4;
    if (step[0].endsWith("connect")) isOn = step[0] === "reconnect";
    if (isOn)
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
 *  what they change in the fields. None arrive while the page is held. `slow` does it for a new
 *  connection. */
const delay = () => {
  let isHeld = false,
    catchUp;
  globalThis.changes = [];
  // Each line of the page by its label
  const lines = () =>
    new Map(described().map((line) => [line.replace(/^.{3} | ".*"$/g, ""), line]));
  globalThis.slow = () => {
    const { conn } = maratusSocket,
      { onmessage } = conn,
      queue = [];
    let due = 0;
    const arrive = () => {
      const before = lines(),
        event = queue.shift();
      onmessage.call(conn, event);
      for (const [label, after] of lines())
        if (before.has(label) && after !== before.get(label))
          changes.push([before.get(label), after, event.data.includes('"rendered"')]);
    };
    catchUp = () => {
      for (; due > 0 && !isHeld; due--) if (conn === maratusSocket.conn) arrive();
    };
    conn.onmessage = (event) => {
      queue.push(event);
      setTimeout(() => {
        due++;
        if (conn === maratusSocket.conn) catchUp();
      }, 100 * Math.random());
    };
  };
  slow();
  globalThis.hold = (state) => {
    isHeld = state;
    catchUp();
  };
};

/** What the server makes of a text or a choice, what a form has after it's sent, and what the
 *  server only gets again after a new connection if an event was waiting. */
const isFine = (story) => {
  const did = (name) =>
    story.some(
      ([verb, label], at) =>
        label === name ||
        (verb === "enter" && (story[at - 1][1] === "Text" ? "Send" : "Keep") === name),
    );
  return ([before, after, isStart]) => {
    if (
      (isStart && /Solo|Alone|Filter/.test(after)) ||
      after.includes("events") ||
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
  // The others give the second form something else, and then it matters who was first. And a
  // change that comes before the answer to Add, Mark or Land doesn't have what they've changed.
  const labels = few(
    everything.filter(
      (label) =>
        !/^(Give|Add|Mark|Line|Land|Town)/.test(label) &&
        (number % 2 || !["Send", "Keep"].includes(label)),
    ),
    random,
  );
  await visit(page, `${address}/?${name}`);
  await page.run(delay);
  const story = [];
  let isOn = true;
  while (story.length < steps || !isOn) {
    // Nothing arrives while a step is chosen and taken, because that could change what it's for.
    await page.run(() => hold(true));
    const step = (isOn ? random.below(8) : random.below(4) && story.length < steps)
      ? await nextStep(page, story.at(-1), labels, random)
      : [isOn ? "disconnect" : "reconnect"];
    // The server is about to tick A itself if the last one was C, and to remove the reason for
    // another choice.
    const last = (kind) => story.findLast(([, label]) => label?.startsWith(kind));
    const isFit =
      step &&
      (isOn || !(step[0] === "enter" || isButton(step[1]))) &&
      // A story has the answer to a form, or to a new connection, before the connection breaks.
      (step[0] !== "disconnect" || (await page.run(() => isSettled()))) &&
      !(step[0] === "enter" && number % 2 === 0) &&
      !(step[1] === "Way a" && last("Way")?.[1] === "Way c") &&
      !(step[1] === "Reason" && last("Pick")?.[2] !== "three");
    if (isFit) {
      await take(page, step);
      story.push(step);
      if (step[0].endsWith("connect")) isOn = step[0] === "reconnect";
    }
    await page.run(() => hold(false));
    if (!isFit) continue;
    // A change comes with the whole form. So one right after Send would have what was just sent.
    if (step[1] === "Send" || (step[0] === "enter" && story.at(-2)[1] === "Text"))
      await page.until(() => waiting() === 0);
    await pause(random.below(60));
  }
  await page.until(() => waiting() === 0 && document.documentElement.dataset.live === "connected");
  return {
    story,
    shown: await page.run(() => described()),
    changes: await page.run(() => changes),
  };
};

/** Somebody sends a form with Enter, and types on before the answer is there. Gives what's in the
 *  field once everything is answered, and after they've left it. */
const typedOn = async (page, address, name) => {
  await visit(page, `${address}/?${name}`);
  await page.run(delay);
  await page.run(() => hold(true));
  for (const step of [["fill", "Text", "one"], ["enter"], ["fill", "Text", " two "]])
    await take(page, step);
  await page.run(() => hold(false));
  await page.until(() => waiting() === 0);
  const during = await page.run(contentOf, selectors.Text);
  await page.run(() => document.activeElement.blur());
  return [during, await page.run(contentOf, selectors.Text)];
};

// Before the script

/** Takes these steps in a page that has just arrived, before its script runs. If somebody has
 *  come back to it, there are none. */
const takeEarly = (steps, selectors, put) => {
  if (performance.getEntriesByType("navigation")[0].type === "back_forward") return;
  document.addEventListener("readystatechange", () => {
    if (document.readyState !== "interactive") return;
    for (const [verb, label, given] of steps) {
      if (verb === "fill" || verb === "choose") put(selectors[label], given);
      else document.querySelector(selectors[label]).click();
    }
  });
};

const nothing = ["click", "Nothing"];
/** What's in a page after all answers. `waiting` doesn't count events from before `prepare`, so
 *  this clicks Nothing, which is answered after them. */
const settled = async (page) => {
  await take(page, nothing);
  await page.until(() => waiting() === 0);
  return page.run(() => described());
};

const early = async (browser, address, name, random) => {
  const page = await open(browser),
    labels = everything.filter((label) => !isButton(label)),
    story = [];
  await visit(page, `${address}/?${name}-first`);
  while (story.length < 4) {
    const label = random.oneOf(labels);
    const isTaken = story.some(([_, other]) => other === label || (isWay(other) && isWay(label)));
    const step = !isTaken && (await stepFor(page, label, random));
    if (step) story.push(step);
  }
  await page.before(`(...given) => (${takeEarly})(...given, ${put})`, story, selectors);
  await visit(page, `${address}/?${name}`);
  const shown = await settled(page);
  await visit(page, `${address}/?${name}-first`);
  // Chrome can leave the page before it has answered this.
  await page.run(() => history.back()).catch(() => {});
  await page.until((name) => location.search === name, { given: [`?${name}`] });
  await connected(page);
  const back = await settled(page);
  await page.close();
  return { story, shown, back, problems: page.problems };
};

// Both browsers

/** What the browser in `maratus/testing/story` has after each step. */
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
            .filter((part) => !/^\[(Send|Keep|Add)\]( \[Mark\])?$/.test(part))
            .map((part) => part.replace(/^\[Give\] \[Nothing\] /, "")),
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
    soon = [],
    problems = [];
  let typed;
  await Promise.all(
    Array.from({ length: lanes }, async (_, lane) => {
      const page = await open(browser);
      for (let number = lane; number < stories; number += lanes) {
        const random = randomFrom(seed * 100_000 + number);
        same[number] = await compared(page, address, `${name}${number}`, random);
        if (number % 4 === 0)
          slow[number / 4] = await late(page, address, `${name}-late${number}`, number / 4, random);
        if (number % 12 === 0)
          soon[number / 12] = await early(browser, address, `${name}-early${number}`, random);
      }
      if (lane === 0) typed = await typedOn(page, address, `${name}-on`);
      problems.push(...page.problems);
      await page.close();
    }),
  );
  problems.push(...soon.flatMap((one) => one.problems));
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
      // How often a form is sent again depends on when the connection is back.
      const [end, there] = [shown, ends[number]?.at(-1) ?? []].map((all) => all.slice(0, -1));
      return end.join() === there.join() ? [] : [`${listed(story)}${apart(name, end, there)}`];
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

  check(
    `${name}: what somebody types after Enter stays until they leave the field`,
    typed.join("|") === " two |two",
    typed.join("|"),
  );

  // To the server, these are changes that wait for the connection.
  const starts = replayed(
    folder,
    soon.map(({ story }) => [["disconnect"], ...story, ["reconnect"], nothing]),
  );
  report(
    `${name}: the same after 4 steps before the script, ${soon.length} times`,
    soon,
    soon.flatMap(({ story, shown }, number) => {
      const there = starts[number]?.at(-1) ?? [];
      return shown.join() === there.join() ? [] : [`${listed(story)}${apart(name, shown, there)}`];
    }),
  );
  // Chrome puts old content back. It stays in Bare, because the server gives that no `value`.
  const [fresh, ...others] = [
    replayed(folder, [[nothing]])[0][0],
    ...soon.map((one) => one.back),
  ].map((all) => all.filter((part) => !part.startsWith("Bare")));
  report(
    `${name}: a page that somebody comes back to is like a new one`,
    soon,
    soon.flatMap(({ story }, number) =>
      others[number].join() === fresh.join()
        ? []
        : [`${listed(story)}${apart(name, others[number], fresh)}`],
    ),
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
