// Drives a Chrome without a window, for tests of pages on this machine. Each page that it
// opens is like the browser of another person, unless it's told to share one.
//
//     const browser = await chrome();
//     const page = await browser.open("http://127.0.0.1:4000/");
//     await page.click("button");
//     await page.until(() => document.querySelector("output").value === "1");
import { spawn } from "node:child_process";
import { existsSync, globSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

/** The Chrome in CHROME, one that a tool installed, or the system's. */
export function whichChrome() {
  const installed = [
    ...globSync(join(homedir(), ".agent-browser/browsers/chrome-*/chrome")),
    ...globSync(join(homedir(), ".cache/ms-playwright/chromium-*/chrome-linux*/chrome")),
  ].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const paths = (process.env.PATH ?? "").split(":");
  const usual = ["google-chrome", "chromium", "chromium-browser"].flatMap((name) => paths.map((path) => join(path, name)));
  return [
    process.env.CHROME,
    installed.at(-1),
    ...usual,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find((file) => file && existsSync(file));
}

const wait = (time) => new Promise((done) => setTimeout(done, time));

/** Where a live page isn't what the server has last sent, such as a button that has kept the
 *  value of an earlier one. What people have typed doesn't count. Runs in the page. */
function differences() {
  const found = [];
  const compare = (is, wanted, path) => {
    const at = `${path} ${wanted.nodeName.toLowerCase()}`.trim();
    if (is.nodeName !== wanted.nodeName) return found.push(`${at}: there's a ${is.nodeName.toLowerCase()}`);
    if (is.nodeType !== Node.ELEMENT_NODE) return is.nodeValue === wanted.nodeValue || found.push(`${path}: “${is.nodeValue.trim()}”, not “${wanted.nodeValue.trim()}”`);
    const isWaiting = is.hasAttribute("data-phx-disabled");
    if (wanted.getAttribute("phx-update") === "ignore") return;
    for (const name of new Set([...is.getAttributeNames(), ...wanted.getAttributeNames()])) {
      if (["data-cinch-dirty", "data-phx-disabled", "data-phx-orig-text"].includes(name) || (isWaiting && name === "disabled")) continue;
      const [one, other] = [is.getAttribute(name), wanted.getAttribute(name)];
      if (one !== other && !(is.name === "form.base" && name === "value")) found.push(`${at}: ${name} is ${one}, not ${other}`);
    }
    if (is.nodeName !== "TEXTAREA" && !isWaiting) inside(is, wanted, at);
  };
  const inside = (is, wanted, path) => {
    const [some, others] = [is, wanted].map((one) => [...one.childNodes]);
    if (some.length !== others.length) found.push(`${path}: ${some.length} nodes, not ${others.length}`);
    else some.forEach((one, at) => compare(one, others[at], path));
  };
  for (const view of globalThis.cinchwebSocket?.views.values() ?? []) {
    if (!view.tree) continue;
    const template = document.createElement("template");
    template.innerHTML = CinchLive.renderTree(view.tree, view.components);
    inside(view.el, template.content, "");
  }
  return found;
}

/** Starts one, with more of its own options in `flags`. */
export async function chrome({ flags = [] } = {}) {
  const program = whichChrome();
  if (!program) throw new Error("there's no Chrome here. Set CHROME to one");
  const profile = mkdtempSync(join(tmpdir(), "chrome-"));
  // Commands go through a pipe, so that nobody else on this machine can send any. Ubuntu
  // doesn't let Chrome make its sandbox, and these pages are our own.
  const child = spawn(program, [
    "--headless=new", "--no-sandbox", "--remote-debugging-pipe", "--no-first-run",
    "--disable-background-networking", "--disable-component-update", "--disable-sync",
    ...flags, `--user-data-dir=${profile}`, "about:blank",
  ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
  const gone = new Promise((done) => child.once("exit", done));
  process.once("exit", () => child.kill("SIGKILL"));

  const answers = new Map(), pages = new Map();
  let last = 0, held = "";
  child.stdio[4].setEncoding("utf8");
  child.stdio[4].on("data", (data) => {
    const parts = (held + data).split("\0");
    held = parts.pop();
    for (const part of parts) {
      const message = JSON.parse(part);
      if (message.id) {
        if (!answers.has(message.id)) continue;
        const { done, failed, method, late } = answers.get(message.id);
        clearTimeout(late);
        answers.delete(message.id);
        if (message.error) failed(new Error(`${method}: ${message.error.message}`));
        else done(message.result);
      } else pages.get(message.sessionId)?.heard(message);
    }
  });
  const call = (method, params = {}, sessionId) => new Promise((done, failed) => {
    const id = ++last;
    const late = setTimeout(() => {
      answers.delete(id);
      failed(new Error(`${method}: no answer from Chrome in 30 s ${JSON.stringify(params).slice(0, 200)}`));
    }, 30_000).unref();
    answers.set(id, { done, failed, method, late });
    child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0");
  });

  return {
    /** Opens a page, in the same browser as `beside` or in a new one. */
    async open(url, { beside, width = 900, height = 700 } = {}) {
      const browserContextId = beside?.context ?? (await call("Target.createBrowserContext")).browserContextId;
      const { targetId } = await call("Target.createTarget", { url: "about:blank", browserContextId, width, height, newWindow: true });
      const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true });
      const send = (method, params) => call(method, params, sessionId);
      const problems = [], questions = [];
      pages.set(sessionId, {
        heard({ method, params }) {
          if (method === "Page.javascriptDialogOpening") {
            questions.push(params.type);
            send("Page.handleJavaScriptDialog", { accept: true });
          }
          if (method === "Runtime.exceptionThrown") problems.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
          if (method === "Runtime.consoleAPICalled" && params.type === "error") problems.push(params.args.map((one) => one.value ?? one.description).join(" "));
          if (method === "Log.entryAdded" && params.entry.level === "error") problems.push(`${params.entry.text} ${params.entry.url ?? ""}`);
        },
      });
      await Promise.all([send("Runtime.enable"), send("Log.enable"), send("Page.enable")]);

      const page = {
        context: browserContextId,
        /** What the page itself complained about. */
        problems,
        /** The dialogs that the page has opened, such as "beforeunload". They're all accepted. */
        questions,
        send,
        /** Runs a function in the page, with arguments that JSON can hold. */
        async run(what, ...given) {
          const { result, exceptionDetails } = await send("Runtime.evaluate", {
            expression: `(${what})(...${JSON.stringify(given)})`, awaitPromise: true, returnByValue: true, userGesture: true,
          });
          if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
          return result.value;
        },
        /** Waits until a function in the page says yes, and tells how long that took in ms. */
        async until(what, { given = [], limit = 10_000 } = {}) {
          const start = performance.now();
          for (;;) {
            // The page can be on its way to another one.
            if (await page.run(what, ...given).catch(() => false)) return Math.round(performance.now() - start);
            if (performance.now() - start > limit) throw new Error(`waited ${limit} ms for ${what} ${JSON.stringify(given)}`);
            await wait(10);
          }
        },
        /** Goes to an address. Chrome can drop this if the page is just arriving at another
         *  one, so wait for that first. */
        async go(address) {
          await send("Page.navigate", { url: address });
          await page.until((wanted) => document.readyState === "complete" && location.href === wanted, { given: [new URL(address).href] });
        },
        /** Clicks in the middle of an element, as a mouse does that stays down for `hold` ms. */
        async click(selector, { hold = 0 } = {}) {
          const { x, y } = await page.run((selector) => {
            const element = document.querySelector(selector);
            if (!element) throw new Error(`there's no ${selector} to click`);
            element.scrollIntoView({ block: "nearest", behavior: "instant" });
            const { x, y, width, height } = element.getBoundingClientRect();
            return { x: x + width / 2, y: y + height / 2 };
          }, selector);
          const mouse = (type) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
          await mouse("mousePressed");
          if (hold) await wait(hold);
          await mouse("mouseReleased");
        },
        type: (text) => send("Input.insertText", { text }),
        differences: () => page.run(differences),
        /** Chooses a file, by its path on this computer. */
        async attach(selector, file) {
          const { result } = await send("Runtime.evaluate", { expression: `document.querySelector(${JSON.stringify(selector)})` });
          await send("DOM.setFileInputFiles", { files: [file], objectId: result.objectId });
        },
        async press(key) {
          for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key, code: key, ...(key === "Enter" && type === "keyDown" ? { text: "\r" } : {}), windowsVirtualKeyCode: { Backspace: 8, Tab: 9, Enter: 13, Escape: 27, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Delete: 46 }[key] });
        },
        close: () => call("Target.closeTarget", { targetId }),
      };
      if (url) await page.go(url);
      return page;
    },
    async close() {
      child.kill();
      await gone;
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
}
