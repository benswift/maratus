// Sign in to an application over HTTP, with simulated browsers and authenticators:
//
//     node tests/signing-in.mjs PROGRAM sqlite|postgres FOLDER
//
// PROGRAM is the compiled program in tests/accounts. FOLDER is the folder for the SQLite database,
// or the folder of the PostgreSQL socket. Ada is an admin of the application, and Edda and Vera are
// members.
import { spawnSync } from "node:child_process";
import { request } from "node:http";
import { device, text } from "./tools/device.mjs";
import { start } from "./tools/server.mjs";
import { connect } from "./tools/socket.mjs";

const [program, engine, folder] = process.argv.slice(2);
const database = engine === "sqlite" ? `sqlite:${folder}/accounts.db` : `postgres:${folder}`;
let failed = 0;
function check(name, found, expected) {
  const fine = expected instanceof RegExp ? expected.test(found) : found === expected;
  if (!fine) failed++;
  console.log(fine ? "ok  " : "FAIL", fine ? name : `${name}: ${found}\n     and not ${expected}`);
}

const serve = () => start(program, ["serve", "--port", "0", "--database", database], { stdio: ["ignore", "pipe", "inherit"] });
let server = await serve(), { port } = new URL(server.address);

/** Run the program with other arguments, for example to create a link. */
function run(...words) {
  const { status, stdout, stderr } = spawnSync(program, [...words, "--database", database], { encoding: "utf8" });
  return status === 0 ? stdout.trimEnd() : `no: ${stderr.trimEnd()}`;
}
const linkFor = (email) => new URL(run("link", email)).pathname;

/**
 * A browser with cookies, but without scripts. With a copy of another browser's `jar`, it's the
 * browser of somebody who has stolen the cookies.
 */
function browser({ origin = `http://127.0.0.1:${port}`, jar = new Map() } = {}) {
  const { host } = new URL(origin);
  const ask = (method, path, form, headers = {}) => new Promise((done, stop) => {
    const body = form ? new URLSearchParams(form).toString() : "";
    request({
      method, path, port, host: "127.0.0.1",
      headers: {
        Host: host, "Content-Length": body.length,
        ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
        ...(method === "POST" ? { Origin: origin } : {}),
        ...(jar.size ? { Cookie: [...jar].map((one) => one.join("=")).join("; ") } : {}),
        ...headers,
      },
    }, async (answer) => {
      let all = "";
      for await (const data of answer.setEncoding("utf8")) all += data;
      const cookies = answer.headers["set-cookie"] ?? [];
      for (const cookie of cookies) {
        const [name, value] = cookie.split(/[=;]/);
        if (/Max-Age=0/.test(cookie)) jar.delete(name);
        else jar.set(name, value);
      }
      const why = /class="notice \w+">(?:<span[^>]*>[^<]*<\/span>)?([^<]*)/.exec(all)?.[1].replaceAll("&#39;", "'");
      done({ status: answer.statusCode, to: answer.headers.location, headers: answer.headers, cookies, text: all, why, title: /<h1>(.*?)<\/h1>/.exec(all)?.[1] });
    }).on("error", stop).end(body);
  });
  const post = (path, form = {}, headers) => ask("POST", path, form, headers);
  return {
    origin, jar, post,
    get: (path, headers) => ask("GET", path, undefined, headers),
    /** Open a link that is only valid once. */
    async open(link) {
      return post(link);
    },
    async add(mine, change = {}) {
      const options = JSON.parse((await post("/account/passkeys/options")).text);
      mine.person = options.user.id;
      return post("/account/passkeys", { answer: mine.make(change.challenge ?? options.challenge, change) });
    },
    async signIn(mine, change = {}) {
      const options = JSON.parse((await post("/sign-in/options")).text);
      return post("/sign-in", { to: change.to ?? "/", answer: mine.show(change.challenge ?? options.challenge, change) });
    },
    /** The person who is signed in, or the address of the redirect. */
    async who() {
      const page = await ask("GET", "/");
      return /You are (\w+)/.exec(page.text)?.[1] ?? page.to;
    },
  };
}
const short = ({ status, to, why }) => [status, to ?? why].filter(Boolean).join(" ");
const later = (seconds) => browser().get(`/later/${seconds}`);
const didNot = "422 That didn't work. Try again.", tooLate = "422 That took too long. Try again.";

// The first link

check("the message that nobody can sign in", server.said, /^Nobody can sign in yet\. To create a link for signing in, run this program with: link ada@example\.org https:\/\/…$/m);
check("a link for nobody", run("link", "nobody@example.org"), "no: There's no active account with the email address nobody@example.org");
check("a link for a site", run("link", "ADA@example.org", "https://lunch.example/"), /^https:\/\/lunch\.example\/sign-in\/[0-9a-f]{64}$/);
const ada = browser(), edda = browser();
{
  check("a page for others", short(await ada.get("/")), "303 /sign-in");
  check("another page for others", short(await ada.get("/?a=1&b=2")), "303 /sign-in?to=%2F%3Fa%3D1%26b%3D2");
  check("a page that doesn't exist", short(await ada.get("/nothing")), "303 /sign-in?to=%2Fnothing");
  check("the account page", short(await ada.get("/account")), "303 /sign-in?to=%2Faccount");
  const older = linkFor("ada@example.org"), link = linkFor("ada@example.org");
  check("an older link", (await ada.get(older)).title, "This link isn&#39;t valid any more");
  for (const time of [1, 2]) check(`opening the page of a link, time ${time}`, (await ada.get(link)).title, "Sign in as Ada");
  const opened = await ada.open(link);
  check("opening a link", short(opened), "303 /account?did=link");
  check("its cookies", opened.cookies.join("\n"), /^session=[0-9a-f]{64}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=1209600\nsession-recent=[0-9a-f]{64}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=1200$/);
  check("Ada is signed in", await ada.who(), "Ada");
  check("a link that has been used", short(await browser().open(link)), "404");
  check("opening the page of the link", (await browser().get(link)).status, 404);
  const old = linkFor("edda@example.org");
  await later(3 * 86400 + 1);
  check("a link after three days", short(await edda.open(old)), "404");
}

// A new passkey

const phone = device("P-256", ada.origin), laptop = device("Ed25519", ada.origin), key = device("RSA", ada.origin);
{
  check("Ada's account page after a while", short(await ada.get("/account")), "303 /sign-in?to=%2Faccount");
  check("adding a passkey after a while", short(await ada.post("/account/passkeys", { answer: "{}" })), "303 /sign-in?to=%2Faccount");
  check("options for one after a while", short(await ada.post("/account/passkeys/options")), "303 /sign-in?to=%2Faccount");
  check("a page for a link after a while", short(await ada.get("/account/links/2")), "303 /sign-in?to=%2Faccount%2Flinks%2F2");
  check("another way to write an address", short(await ada.get("/%61ccount?a=1")), "303 /sign-in?to=%2Faccount");
  check("the sign-in page there", (await ada.get("/sign-in?to=%2Faccount")).title, "Sign in");
  await ada.open(linkFor("ada@example.org"));
  await edda.open(linkFor("edda@example.org"));

  const options = JSON.parse((await ada.post("/account/passkeys/options")).text);
  check("the options for a passkey", JSON.stringify({ ...options, challenge: 0, user: { ...options.user, id: 0 } }), JSON.stringify({
    rp: { id: "127.0.0.1", name: "127.0.0.1" }, user: { id: 0, name: "ada@example.org", displayName: "Ada" }, challenge: 0,
    pubKeyCredParams: [-8, -7, -257].map((alg) => ({ type: "public-key", alg })), timeout: 600000, excludeCredentials: [],
    authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" }, attestation: "none",
  }));
  phone.person = options.user.id;
  const answer = phone.make(options.challenge);
  check("a passkey with somebody else's challenge", short(await edda.post("/account/passkeys", { answer })), tooLate);
  check("the same challenge afterwards", short(await ada.post("/account/passkeys", { answer })), tooLate);
  check("the browser can delete that one", (await ada.post("/account/passkeys", { answer })).text, new RegExp(`data-unknown="${phone.id}"`));
  check("a passkey with a challenge for signing in",
    short(await ada.add(phone, { challenge: JSON.parse((await ada.post("/sign-in/options")).text).challenge })), tooLate);
  check("a passkey with an unknown challenge", short(await ada.add(phone, { challenge: phone.asked })), tooLate);
  check("a passkey at another origin", short(await ada.add(phone, { origin: "http://127.0.0.1:1" })), didNot);
  check("no passkey", short(await ada.post("/account/passkeys", { answer: "" })), didNot);
  {
    const late = JSON.parse((await ada.post("/account/passkeys/options")).text).challenge;
    await later(601);
    check("a passkey after ten minutes", short(await ada.add(phone, { challenge: late })), tooLate);
  }

  const last = JSON.parse((await ada.post("/account/passkeys/options")).text), right = phone.make(last.challenge);
  phone.person = last.user.id;
  check("a passkey", short(await ada.post("/account/passkeys", { answer: right })), "303 /account?did=passkey");
  const again = await ada.post("/account/passkeys", { answer: right });
  check("the same answer twice", short(again), tooLate);
  check("that one isn't deleted in the browser", again.text, /data-unknown=""/);
  check("the passkey is listed on the page", (await ada.get("/account")).text, /Google Password Manager, added <time[^>]*>[^<]*<\/time>, never used/);
  const more = JSON.parse((await ada.post("/account/passkeys/options")).text);
  check("the user handle of another one is the same", more.user.id, last.user.id);
  check("existing passkeys are excluded on the device", JSON.stringify(more.excludeCredentials), JSON.stringify([{ type: "public-key", id: phone.id }]));
  check("a second passkey", short(await ada.add(laptop)), "303 /account?did=passkey");
  check("one for Edda", short(await edda.add(key)), "303 /account?did=passkey");
}

// Signing in with a passkey

{
  const other = browser();
  check("a passkey", short(await other.signIn(phone)), "303 /");
  check("it's Ada's", await other.who(), "Ada");
  check("the last use is on the page", (await other.get("/account")).text, /last used <time/);
  check("another type of key", short(await browser().signIn(laptop)), "303 /");
  check("Edda's", short(await edda.signIn(key, { to: "/?a=1" })), "303 /?a=1");
  check("it's Edda's", await edda.who(), "Edda");
  check("with a redirect to another site", short(await browser().signIn(phone, { to: "//elsewhere.example/" })), "303 /");
  const options = JSON.parse((await other.post("/sign-in/options")).text), answer = phone.show(options.challenge);
  await browser().post("/sign-in", { answer });
  check("the same answer twice", short(await browser().post("/sign-in", { answer })), tooLate);
  check("an unknown challenge", short(await browser().signIn(phone, { challenge: phone.asked })), tooLate);
  check("a challenge for a new passkey",
    short(await browser().signIn(phone, { challenge: JSON.parse((await other.post("/account/passkeys/options")).text).challenge })), "303 /");
  const late = JSON.parse((await other.post("/sign-in/options")).text).challenge;
  await later(601);
  check("a challenge after ten minutes", short(await browser().signIn(phone, { challenge: late })), tooLate);
  const wrong = phone.person;
  phone.person = text(Buffer.alloc(32));
  check("another user handle", short(await browser().signIn(phone)), didNot);
  phone.person = wrong;
  check("another device's key", short(await browser().signIn({ show: (...given) => JSON.stringify({ ...JSON.parse(laptop.show(...given)), rawId: phone.id }) })), didNot);
  check("a device with a signature counter", short(await browser().signIn(phone, { count: 5 })), "303 /");
  check("the same counter", short(await browser().signIn(phone, { count: 5 })), didNot);
  check("no count", short(await browser().signIn(phone)), didNot);
  check("the next counter", short(await browser().signIn(phone, { count: 6 })), "303 /");
  const unknown = device("P-256", ada.origin), turned = await browser().signIn(unknown);
  check("a passkey that doesn't exist", short(turned), "404 This passkey isn't in your account any more. Use another one, or a password.");
  check("the browser can delete it", turned.text, new RegExp(`data-unknown="${unknown.id}"`));
  const open = linkFor("edda@example.org");
  await other.get("/active/2/no");
  const inactive = await browser().signIn(key);
  check("an account that isn't active", short(inactive), "422 Your account isn't active at the moment.");
  check("that passkey isn't deleted in the browser", inactive.text, /data-unknown=""/);
  check("a session of it", await edda.who(), "/sign-in");
  check("a link for it", run("link", "edda@example.org"), "no: There's no active account with the email address edda@example.org");
  await other.get("/active/2/yes");
  check("the session once it's active again", await edda.who(), "/sign-in");
  check("a link from before", short(await browser().open(open)), "404");
  check("the passkey once it's active again", short(await browser().signIn(key)), "303 /");
  await edda.signIn(key);
  const same = linkFor("edda@example.org");
  await other.get("/email/2/edda@example.org");
  check("a link after saving the same address", (await browser().get(same)).title, "Sign in as Edda");
  await other.get("/email/2/edda@example.com");
  check("one for an address that isn't the account's any more", short(await browser().open(same)), "404");
  check("existing sessions aren't affected", await edda.who(), "Edda");
  await other.get("/email/2/edda@example.org");
}

// Passwords

const words = "four words and a comma", others = "five other words, and a comma";
const enter = (who, password, email = "edda@example.org") => who.post("/sign-in", { to: "/", email, password });
const wrong = "422 The email address or the password isn't right. After several wrong passwords, you may have to wait for up to an hour before you can try again.";
{
  const other = browser();
  await edda.signIn(key);
  await other.signIn(key);
  check("a password before there is one", short(await enter(browser(), words)), wrong);
  check("a short password", short(await edda.post("/account/password", { password: "soup" })), "422 Use at least 15 characters, such as four or five words.");
  check("one with the name of the site", short(await edda.post("/account/password", { password: "edda.127.0.0.1!" })), /^422 This password is mostly /);
  check("a password", short(await edda.post("/account/password", { password: words })), "303 /account?did=password");
  check("the session with which it was chosen", await edda.who(), "Edda");
  check("another session", await other.who(), "/sign-in");
  check("signing in", short(await enter(other, words)), "303 /");
  check("an address in capitals", short(await enter(browser(), words, "EDDA@Example.org")), "303 /");
  check("another password", short(await enter(browser(), others)), wrong);
  check("an account that doesn't exist", short(await enter(browser(), words, "nobody@example.org")), wrong);
  check("somebody without a password", short(await enter(browser(), words, "vera@example.org")), wrong);
  check("a link for an address in capitals", run("link", "MIA@EXAMPLE.ORG"), /\/sign-in\//);
  check("a link for another address that would be treated as the same in some databases", run("link", "m\u0130a@example.org"), "no: There's no active account with the email address m\u0130a@example.org");
  check("the address is still in the form", (await enter(browser(), others)).text, /name="email" value="edda@example\.org"/);
  check("another password as a replacement", short(await edda.post("/account/password", { password: others })), "303 /account?did=password");
  check("the first one", short(await enter(browser(), words)), wrong);
  check("the second one", short(await enter(browser(), others)), "303 /");
  await later(11);

  for (let time = 1; time <= 5; time++) await enter(browser(), words);
  check("the right one after five wrong ones", short(await enter(browser(), others)), wrong);
  await later(29);
  check("half a minute later, nearly", short(await enter(browser(), others)), wrong);
  await later(2);
  check("half a minute later", short(await enter(browser(), others)), "303 /");
  await enter(browser(), words);
  check("counting starts again", short(await enter(browser(), others)), "303 /");
  await later(11);

  // The delay increases with each wrong attempt, up to an hour.
  for (let time = 1; time <= 100; time++) {
    await enter(browser(), words);
    await later(3601);
  }
  check("after 100 wrong ones", short(await enter(browser(), others)), wrong);
  await edda.signIn(key);
  await edda.post("/account/password", { password: words });
  check("with a new one, signing in is possible", short(await enter(browser(), words)), "303 /");

  await later(11);
  const all = await Promise.all(Array.from({ length: 60 }, (_, time) => enter(browser(), words, `somebody-${time}@example.org`)));
  check("60 attempts at once", JSON.stringify([wrong, "422 Many people are signing in at the moment. Try again in a few seconds."].map((said) => all.filter((one) => short(one) === said).length)), "[50,10]");
  check("a passkey at the same time", short(await browser().signIn(phone, { count: 7 })), "303 /");
  const changing = browser();
  await changing.signIn(key);
  check("a new password at the same time", short(await changing.post("/account/password", { password: others })), "422 Many people are signing in at the moment. Try again in a few seconds.");
  await later(11);
  check("ten seconds later", short(await enter(browser(), words)), "303 /");
}

// Sessions

{
  const first = browser(), second = browser(), third = browser();
  for (const one of [first, second, third]) await one.signIn(key);
  const copy = () => browser({ jar: new Map(first.jar) });
  let thief = copy();
  check("a copy of the cookies", await thief.who(), "Edda");
  const open = linkFor("edda@example.org");
  check("signing out everywhere else", short(await first.post("/account/others")), "303 /account?did=others");
  check("those sessions", JSON.stringify([await first.who(), await second.who(), await third.who()]), JSON.stringify(["Edda", "/sign-in", "/sign-in"]));
  check("the copy", await thief.who(), "/sign-in");
  check("a link from before", short(await browser().open(open)), "404");
  thief = copy();
  const left = await first.post("/sign-out");
  check("signing out", short(left), "303 /");
  check("the cookies are deleted", left.cookies.join("\n"), ["session", "session-recent"].map((name) => `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`).join("\n"));
  check("a copy of them isn't valid", await thief.who(), "/sign-in");

  await second.signIn(key);
  const before = second.jar.get("session");
  check("the redirect of the sign-in page", short(await second.get("/sign-in?to=%2F%3Fa%3D1")), "303 /?a=1");
  check("without an address, to the first page", short(await second.get("/sign-in")), "303 /");
  await later(1201);
  check("after twenty minutes", await second.who(), "Edda");
  // The message about the last action is only displayed once.
  for (const path of ["/account", "/account?did=link"]) check(`${path} then`, short(await second.get(path)), "303 /sign-in?to=%2Faccount");
  check("changing something then", short(await second.post("/account/others")), "303 /sign-in?to=%2Faccount");
  check("the reason is on the sign-in page", (await second.get("/sign-in?to=%2Faccount")).text, /Sign in again to see or change how you do that/);
  const late = second.jar.get("session-recent");
  await second.signIn(key, { to: "/account" });
  check("after signing in again", (await second.get("/account")).status, 200);
  check("the session is still valid", second.jar.get("session"), before);
  await ada.signIn(phone, { count: 8 });
  for (const [whose, recent] of [["nobody's", ""], ["an old one", late], ["Ada's", ada.jar.get("session-recent")]]) {
    const other = browser({ jar: new Map([["session", before], ["session-recent", recent]]) });
    check(`the session without that, but ${whose}`, short(await other.get("/account")), "303 /sign-in?to=%2Faccount");
  }
  await later(14 * 86400 - 1201 - 60);
  check("a minute less than two weeks after signing in for the first time", await second.who(), "Edda");
  await later(60);
  check("two weeks after that", await second.who(), "/sign-in");

  await second.signIn(key);
  thief = browser({ jar: new Map(second.jar) });
  await second.signIn(phone, { count: 9 });
  check("somebody else in the same browser", await second.who(), "Ada");
  check("the session before", await thief.who(), "/sign-in");
}

// Sign-in methods of a person

{
  await edda.signIn(key);
  const other = browser();
  await other.signIn(key);
  check("removing somebody else's passkey", (await edda.post(`/account/passkeys/${phone.id}/remove`)).status, 404);
  const removed = await edda.post(`/account/passkeys/${key.id}/remove`);
  check("removing a passkey", short(removed), `303 /account?did=no-passkey&gone=${key.id}`);
  check("the browser can delete it", (await edda.get(removed.to)).text, new RegExp(`data-unknown="${key.id}"`));
  check("no other one can be deleted with an address", (await edda.get(`/account?gone=${phone.id}`)).text, /data-unknown=""/);
  check("the other session", await other.who(), "/sign-in");
  check("this one", await edda.who(), "Edda");
  check("the passkey afterwards", (await browser().signIn(key)).status, 404);
  check("removing the only way to sign in", short(await edda.post("/account/password/remove")), "422 This is the only way to sign in to your account. Add another one first.");
  check("it's still valid", short(await enter(browser(), words)), "303 /");
  await edda.add(key);
  check("removing the password", short(await edda.post("/account/password/remove")), "303 /account?did=no-password");
  check("the password afterwards", short(await enter(browser(), words)), wrong);
  check("removing the only passkey", short(await edda.post(`/account/passkeys/${key.id}/remove`)), /^422 This is the only way/);
}

// Links for others

{
  await ada.signIn(phone, { count: 10 });
  check("a page for a link", (await ada.get("/account/links/3")).title, "A link for Vera");
  const made = await ada.post("/account/links/3"), link = /value="([^"]*\/sign-in\/[0-9a-f]{64})"/.exec(made.text)[1];
  check("a link for Vera", link.startsWith(`${ada.origin}/sign-in/`), true);
  check("an email with it", decodeURIComponent(/mailto:[^"]*/.exec(made.text)[0]).replaceAll("&amp;", "&"),
    `mailto:vera@example.org?subject=Sign in to 127.0.0.1&body=Open this link to sign in as vera@example.org. It can be used once, within three days.\n\n${link}\n`);
  const vera = browser();
  check("Vera opens it", short(await vera.open(new URL(link).pathname)), "303 /account?did=link");
  check("Vera is signed in", await vera.who(), "Vera");
  check("a link for nobody", (await ada.get("/account/links/9")).status, 404);
  check("the page isn't available to Edda", (await edda.get("/account/links/1")).status, 404);
  check("Edda can't create a link", (await edda.post("/account/links/1")).status, 404);
  check("nobody else can", short(await browser().post("/account/links/1")), "303 /sign-in?to=%2Faccount");
}

// Other sites, and other addresses of this one

{
  const answer = phone.show(phone.asked);
  check("another site's page", (await browser().post("/sign-in", { answer }, { Origin: "https://elsewhere.example" })).status, 403);
  check("another site's page, with the current headers of browsers", (await ada.post("/sign-out", {}, { "Sec-Fetch-Site": "cross-site" })).status, 403);
  check("Ada is still signed in", await ada.who(), "Ada");
  const open = browser({ origin: "http://lunch.example" });
  check("without HTTPS", (await open.post("/sign-in/options")).text, /open this page with https:\/\//);
  check("a password without HTTPS", short(await enter(open, words)), "403");
  const safe = browser({ origin: "https://lunch.example" }), tablet = device("P-256", safe.origin);
  const opened = await safe.open(linkFor("vera@example.org"));
  check("the cookies with HTTPS", opened.cookies.join("\n"), /^__Host-session=[0-9a-f]{64}; Secure; Path=\/; HttpOnly; SameSite=Lax; Max-Age=1209600\n__Host-session-recent=[0-9a-f]{64}; Secure; Path=\/; HttpOnly; SameSite=Lax; Max-Age=1200$/);
  check("Vera is signed in", await safe.who(), "Vera");
  check("a passkey for this name", short(await safe.add(tablet)), "303 /account?did=passkey");
  check("signing in with it", short(await safe.signIn(tablet)), "303 /");
  check("it isn't valid at another name", short(await browser({ origin: "https://www.lunch.example" }).signIn(tablet)), didNot);
  const plain = browser({ origin: "https://lunch.example" });
  plain.jar.set("session", safe.jar.get("__Host-session"));
  check("a cookie that another program on this domain could set", await plain.who(), "/sign-in");

  // In an attack on the network, a page can be displayed at http://lunch.example, and Firefox sends
  // the cookies there.
  const Cookie = [...safe.jar].map((one) => one.join("=")).join("; "), Host = "lunch.example";
  const page = async (headers) => {
    const { status, socket } = await connect(server.address, "/", { Host, ...headers });
    socket.destroy();
    return status;
  };
  check("a live page", await page({ Cookie, Origin: "https://lunch.example" }), 101);
  check("one from a page without HTTPS", await page({ Cookie, Origin: "http://lunch.example" }), 403);
  check("a form from there in an old browser", (await safe.post("/account/others", {}, { Origin: "http://lunch.example" })).status, 403);
  check("Vera is still signed in", await safe.who(), "Vera");

  check("signing out", (await safe.post("/sign-out")).cookies.join("\n"), ["session", "session-recent"].map((name) => `__Host-${name}=; Secure; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`).join("\n"));
}

// Other tests

{
  check("the address for password managers", short(await browser().get("/.well-known/change-password")), "303 /account");
  check("no address of these pages", (await browser().get("/sign-in/a/b")).status, 404);
  check("another method", (await browser().get("/sign-out")).status, 404);
  const page = await browser().get("/sign-in");
  check("the page can't be in a frame of another site", page.headers["content-security-policy"], "frame-ancestors 'self'");
  check("the page isn't cached", page.headers["cache-control"], "no-store");
  const odd = await browser().get("/sign-in?to=" + encodeURIComponent('"><script>'));
  check("an unusual address for the redirect", odd.text.includes("<script>"), false);
  await server.stop();
  server = await serve();
  ({ port } = new URL(server.address));
  check("no message once somebody can sign in", server.said, /^http:\/\/\S+\/\n$/);
  check("Ada's session still exists", await ada.who(), "Ada");
}

// Requests that aren't sent by any browser

{
  const other = browser();
  const long = async (form) => {
    const from = performance.now(), { status } = await other.post("/sign-in", form).catch(({ code }) => ({ status: code }));
    return `${status}${performance.now() - from > 2000 ? " after some time" : ""}`;
  };
  for (const size of [6_000, 300_000, 400_000]) check(`JSON with ${size} brackets`, await long({ answer: "[".repeat(size) }), "413");
  check("a long number", await long({ answer: "1".repeat(400_000) }), "413");
  check("a long address for the redirect", await long({ to: `/${"a".repeat(900_000)}` }), "413");
  for (const form of [{ email: "\0", password: words }, { email: "ada@example.org", password: "\0" }, { answer: "\0" }]) check(`a character that isn't possible in PostgreSQL: ${JSON.stringify(form)}`, await long(form), "422");
  check("one in the path", (await other.get("/sign-in/%00")).status, 400);
  check("one after it", short(await ada.get("/account?gone=%00")), "200");
  check("JSON with the maximum depth", await long({ answer: "[".repeat(5_000) }), "422");
  check("a number with the maximum length", await long({ answer: "1".repeat(16_000) }), "422");
  check("an address with the maximum length", (await other.get(`/sign-in?to=/${"a".repeat(15_000)}`)).status, 200);

  await later(14 * 86400);
  while (Number((await other.get("/tokens")).text) > 0) await other.post("/sign-out");
  const all = Array.from({ length: 250 }, () => other.post("/sign-in/options"));
  await Promise.all(all);
  check("the challenges of a flood", (await other.get("/tokens")).text, "250");
  await later(601);
  const counts = [];
  for (let time = 1; time <= 4; time++) {
    await other.post("/sign-out");
    counts.push((await other.get("/tokens")).text);
  }
  check("they're deleted in parts", counts.join(), "150,50,0,0");
}

await server.stop();
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
