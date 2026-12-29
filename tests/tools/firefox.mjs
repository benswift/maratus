// Drives Firefox without a window, the same way as chrome.mjs. Its pages can do the same, apart
// from `send`, which is for commands that only Chrome has.
//
// In Firefox only the window in front has the focus, and the others hear nothing when somebody
// enters or leaves a field. So each person gets a Firefox of their own, and the next person gets
// it once that one's pages are closed.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tap, withMore } from "./page.mjs";

/** The Firefox in FIREFOX, or the system's. */
export const whichFirefox = () => [
  process.env.FIREFOX,
  ...(process.env.PATH ?? "").split(":").map((path) => join(path, "firefox")),
  "/Applications/Firefox.app/Contents/MacOS/firefox",
].find((file) => file && existsSync(file));

const settings = {
  "app.normandy.enabled": false,
  "browser.aboutwelcome.enabled": false,
  // Suggestions from forms sent earlier open a moment after typing, and scroll to the field.
  "browser.formfill.enable": false,
  "browser.shell.checkDefaultBrowser": false,
  "datareporting.policy.dataSubmissionEnabled": false,
  // Its window is in front, whatever other programs do.
  "focusmanager.testmode": true,
};

/** The characters that WebDriver uses for keys without one. */
const keys = {
  Backspace: "\uE003", Tab: "\uE004", Enter: "\uE007", Escape: "\uE00C", ArrowLeft: "\uE012",
  ArrowUp: "\uE013", ArrowRight: "\uE014", ArrowDown: "\uE015", Delete: "\uE017",
};
const shiftKey = "\uE008";

const clear = (profile) => rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

/** The processes, each with its profile. */
const running = new Map();
process.once("exit", () => {
  for (const child of running.keys()) child.kill("SIGKILL");
  for (const profile of running.values()) clear(profile);
});

/** One process, and a way to send it commands. `pages` are those that are open. */
async function start() {
  // Ubuntu's Firefox is a snap, which can't see a profile in the system's folder for such files.
  const folder = process.env.MARATUS_CACHE || join(import.meta.dirname, "../../build");
  mkdirSync(folder, { recursive: true });
  const profile = mkdtempSync(join(folder, "firefox-"));
  writeFileSync(join(profile, "user.js"), Object.entries(settings).map((one) => `user_pref(${one.map((part) => JSON.stringify(part)).join(", ")});\n`).join(""));
  const child = spawn(whichFirefox(), ["--headless", "--remote-debugging-port=0", "--no-remote", "--profile", profile, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const gone = new Promise((done) => child.once("exit", done));
  running.set(child, profile);
  const address = await new Promise((done, failed) => {
    let said = "";
    child.stderr.setEncoding("utf8").on("data", (data) => {
      said += data;
      const found = /ws:\/\/\S+/.exec(said);
      if (found) done(found[0]);
    });
    child.once("exit", () => failed(new Error(`Firefox didn't start\n${said}`)));
  });
  const socket = new WebSocket(`${address}/session`);
  await new Promise((done, failed) => {
    socket.onopen = done;
    socket.onerror = () => failed(new Error(`Firefox doesn't answer at ${address}`));
  });

  const answers = new Map(), pages = new Map();
  let last = 0;
  const call = (method, params = {}) => new Promise((done, failed) => {
    const id = ++last;
    const late = setTimeout(() => {
      answers.delete(id);
      failed(new Error(`${method}: no answer from Firefox in 30 s ${JSON.stringify(params).slice(0, 200)}`));
    }, 30_000).unref();
    answers.set(id, { done, failed, method, late });
    socket.send(JSON.stringify({ id, method, params }));
  });
  socket.onmessage = ({ data }) => {
    const said = JSON.parse(data);
    if (said.type === "event") return pages.get(said.params.context ?? said.params.source?.context)?.(said);
    if (!answers.has(said.id)) return;
    const { done, failed, method, late } = answers.get(said.id);
    clearTimeout(late);
    answers.delete(said.id);
    if (said.type === "error") failed(new Error(`${method}: ${said.message}`));
    else done(said.result);
  };
  await call("session.new", { capabilities: { alwaysMatch: { unhandledPromptBehavior: { default: "ignore" } } } });
  await call("session.subscribe", { events: ["log.entryAdded", "browsingContext.userPromptOpened"] });
  return {
    call,
    pages,
    async close() {
      child.kill();
      await gone;
      running.delete(child);
      clear(profile);
    },
  };
}

export async function firefox() {
  if (!whichFirefox()) throw new Error("there's no Firefox here. Set FIREFOX to one");
  const all = [], idle = [];

  return {
    /** Opens a page, in the same browser as `beside` or in a new one. */
    async open(url, { beside, width = 900, height = 700 } = {}) {
      let context = beside?.context;
      if (!context) {
        const process = idle.pop() ?? (await start().then((one) => (all.push(one), one)));
        // It has nothing from the person before, such as cookies.
        context = { process, person: (await process.call("browser.createUserContext")).userContext };
      }
      const { call, pages } = context.process;
      const { context: id } = await call("browsingContext.create", { type: "window", userContext: context.person });
      const problems = [], questions = [];
      pages.set(id, ({ method, params }) => {
        if (method === "log.entryAdded" && params.level === "error") problems.push(params.text);
        if (method === "browsingContext.userPromptOpened") {
          questions.push(params.type);
          call("browsingContext.handleUserPrompt", { context: id, accept: true });
        }
      });
      await call("browsingContext.setViewport", { context: id, viewport: { width, height } });
      const act = (type, name, actions, more) => call("input.performActions", { context: id, actions: [{ type, id: name, actions, ...more }] });
      const strike = (values) => act("key", "keys", values.flatMap((value) => [{ type: "keyDown", value }, { type: "keyUp", value }]));

      const page = withMore({
        context,
        problems,
        questions,
        async run(what, ...given) {
          const { result, exceptionDetails } = await call("script.callFunction", {
            functionDeclaration: `async (given) => JSON.stringify(await (${what})(...JSON.parse(given)))`,
            arguments: [{ type: "string", value: JSON.stringify(given) }],
            awaitPromise: true, target: { context: id }, userActivation: true,
          });
          if (exceptionDetails) throw new Error(exceptionDetails.text);
          return result.type === "string" ? JSON.parse(result.value) : undefined;
        },
        before: (what, ...given) => call("script.addPreloadScript", { contexts: [id], functionDeclaration: `() => { (${what})(...${JSON.stringify(given)}); }` }),
        navigate: (address) => call("browsingContext.navigate", { context: id, url: address, wait: "none" }),
        mouse: (kind, x, y) => act("pointer", "mouse", [
          { type: "pointerMove", x: Math.round(x), y: Math.round(y) },
          ...(kind === "move" ? [] : [{ type: kind === "down" ? "pointerDown" : "pointerUp", button: 0 }]),
        ], { parameters: { pointerType: "mouse" } }),
        picture: async () => (await call("browsingContext.captureScreenshot", { context: id })).data,
        type: (text) => strike([...text]),
        async press(key, { shift = false } = {}) {
          if (!shift) return strike([keys[key] ?? key]);
          await act("key", "keys", [{ type: "keyDown", value: shiftKey }, { type: "keyDown", value: key }, { type: "keyUp", value: key }, { type: "keyUp", value: shiftKey }]);
        },
        async attach(selector, file) {
          const { nodes } = await call("browsingContext.locateNodes", { context: id, locator: { type: "css", value: selector } });
          await call("input.setFiles", { context: id, element: { sharedId: nodes[0].sharedId }, files: [file] });
        },
        async close() {
          await call("browsingContext.close", { context: id });
          pages.delete(id);
          if (!pages.size) idle.push(context.process);
        },
      });
      await page.before(tap);
      if (url) await page.go(url);
      return page;
    },
    close: () => Promise.all(all.map((one) => one.close())),
  };
}
