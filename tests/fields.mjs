// Compare the content of fields on a live page in Chrome, in Firefox and in the simulated browser
// for stories. First, the same random steps are taken in all of them, with a comparison after each
// step. Then there are steps with delayed responses of the server, and steps before the script of
// the page is loaded. After those, the page is left and opened again.
//
//     node tests/fields.mjs PROGRAM [STORIES] [SEED]
//
// PROGRAM is the compiled tests/programs/fields.cinch.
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
// The times on the page are in this time zone, and those in the steps and in events are in UTC.
process.env.TZ = "Australia/Sydney";
const steps = 9;
let failed = 0;
const check = (name, passed, more = "") => {
  if (!passed) failed++;
  console.log(passed ? "ok  " : "FAIL", name, more);
};
const pause = (time) => new Promise((done) => setTimeout(done, time));

/** Random numbers, always the same ones for the same seed. */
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

const nothing = ["click", "Nothing"];
const selectors = {
  Reason: "[name=reason]",
  Until: "[name=until]",
  Filter: "[name=filter]",
  Bare: "[name=bare]",
  Solo: "[name=solo]",
  Alone: "[name=alone]",
  Land: "[name=land]",
  Town: "[name=town]",
  Add: "[phx-click=add]",
  Drop: "[phx-click=drop]",
  Mark: "[phx-click=mark]",
  Give: "[phx-click=give]",
  Nothing: "[phx-click=nothing]",
};
for (const [start, form, button] of [
  ["", "form:nth-of-type(1)", "Send"],
  ["Free ", "form:nth-of-type(2)", "Keep"],
]) {
  for (const kind of ["Text", "Long", "Time", "Box", "Pick"])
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
  isTime = (label) => /Time|Until/.test(label),
  isPick = (label) => /Pick|Land|Town/.test(label),
  isWay = (label) => label.includes("Way");
/** In these fields, Enter has the same effect as a click on Send. */
const isSent = (label) => /^(Text|Time|Reason|Until)$/.test(label);
const isButton = (label) => ["Send", "Keep", "Add", "Drop", "Mark", "Give", "Nothing"].includes(label);
/** An event with a "no" in it is rejected by the server. */
const words = ["one", " two ", "given", "a line", "x", "no"];
/** Times in UTC, and the same in Sydney. The clocks are put back there on 5 April 2026 at 3:00. */
const times = {
  "": "",
  "2026-03-01T09:30": "2026-03-01T20:30",
  "2026-04-04T15:30": "2026-04-05T02:30",
  "2026-04-04T16:30": "2026-04-05T02:30",
  "2026-07-01T23:15:20": "2026-07-02T09:15:20",
};

/** The current content of a field: the text, whether it's checked, or null if it doesn't exist. */
const contentOf = (selector) => {
  const field = document.querySelector(selector);
  return ["checkbox", "radio"].includes(field?.type) ? field.checked : (field?.value ?? null);
};

const optionsOf = (selector) =>
  Array.from(document.querySelector(selector).options, (option) => option.value);

/**
 * Add a function to the page that returns its content, in the format of `maratus/testing/page`
 * without the buttons.
 */
const prepare = () => {
  globalThis.described = () =>
    [...document.querySelectorAll("p:not(.alert)")]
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
      .concat(Array.from(document.querySelectorAll("output, #live > .alert"), (one) => one.textContent));
};

const isAnswered = () =>
  document.documentElement.dataset.live === "connected" && !line.asked.length;
/**
 * Whether the page is connected, and there are no unanswered events that wouldn't be sent again.
 * Only a change in a form is sent again.
 */
const isSettled = () =>
  document.documentElement.dataset.live === "connected" &&
  !line.asked.some((words) => /^(send|keep|search|lined|solo|alone)\?/.test(words));

/**
 * After a script has set a time with other parts than before, such as one without seconds, there is
 * another `input` event in Firefox with the same value. It isn't counted here.
 */
const withoutRepeated = () => {
  const last = new WeakMap();
  const compare = (event) => {
    const { target, isTrusted } = event;
    if (target.type !== "datetime-local") return;
    if (isTrusted && last.get(target) === target.value) event.stopImmediatePropagation();
    last.set(target, target.value);
  };
  addEventListener("input", compare, true);
};
/**
 * Open a window that is higher than the page. In a smaller one in Firefox, the page can be scrolled
 * between pressing and releasing the mouse, if rows further up are removed and added again.
 */
const open = async (browser) => {
  const page = await browser.open(undefined, { height: 1600 });
  await page.before(withoutRepeated);
  return page;
};

const connected = async (page) => {
  await page.until(() => document.documentElement.dataset.live === "connected");
  await page.run(prepare);
};
const visit = async (page, address) => {
  await page.go(address);
  await connected(page);
};

const cut = async (page) => {
  await page.run(() => line.cut());
  await page.until(() => document.documentElement.dataset.live === "disconnected");
};
/**
 * Connect the page again. If the messages of the server are delayed, the response to this is
 * delayed as well.
 */
const connect = async (page) => {
  const isLate = await page.run(() => (line.mend(), line.late > 0));
  if (!isLate) await page.until(() => document.documentElement.dataset.live === "connected");
};

const put = (selector, given) => {
  const field = document.querySelector(selector);
  field.focus();
  if (field.options || field.type === "datetime-local") {
    field.value = given;
    for (const type of ["input", "change"]) field.dispatchEvent(new Event(type, { bubbles: true }));
  } else {
    field.select();
    document.execCommand("insertText", false, given);
  }
};

/** Take a step like a person. */
const take = async (page, [verb, label, given]) => {
  const selector = selectors[label];
  if (verb === "disconnect") await cut(page);
  else if (verb === "reconnect") await connect(page);
  else if (verb === "enter") await page.press("Enter");
  else if (verb === "fill" || verb === "choose") await page.run(put, selector, isTime(label) ? times[given] : given);
  else await page.click(selector);
};

/**
 * A step for this field or button that is possible now. `isShared` is whether others have changed
 * the fields.
 */
const stepFor = async (page, label, random, isShared) => {
  if (isButton(label)) return ["click", label];
  const now = await page.run(contentOf, selectors[label]);
  if (now === null) return null;
  if (isText(label)) return ["fill", label, random.oneOf(words.filter((text) => text !== now))];
  // Only the first time at which the clocks show 02:30 can be entered. If others may have set the
  // second one, the same text stands for that one.
  if (isTime(label)) {
    const known = Object.keys(times).filter((time) => time !== "2026-04-04T16:30" && times[time] !== now);
    return ["fill", label, random.oneOf(known.filter((time) => !isShared || time !== "2026-04-04T15:30"))];
  }
  if (isPick(label)) {
    const options = await page.run(optionsOf, selectors[label]);
    return ["choose", label, random.oneOf(options.filter((option) => option !== now))];
  }
  if (isWay(label)) return now ? null : ["tick", label];
  return [now ? "untick" : "tick", label];
};

/** One of these steps, or Enter in the field that was filled in last. */
const nextStep = async (page, last, labels, random, isShared = false) =>
  last?.[0] === "fill" && !/Long|Line/.test(last[1]) && random.below(5) === 0
    ? ["enter"]
    : labels.length > 0 && stepFor(page, random.oneOf(labels), random, isShared);

// The same steps in both

const everything = Object.keys(selectors);
/** Only a few of these for each story, so that there are several steps for the same field. */
const few = (labels, random) => labels.filter(() => random.below(5) === 0);

/**
 * Stories that rarely result from random steps: hidden fields during an unanswered change around
 * them, a line that was removed by somebody else, and a time in a field that is added.
 */
const written = [
  [
    ["fill", "Line 1", "no"],
    ["others"],
    ["fill", "Line 1", "x"],
    ["others"],
    ["fill", "Line 1", "one"],
  ],
  [
    ["click", "Add"],
    ["fill", "Line 2", "no"],
    ["others"],
    ["fill", "Line 1", "x"],
    ["fill", "Line 2", "x"],
    ["disconnect"],
    ["others"],
    ["reconnect"],
    ["fill", "Line 1", "one"],
  ],
  [["click", "Drop"], ["disconnect"], ["reconnect"], ["click", "Add"], ["fill", "Line 1", "x"]],
  [
    ["fill", "Line 1", "first"],
    ["disconnect"],
    ["others"],
    ["reconnect"],
    ["fill", "Line 1", "x"],
  ],
  [
    ["choose", "Pick", "three"],
    ["fill", "Text", "one"],
    ["fill", "Until", "2026-07-01T23:15:20"],
    ["choose", "Pick", "one"],
    ["choose", "Pick", "three"],
  ],
];

/**
 * Take these steps, or random ones. `name` is different for each story, because the state that was
 * changed by others is stored on the server.
 */
const compared = async (page, address, name, random, given = []) => {
  await visit(page, `${address}/?${name}`);
  const story = [],
    labels = few(everything, random);
  let turn = 0,
    isOn = true,
    isShared = false;
  while (story.length < (given.length || steps)) {
    const step =
      given[story.length] ??
      [["others"], [isOn ? "disconnect" : "reconnect"]][random.below(isOn ? 9 : 5)] ??
      (await nextStep(page, story.at(-1)?.step, labels, random, isShared));
    // In stories, clicks aren't possible while the page isn't connected.
    if (!step || (!isOn && (step[0] === "enter" || isButton(step[1])))) continue;
    if (step[0] === "others") await fetch(`${address}/others?${name}`, { method: "POST" });
    else await take(page, step);
    if (step[0] === "others" || step[1] === "Give") {
      turn = (turn + 1) % 4;
      isShared = true;
    }
    if (step[0].endsWith("connect")) isOn = step[0] === "reconnect";
    if (isOn)
      await page.until(
        (turn) => !line.asked.length && document.querySelector("[data-turn]").dataset.turn === turn,
        { given: [String(turn)] },
      );
    story.push({ step, shown: await page.run(() => described()) });
  }
  return story;
};

// Delayed responses

/**
 * Delay the messages of the server by up to a tenth of a second, in the same order, and record
 * which fields are changed by them.
 */
const delay = () => {
  globalThis.changes = [];
  // Each line of the page by its label
  const lines = () =>
    new Map(described().map((line) => [line.replace(/^.{3} | ".*"$/g, ""), line]));
  line.late = 100;
  line.hear = (data, pass) => {
    const before = lines();
    pass();
    for (const [label, after] of lines())
      if (before.has(label) && after !== before.get(label))
        changes.push([before.get(label), after, data.startsWith('{"page"')]);
  };
};

/**
 * The conversion of a text or an option on the server, the content of a form after it was sent, and
 * the input that only arrives on the server after a new connection if an event was waiting.
 */
const isFine = (story) => {
  const did = (name) =>
    story.some(
      ([verb, label], at) =>
        label === name ||
        (verb === "enter" && (isSent(story[at - 1][1]) ? "Send" : "Keep") === name),
    );
  const filled = (name) =>
    story.findLast(([verb, label]) => verb === "fill" && label === name)?.[2];
  return ([before, after, isStart]) => {
    const [name] = after.split(' "');
    if (
      (isStart && /Solo|Alone|Filter/.test(after)) ||
      after.includes("events") ||
      after === before.replace(/" (.*) "$/, '"$1"') ||
      (before === "(x) Way c" && after === "( ) Way c") ||
      after === "(x) Way a" ||
      // A field that was removed and added again is empty until the response to its text arrives.
      after === `${name} "${times[filled(name)] ?? filled(name)}"`
    )
      return true;
    return (
      did(/Free|Bare/.test(after) ? "Keep" : "Send") && /""$|^\( \)|^\[ \]|Pick "one"$/.test(after)
    );
  };
};

const late = async (page, address, name, number, random) => {
  // Some labels are left out, because the result would depend on the order. With Give, the values
  // of the second form are changed. And a change that is sent before the response to Add, Drop,
  // Mark or Land doesn't include the effect of those.
  const labels = few(
    everything.filter(
      (label) =>
        !/^(Give|Add|Drop|Mark|Line|Land|Town)/.test(label) &&
        (number % 2 || !["Send", "Keep"].includes(label)),
    ),
    random,
  );
  await visit(page, `${address}/?${name}`);
  await page.run(delay);
  const story = [];
  let isOn = true;
  while (story.length < steps || !isOn) {
    // No message arrives while a step is chosen and taken, because the target of the step could be
    // changed by it.
    await page.run(() => line.hold(true));
    const step = (isOn ? random.below(8) : random.below(4) && story.length < steps)
      ? await nextStep(page, story.at(-1), labels, random)
      : [isOn ? "disconnect" : "reconnect"];
    // If the last option for Way was c, option a is about to be selected by the server. If the last
    // option for Pick wasn't "three", the fields Reason and Until are about to be removed.
    const last = (kind) => story.findLast(([, label]) => label?.startsWith(kind));
    const isFit =
      step &&
      (isOn || !(step[0] === "enter" || isButton(step[1]))) &&
      // In a story, the responses to these steps and to a new connection arrive before the
      // connection is lost. If there is a "no" in the form, earlier changes are also rejected by
      // the server.
      (step[0] !== "disconnect" ||
        (await page.run(story.some((one) => one.includes("no")) ? isAnswered : isSettled))) &&
      !(step[2] === "no" && !isOn) &&
      !(step[0] === "enter" && number % 2 === 0) &&
      !(step[1] === "Way a" && last("Way")?.[1] === "Way c") &&
      !(/Reason|Until/.test(step[1]) && last("Pick")?.[2] !== "three") &&
      // If they're still there, their contents would be part of the next event.
      !(isOn && step[1] === "Pick" && step[2] === "three" && !(await page.run(isAnswered)));
    if (isFit) {
      await take(page, step);
      story.push(step);
      if (step[0].endsWith("connect")) isOn = step[0] === "reconnect";
    }
    await page.run(() => line.hold(false));
    if (!isFit) continue;
    // A change is sent with the complete form. Directly after Send, it would therefore include the
    // values that were just sent.
    if (step[1] === "Send" || (step[0] === "enter" && isSent(story.at(-2)[1])))
      await page.until(isAnswered);
    await pause(random.below(60));
  }
  await page.until(isAnswered);
  return {
    story,
    shown: await page.run(() => described()),
    changes: await page.run(() => changes),
  };
};

/**
 * Send a form with Enter, and continue typing before the response arrives. The results are the
 * content of the field after all responses, and after the focus has left the field.
 */
const typedOn = async (page, address, name) => {
  await visit(page, `${address}/?${name}`);
  await page.run(delay);
  await page.run(() => line.hold(true));
  for (const step of [["fill", "Text", "one"], ["enter"], ["fill", "Text", " two "]])
    await take(page, step);
  await page.run(() => line.hold(false));
  await page.until(isAnswered);
  const during = await page.run(contentOf, selectors.Text);
  await page.run(() => document.activeElement.blur());
  return [during, await page.run(contentOf, selectors.Text)];
};

/**
 * The connection is lost while the focus is in a field that depends on another choice. On the new
 * page, this field doesn't exist until the response to the form arrives. The result is the element
 * with the focus after that.
 */
const backIn = async (page, address, name) => {
  await visit(page, `${address}/?${name}`);
  await take(page, ["choose", "Pick", "three"]);
  await page.until(isAnswered);
  await take(page, ["fill", "Reason", "a line"]);
  await page.until(isAnswered);
  await page.run((selector) => document.querySelector(selector).setSelectionRange(2, 4), selectors.Reason);
  await cut(page);
  await connect(page);
  await page.until(isAnswered);
  return page.run(() => {
    const { name, value, selectionStart, selectionEnd } = document.activeElement;
    return [name, value, selectionStart, selectionEnd].join();
  });
};

/**
 * Enter only the day or the month of a time, and try to send the form with this button. Then enter
 * all of it. The results are the text in another field of the form after each try, whether the time
 * is still incomplete after the first one, and the time in the last event.
 */
const incomplete = async (page, address, name, text, time, button) => {
  await visit(page, `${address}/?${name}`);
  await take(page, ["fill", text, "one"]);
  await page.run((selector) => document.querySelector(selector).focus(), selectors[time]);
  for (const digit of "05") await page.press(digit);
  const isIncomplete = (selector) => document.querySelector(selector).validity.badInput;
  await page.until(isIncomplete, { given: [selectors[time]] });
  const found = [];
  for (const step of [["click", button], nothing]) await take(page, step);
  await page.until(isAnswered);
  found.push(await page.run(contentOf, selectors[text]), await page.run(isIncomplete, selectors[time]));
  for (const step of [["fill", time, "2026-03-01T09:30"], ["click", button]]) await take(page, step);
  await page.until(isAnswered);
  found.push(await page.run(contentOf, selectors[text]));
  return [...found, await page.run(() => /time (.*)\./.exec(document.querySelector("output").textContent)[1])];
};

/**
 * Reload a page without a new connection. In Safari, the content of the fields is then restored
 * before the script is run, so a time is already in the time zone of the browser. The same is done
 * here. The result is the content of the field.
 */
const reloaded = async (browser, address, name) => {
  const page = await open(browser);
  await visit(page, `${address}/?${name}`);
  await page.before((selector, text) => {
    line.cut();
    document.addEventListener("readystatechange", () => {
      if (document.readyState === "interactive") document.querySelector(selector).value = text;
    });
  }, selectors.Time, times["2026-03-01T09:30"]);
  await page.run(() => location.reload()).catch(() => {});
  await page.until(() => performance.getEntriesByType("navigation")[0].type === "reload" && document.readyState === "complete");
  const found = await page.run(contentOf, selectors.Time);
  await page.close();
  return found;
};

// Before the script is loaded

/**
 * Take these steps on a page that has just arrived, before the script is run. When a page is opened
 * again from the history, there are no steps.
 */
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

/**
 * The content of a page after all responses, with one more event. The button for it is only clicked
 * after the other responses, because it's moved by them if there are more fields above it.
 */
const settled = async (page) => {
  await page.until(isAnswered);
  await take(page, nothing);
  await page.until(isAnswered);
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
    // All changes are in the same event, so the fields for this option aren't added if there's a
    // "no" in it.
    const all = [...story, step || []], isLost = all.some(([, , given]) => given === "no") && all.some(([, other, given]) => other === "Pick" && given === "three");
    if (step && !isLost) story.push(step);
  }
  await page.before(`(...given) => (${takeEarly})(...given, ${put})`, story, selectors);
  await visit(page, `${address}/?${name}`);
  const shown = await settled(page);
  await visit(page, `${address}/?${name}-first`);
  // In Chrome, the page can be left before the response to this arrives.
  await page.run(() => history.back()).catch(() => {});
  await page.until((name) => location.search === name, { given: [`?${name}`] });
  await connected(page);
  const back = await settled(page);
  await page.close();
  return { story, shown, back, problems: page.problems };
};

// Both browsers

/** The content of the page after each step in the simulated browser of `maratus/testing/story`. */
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
            .filter((part) => !/^\[(Send|Keep|Add)\]( \[Drop\] \[Mark\])?$/.test(part))
            .map((part) => part.replace(/^\[Give\] \[Nothing\] /, ""))
            .map((part) => part.replace(/(?<=(?:Time|Until) ").*(?="$)/, (time) => times[time])),
        ),
    );
};

/** Check these stories, and print the shortest ones with a difference. */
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
/** Only the fields, without the number of events and the error for the last one. */
const inFields = (shown = []) => shown.filter((line) => !/ events, |a no in it/.test(line));
/** Without the time in the last event, which depends on the order of the events. */
const withoutTime = (shown = []) => shown.map((line) => line.replace(/, time .*/, "."));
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
  let typed, kept, half, again;
  await Promise.all(
    Array.from({ length: lanes }, async (_, lane) => {
      const page = await open(browser);
      for (let number = lane; number < stories; number += lanes) {
        const random = randomFrom(seed * 100_000 + number);
        same[number] = await compared(page, address, `${name}${number}`, random, written[number]);
        if (number % 4 === 0)
          slow[number / 4] = await late(page, address, `${name}-late${number}`, number / 4, random);
        if (number % 12 === 0)
          soon[number / 12] = await early(browser, address, `${name}-early${number}`, random);
      }
      if (lane === 0) {
        typed = await typedOn(page, address, `${name}-on`);
        kept = await backIn(page, address, `${name}-back`);
        half = [
          await incomplete(page, address, `${name}-half`, "Text", "Time", "Send"),
          await incomplete(page, address, `${name}-half`, "Free Text", "Free Time", "Keep"),
        ];
        again = await reloaded(browser, address, `${name}-again`);
      }
      problems.push(...page.problems);
      await page.close();
    }),
  );
  problems.push(...soon.flatMap((one) => one.problems));
  check(
    `${name}: no errors in the console`,
    problems.length === 0,
    problems.slice(0, 3).join("\n"),
  );

  const there = replayed(
    folder,
    same.map((story) => story.map(({ step }) => step)),
  );
  report(
    `${name}: the same as in ${same.length} stories with ${same.flat().length} steps`,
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
    `${name}: and at the end of ${slow.length} with delayed responses`,
    slow,
    slow.flatMap(({ story, shown }, number) => {
      // The number of times that a form is sent again depends on the time of the new connection.
      const [end, there] = [shown, ends[number]?.at(-1)].map(inFields);
      return end.join() === there.join() ? [] : [`${listed(story)}${apart(name, end, there)}`];
    }),
  );
  report(
    `${name}: an old value is never restored by a delayed response`,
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
    `${name}: text that is typed after Enter is preserved until the focus leaves the field`,
    typed.join("|") === " two |two",
    typed.join("|"),
  );
  check(
    `${name}: the focus is still in a field that is removed and added again by a new connection`,
    kept === "reason,a line,2,4",
    kept,
  );
  check(
    `${name}: a form with an incomplete time isn't sent, even with novalidate`,
    half.every((one) => one.join() === "one,true,,2026-03-01T09:30"),
    half.join(" | "),
  );
  check(`${name}: a restored time isn't converted again after a reload`, again === "", again);

  // On the server, these are the same as changes that were waiting for the connection.
  const starts = replayed(
    folder,
    soon.map(({ story }) => [["disconnect"], ...story, ["reconnect"], nothing]),
  );
  report(
    `${name}: the same after 4 steps before the script, ${soon.length} times`,
    soon,
    soon.flatMap(({ story, shown }, number) => {
      // Each change is sent with the current content of the complete form, so a "no" is included in
      // all of them. The changes are sent in the order of the fields on the page.
      const isTaken = !story.some((step) => step.includes("no"));
      const [end, there] = [shown, starts[number]?.at(-1)].map(isTaken ? withoutTime : inFields);
      return end.join() === there.join() ? [] : [`${listed(story)}${apart(name, end, there)}`];
    }),
  );
  // In Chrome, the old content of the fields is restored. In Bare, it isn't replaced, because this
  // field has no `value` from the server.
  const [fresh, ...others] = [
    replayed(folder, [[nothing]])[0][0],
    ...soon.map((one) => one.back),
  ].map((all) => all.filter((part) => !part.startsWith("Bare")));
  report(
    `${name}: a page that is opened again from the history is the same as a new one`,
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
else console.log("Firefox wasn't found, so the steps are only taken in Chrome. Set FIREFOX to use one");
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
