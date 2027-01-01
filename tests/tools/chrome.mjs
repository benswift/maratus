// Control a headless Chrome, for tests of pages on this computer. Each page is opened in a separate
// browser context, like the browser of another person, unless `beside` is set.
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

/** The Chrome in the variable CHROME, one that was installed by a tool, or that of the system. */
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

/** The key codes of keys that are neither letters nor digits. */
const numbers = { Backspace: 8, Tab: 9, Enter: 13, Escape: 27, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Delete: 46, "?": 191 };

/** Start Chrome. `flags` are additional options. */
export async function chrome({ flags = [] } = {}) {
  const program = whichChrome();
  if (!program) throw new Error("there's no Chrome here. Set CHROME to one");
  const profile = mkdtempSync(join(tmpdir(), "chrome-"));
  const clear = () => rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  // Commands are sent through a pipe, so that no other program on this computer can send any. The
  // sandbox of Chrome isn't available on Ubuntu, and only our own pages are opened. Temporary files
  // of Chrome remain on the disk when it's killed, so they're stored in the profile. On macOS,
  // Chrome doesn't update a window that is behind others, unless this is turned off. With the last
  // option, the key for the cookies isn't stored in the keychain of macOS, for which a confirmation
  // can be required. On Linux, Chrome waits at its start until the message buses of the system and of
  // the session have responded, so it's started without them.
  const child = spawn(program, [
    "--headless=new", "--no-sandbox", "--remote-debugging-pipe", "--no-first-run",
    "--disable-background-networking", "--disable-component-update", "--disable-sync",
    "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding",
    "--disable-background-timer-throttling", "--use-mock-keychain",
    ...flags, `--user-data-dir=${profile}`, "about:blank",
  ], {
    stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"],
    env: { ...process.env, TMPDIR: profile, DBUS_SESSION_BUS_ADDRESS: "disabled:", DBUS_SYSTEM_BUS_ADDRESS: "disabled:" },
  });
  const gone = new Promise((done) => child.once("exit", done));
  process.once("exit", () => {
    child.kill("SIGKILL");
    clear();
  });

  const answers = new Map(), pages = new Map();
  let last = 0, held = "", said = "";
  child.stderr.setEncoding("utf8").on("data", (data) => {
    said = (said + data).slice(-2000);
  });
  // These pipes are closed when Chrome ends. All waiting commands then fail.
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
      failed(new Error(`${method}: no response from Chrome in 30 s ${JSON.stringify(params).slice(0, 200)}\n${said}`));
    }, 30_000).unref();
    answers.set(id, { done, failed, method, late });
    child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0");
  });

  return {
    /** Open a page, in the same browser context as `beside`, or in a new one. */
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
        /** The errors in the console of the page. */
        problems,
        /**
         * The dialogs that were opened by the page, such as "beforeunload". They're all accepted.
         */
        questions,
        send,
        /** Run a function in the page. The arguments have to be valid JSON values. */
        async run(what, ...given) {
          const { result, exceptionDetails } = await send("Runtime.evaluate", {
            expression: `(${what})(...${JSON.stringify(given)})`, awaitPromise: true, returnByValue: true, userGesture: true,
          });
          if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
          return result.value;
        },
        /** Run a function in every page from now on, before the scripts of the page. */
        before: (what, ...given) => send("Page.addScriptToEvaluateOnNewDocument", { source: `(${what})(...${JSON.stringify(given)})` }),
        navigate: (address) => send("Page.navigate", { url: address }),
        /** Send a mouse event at a position: "down", "up" or "move". */
        mouse(kind, x, y) {
          if (kind !== "move") isDown = kind === "down";
          return send("Input.dispatchMouseEvent", {
            type: { down: "mousePressed", up: "mouseReleased", move: "mouseMoved" }[kind], x, y,
            button: isDown || kind === "up" ? "left" : "none", buttons: isDown ? 1 : 0, clickCount: kind === "move" ? 0 : 1,
          });
        },
        /** A picture of the window, as a PNG in Base64. */
        picture: async () => (await send("Page.captureScreenshot", { format: "png" })).data,
        type: (text) => send("Input.insertText", { text }),
        /** Choose a file, by its path on this computer. */
        async attach(selector, file) {
          const { result } = await send("Runtime.evaluate", { expression: `document.querySelector(${JSON.stringify(selector)})` });
          await send("DOM.setFileInputFiles", { files: [file], objectId: result.objectId });
        },
        /**
         * Press a key. The name is the value of `event.key`, so "W" is used together with `shift`.
         */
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
