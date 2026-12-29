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
import { tap, withMore } from "./page.mjs";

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

/** The numbers of the keys that aren't a letter or a digit. */
const numbers = { Backspace: 8, Tab: 9, Enter: 13, Escape: 27, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Delete: 46, "?": 191 };

/** Starts one, with more of its own options in `flags`. */
export async function chrome({ flags = [] } = {}) {
  const program = whichChrome();
  if (!program) throw new Error("there's no Chrome here. Set CHROME to one");
  const profile = mkdtempSync(join(tmpdir(), "chrome-"));
  const clear = () => rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  // Commands go through a pipe, so that nobody else on this machine can send any. Ubuntu
  // doesn't let Chrome make its sandbox, and these pages are our own. What Chrome puts into the
  // folder for temporary files stays there when it's ended from outside, so that's in its profile.
  // Chrome draws no window that macOS says is behind others, unless it's told to. The last option
  // keeps the key for its cookies out of the keychain of macOS, which can ask a person first.
  const child = spawn(program, [
    "--headless=new", "--no-sandbox", "--remote-debugging-pipe", "--no-first-run",
    "--disable-background-networking", "--disable-component-update", "--disable-sync",
    "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding",
    "--disable-background-timer-throttling", "--use-mock-keychain",
    ...flags, `--user-data-dir=${profile}`, "about:blank",
  ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], env: { ...process.env, TMPDIR: profile } });
  const gone = new Promise((done) => child.once("exit", done));
  process.once("exit", () => {
    child.kill("SIGKILL");
    clear();
  });

  const answers = new Map(), pages = new Map();
  let last = 0, held = "";
  // These break when Chrome ends. Whatever waits for an answer then fails by itself.
  for (const end of [3, 4]) child.stdio[end].on("error", () => {});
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
      let isDown = false;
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

      const page = withMore({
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
        /** Runs a function in every page from now on, before the page's own scripts. */
        before: (what, ...given) => send("Page.addScriptToEvaluateOnNewDocument", { source: `(${what})(...${JSON.stringify(given)})` }),
        navigate: (address) => send("Page.navigate", { url: address }),
        /** What the mouse does at a place: "down", "up" or "move". */
        mouse(kind, x, y) {
          if (kind !== "move") isDown = kind === "down";
          return send("Input.dispatchMouseEvent", {
            type: { down: "mousePressed", up: "mouseReleased", move: "mouseMoved" }[kind], x, y,
            button: isDown || kind === "up" ? "left" : "none", buttons: isDown ? 1 : 0, clickCount: kind === "move" ? 0 : 1,
          });
        },
        /** What the window shows, as a PNG in base64. */
        picture: async () => (await send("Page.captureScreenshot", { format: "png" })).data,
        type: (text) => send("Input.insertText", { text }),
        /** Chooses a file, by its path on this computer. */
        async attach(selector, file) {
          const { result } = await send("Runtime.evaluate", { expression: `document.querySelector(${JSON.stringify(selector)})` });
          await send("DOM.setFileInputFiles", { files: [file], objectId: result.objectId });
        },
        /** Presses a key as it's called in `event.key`, so "W" goes with `shift`. */
        async press(key, { shift = false } = {}) {
          const text = key === "Enter" ? "\r" : key.length === 1 ? key : undefined;
          const code = /^\d$/.test(key) ? `Digit${key}` : /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : key === "?" ? "Slash" : key;
          const what = { key, code, modifiers: shift ? 8 : 0, windowsVirtualKeyCode: numbers[key] ?? key.toUpperCase().charCodeAt(0) };
          await send("Input.dispatchKeyEvent", { type: "keyDown", ...what, ...(text ? { text } : {}) });
          await send("Input.dispatchKeyEvent", { type: "keyUp", ...what });
        },
        close: () => call("Target.closeTarget", { targetId }),
      });
      await page.before(tap);
      if (url) await page.go(url);
      return page;
    },
    async close() {
      child.kill();
      await gone;
      clear();
    },
  };
}
