// People sign in to a new project in a real browser: with a link, a passkey and a password. The
// passkeys are on a device that Chrome simulates. Firefox can't do that here, so people only have
// a link and a password there.
//
//     node tests/passkeys.mjs COMMAND
//
// COMMAND is maratus.
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chrome, whichChrome } from "./tools/chrome.mjs";
import { firefox, whichFirefox } from "./tools/firefox.mjs";
import { start } from "./tools/server.mjs";

const command = resolve(process.argv[2]);
if (!whichChrome()) {
  console.log("There's no Chrome here. Set CHROME to one");
  process.exit(77);
}
let failed = 0, where = "";
function check(name, found, expected = true) {
  const fine = expected instanceof RegExp ? expected.test(found) : JSON.stringify(found) === JSON.stringify(expected);
  if (!fine) failed++;
  console.log(fine ? "ok  " : "FAIL", `${where}, ${name}`, fine ? "" : `${JSON.stringify(found)}\n     and not ${expected}`);
}
const pause = (time) => new Promise((done) => setTimeout(done, time));

/** A person's page, with what these tests do on it. */
const handy = (page, address, { click } = page) => Object.assign(page, {
  /** Waits for a button first that only the page's script shows. */
  async click(selector) {
    await page.until((selector) => document.querySelector(selector)?.checkVisibility({ visibilityProperty: true }), { given: [selector] });
    await click(selector);
  },
  arrives: (path) => page.until((path) => document.readyState === "complete" && location.pathname === path, { given: [path] }),
  says: (selector, words) => page.until((selector, words) => document.querySelector(selector)?.textContent.includes(words), { given: [selector, words] }),
  visit: (path) => page.go(address + path),
  count: (selector) => page.run((selector) => document.querySelectorAll(selector).length, selector),
  async fill(selector, text) {
    await page.run((selector) => document.querySelector(selector).select(), selector);
    await page.type(text);
  },
  async signOut() {
    await page.click('form[action="/sign-out"] button');
    await page.arrives("/sign-in");
  },
  /** Signs in with a device that somebody touches from now on. It can still answer what the page
   *  has just asked before, and then there's nothing left to click. */
  signInWithPasskey: () => page.click(withPasskey).catch(() => {}),
  async signIn(password) {
    await page.fill("#email", "admin@example.org");
    await page.fill("#password", password);
    await page.click(".edit button");
  },
  /** What the page has complained about, apart from answers with these numbers. */
  complaints: (...expected) => page.problems.filter((one) => !expected.some((status) => one.includes(`status of ${status} `))),
});
const addPasskey = 'form[action="/account/passkeys"] button', withPasskey = 'form[data-passkey="/sign-in/options"] button';
const savePassword = 'form[action="/account/password"] button', words = "four words and a comma";

/** Gives a page a device with passkeys. Somebody touches it whenever it asks, or nobody does. */
async function device(page) {
  await page.before(() => {
    const { credentials } = navigator, { get } = credentials;
    window.asked = 0;
    credentials.get = (...options) => {
      const answer = get.apply(credentials, options);
      window.asked++;
      return answer;
    };
  });
  await page.send("WebAuthn.enable", { enableUI: false });
  const { authenticatorId } = await page.send("WebAuthn.addVirtualAuthenticator", { options: {
    protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true,
    automaticPresenceSimulation: true,
  } });
  const all = async () => (await page.send("WebAuthn.getCredentials", { authenticatorId })).credentials;
  return {
    all,
    /** Waits until the page has asked so many times for a passkey. It asks once by itself. */
    asked: (times) => page.until((times) => window.asked >= times, { given: [times] }),
    /** Counts for what the page asks from now on. */
    touched: (enabled) => page.send("WebAuthn.setAutomaticPresenceSimulation", { authenticatorId, enabled }),
    recognises: (isUserVerified) => page.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified }),
    /** Adds a passkey that no site knows. */
    add: () => page.send("WebAuthn.addCredential", { authenticatorId, credential: {
      credentialId: randomBytes(16).toString("base64"), isResidentCredential: true, rpId: "localhost", signCount: 0, userHandle: randomBytes(32).toString("base64"),
      privateKey: generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"),
    } }),
    /** Waits for ten seconds until the passkeys are so. */
    async until(is) {
      for (let time = 0; time < 200; time++) {
        if (is(await all())) return true;
        await pause(50);
      }
      return JSON.stringify(await all());
    },
  };
}

/** The page for signing in while its script is still on the way, and in a browser without scripts. */
async function withoutScript(browser, address) {
  const page = handy(await browser.open(address + "/sign-in"), address);
  const seen = () => page.run(() => [
    Math.round(document.querySelector("#password").getBoundingClientRect().y),
    ...["form[data-passkey]", ".shows"].map((selector) => document.querySelector(selector)).map((one) => one.checkVisibility({ visibilityProperty: true })),
  ].join());
  const usual = await seen(), [at] = usual.split(",");
  await page.send("Network.enable");
  await page.send("Network.setBlockedURLs", { urls: ["*accounts.js*"] });
  await page.visit("/sign-in");
  check("nothing jumps when the script comes", [usual, await seen()], [`${at},true,true`, `${at},false,false`]);
  await page.send("Emulation.setScriptExecutionDisabled", { value: true });
  await page.navigate(address + "/sign-in");
  await page.until(() => matchMedia("(scripting: none)").matches && document.querySelector("#password"));
  const [above, ...shown] = (await seen()).split(",");
  check("without scripts there's no gap", Number(above) < Number(at) && shown.join() === "false,false");
  await page.close();
}

async function withPasskeys(browser, address, link) {
  const page = handy(await browser.open(address + "/sign-in"), address), phone = await device(page);
  await page.go(link);
  check("a link says whose it is", await page.run(() => document.querySelector("h1").textContent), "Sign in as Admin");
  // A double click, with the answer to the first one still on its way
  const slow = (latency) => page.send("Network.emulateNetworkConditions", { offline: false, latency, downloadThroughput: -1, uploadThroughput: -1 });
  const [x, y] = await page.run(() => {
    const { x, y, width, height } = document.querySelector("main button").getBoundingClientRect();
    return [x + width / 2, y + height / 2];
  });
  await page.send("Network.enable");
  await slow(500);
  for (const kind of ["down", "up", "down", "up"]) {
    await page.mouse(kind, x, y);
    await pause(60);
  }
  await slow(0);
  await page.arrives("/account");
  check("the page asks for another way to sign in", await page.run(() => document.querySelector(".notice").textContent), /add a passkey or a password/);
  check("a reload doesn't say it again", await page.run(() => location.search), "");

  await page.click(addPasskey);
  await page.says(".notice", "You can sign in with the new passkey");
  const [made] = await phone.all();
  check("a passkey", [made.rpId, made.isResidentCredential, made.userName, made.userDisplayName], ["localhost", true, "admin@example.org", "Admin"]);
  check("the page has it", await page.count("main li button[formaction]"), 1);
  await page.click(addPasskey);
  await page.says(".problem", "There's a passkey for your account on this device already.");
  check("a device makes only one", (await phone.all()).length, 1);

  // The browser offers passkeys in the field for the address, and the device agrees at once.
  await page.click('form[action="/sign-out"] button');
  await page.arrives("/");
  check("signing in where the browser fills in the address", await page.run(() => document.querySelector("h1").textContent), "What's for lunch?");

  await phone.touched(false);
  await page.signOut();
  await phone.asked(1);
  await phone.recognises(false);
  await phone.touched(true);
  await page.click(withPasskey);
  await page.says(".problem", "Nothing has happened");
  check("somebody whom the device doesn't recognise", await page.run(() => location.pathname), "/sign-in");
  // In this order, because the page is asking again by now.
  await phone.touched(false);
  await phone.recognises(true);
  await page.visit("/sign-in?to=%2Faccounts");
  await phone.asked(1);
  await page.click(withPasskey);
  await phone.asked(2);
  await phone.touched(true);
  await page.signInWithPasskey();
  await page.arrives("/accounts");
  check("a second click on the button", true);

  await page.visit("/accounts/1/edit");
  await page.until(() => document.documentElement.dataset.live === "connected");
  await page.fill('[name="name"]', "Ada");
  await page.click('main button[type="submit"], main .main');
  await page.arrives("/accounts/1");
  await page.visit("/account");
  check("another name reaches the device", await phone.until((all) => all[0]?.userDisplayName === "Ada"));

  // Twenty minutes later, this window asks who it is, while another one is still open.
  const other = handy(await browser.open(address + "/", { beside: page }), address);
  const connected = () => other.until(() => document.documentElement.dataset.live === "connected");
  await connected();
  await other.run(() => (window.isSame = true));
  await phone.touched(false);
  await page.send("Network.deleteCookies", { name: "session-recent", url: address });
  await page.visit("/accounts");
  await page.run(() => (location.href = "/account"));
  await page.arrives("/sign-in");
  check("the page for signing in says why", await page.run(() => document.querySelector("main p").textContent), "Sign in again to see or change how you do that.");
  await phone.asked(1);
  await phone.touched(true);
  await page.signInWithPasskey();
  await page.arrives("/account");
  await other.click(".dishes button");
  await other.until(() => document.querySelector(".dishes button").ariaPressed === "true");
  check("the other window goes on", await other.run(() => window.isSame));

  await page.fill("#password", words);
  await page.click(savePassword);
  await page.says(".notice", "The new password works from now on");
  await other.until(() => !window.isSame && location.pathname === "/");
  await connected();
  check("with another password, the other window starts again, and is still signed in", await other.count('.dishes [aria-pressed="true"]'), 1);
  await page.click("main li button[formaction]");
  await page.says(".notice", "The passkey is removed");
  check("a passkey that's removed here goes from the device too", await phone.until((all) => all.length === 0));

  await page.signOut();
  await phone.asked(1);
  await phone.add();
  await page.run(() => (location.href = "/account"));
  await page.says(".notice", "This passkey isn't in your account any more.");
  check("so does one that the site doesn't know", await phone.until((all) => all.length === 0));
  check("no complaints", [...page.complaints(404), ...other.complaints()], []);
}

async function withPassword(browser, address, link) {
  const page = handy(await browser.open(link), address);
  await page.click("main button");
  await page.until(() => !location.pathname.startsWith("/sign-in"));
  await page.visit("/account");
  check("the box for a password that others can see", await page.run(() => document.querySelector("#password").type), "password");
  await page.fill("#password", words);
  await page.click("[data-shows]");
  check("its button", await page.run(() => document.querySelector("#password").type), "text");
  const other = handy(await browser.open(address + "/", { beside: page }), address);
  await other.until(() => document.documentElement.dataset.live === "connected");
  // The other window has to load twice within a few seconds.
  await page.click(savePassword);
  await page.says(".notice", "The new password works from now on");
  await page.signOut();
  await other.arrives("/sign-in");
  check("signing out reaches the other window", true);

  check("the button for passkeys", await page.run(() => document.querySelector("form[data-passkey]").checkVisibility({ visibilityProperty: true })));
  await page.signIn("five other words, and a comma");
  await page.says(".notice", "The address or the password isn't right.");
  check("the address stays there", await page.run(() => document.querySelector("#email").value), "admin@example.org");
  await page.signIn(words);
  await page.arrives("/");
  check("a password", await page.count(".dishes button"), 3);

  await page.visit("/account/links/1");
  await page.click("main button");
  // The script shows the button once it works.
  await page.until(() => document.querySelector("[data-copies]")?.checkVisibility({ visibilityProperty: true }));
  await page.click("[data-copies]");
  await page.says("[data-copies]", "Copied");
  check("a link to copy", await page.run(() => document.querySelector("#link").value), new RegExp(`^${address}/sign-in/[0-9a-f]{64}$`));
  check("no complaints", [...page.complaints(422), ...other.complaints()], []);
}

mkdirSync(process.env.MARATUS_CACHE || tmpdir(), { recursive: true });
const folder = mkdtempSync(join(process.env.MARATUS_CACHE || tmpdir(), "passkeys-")), project = join(folder, "lunch");
process.once("exit", () => rmSync(folder, { recursive: true, force: true }));
spawnSync(command, ["new", "lunch", "--accounts"], { cwd: folder });
const server = await start(command, ["dev", "--port", "0"], { cwd: project });
const link = () => spawnSync(join(project, "build/dev/lunch"), ["link", "admin@example.org", server.address], { cwd: project, encoding: "utf8" }).stdout.trim();
for (const [name, make] of [["Chrome", chrome], ...(whichFirefox() ? [["Firefox", firefox]] : [])]) {
  where = name;
  const browser = await make();
  if (name === "Chrome") await withoutScript(browser, server.address);
  if (name === "Chrome") await withPasskeys(browser, server.address, /^Sign in as admin@example\.org with (\S+)$/m.exec(server.said)[1]);
  await withPassword(browser, server.address, link());
  await browser.close();
}
await server.stop();
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
