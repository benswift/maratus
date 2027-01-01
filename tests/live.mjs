// Test the server with tests/programs/counter.cinch, without a browser: the messages for a change,
// and then clients that don't follow the protocol.
//
//     node tests/live.mjs PROGRAM
import net from "node:net";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { connect } from "./tools/socket.mjs";
import "./tools/stopped.mjs";

const server = spawn(process.argv[2], ["0"], { stdio: ["ignore", "pipe", "pipe"] });
process.on("exit", () => server.kill());
let logged = "";
server.stderr.on("data", (data) => (logged += data));
const origin = String(await new Promise((ready) => server.stdout.once("data", ready))).trim(), port = Number(new URL(origin).port);

let failed = 0;
const check = (name, isFine, more = "") => {
  if (!isFine) failed++;
  console.log(isFine ? "ok  " : "FAIL", name, more);
};
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const get = (path, options) => fetch(origin + path, { redirect: "manual", ...options });
const post = (path, options) => get(path, { method: "POST", ...options });
const repeat = (count, make) => Array.from({ length: count }, (_, at) => make(at));

/** Open a page, and read the first message, which contains the whole page. */
const open = async (path, headers) => {
  const one = await connect(origin, path, headers), first = await one.next();
  return Object.assign(one, { first, page: first?.op === 1 ? JSON.parse(first.text) : null });
};
/** The next message on a connection. */
const heard = async (one) => {
  const { op, text, size } = (await one.next()) ?? {};
  return { ...(op === 1 && text ? JSON.parse(text) : {}), op, text, size };
};
/** Wait for up to five seconds until the server closes a connection, and return the code. */
const ended = async (one) => {
  const late = pause(5000);
  while (await Promise.race([one.next(), late]));
  return one.code;
};
/** The HTML of a page after some changes. */
const changed = (html, ...all) => {
  for (const [at, gone, come] of all.flat()) html = html.slice(0, at) + come + html.slice(at + gone);
  return html;
};
/** The content of the elements with an `id` after these changes. */
const after = (...all) =>
  Object.fromEntries([...changed(...all).matchAll(/id="(\w+)"[^>]*>([^<]*)</g)].map(([, id, text]) => [id, text]));
/** Send these bytes on a separate connection, and return the first line of the response. */
const raw = (text) =>
  new Promise((done) => {
    const socket = net.connect(port, "127.0.0.1");
    let got = "";
    socket.on("data", (data) => (got += data));
    socket.on("close", () => done(got.split("\r\n")[0]));
    socket.on("error", () => done("reset"));
    socket.write(text);
    setTimeout(() => socket.destroy(), 1500);
  });

// These take some time, so the other tests run in parallel.

/** Send a body of 918,000 bytes in 17 seconds. */
const steady = new Promise((done) => {
  const socket = net.connect(port, "127.0.0.1");
  let got = "", sent = 0;
  socket.on("error", () => {});
  socket.on("data", (data) => (got += data));
  socket.on("close", () => done(got.split("\r\n")[0] || "nothing"));
  socket.write("POST /both HTTP/1.1\r\nHost: x\r\nConnection: close\r\nContent-Length: 918000\r\n\r\n");
  const each = setInterval(() => {
    socket.write(Buffer.alloc(5400, "a"));
    if (++sent === 170) clearInterval(each);
  }, 100);
});
/**
 * Send the headers for a body and only a part of the body. The result is the time in seconds until
 * the server closes the connection.
 */
const halfway = (whole, part) =>
  new Promise((done) => {
    const socket = net.connect(port, "127.0.0.1"), from = Date.now();
    socket.on("error", () => {});
    socket.on("close", () => done((Date.now() - from) / 1000));
    socket.resume();
    socket.write(`POST /both HTTP/1.1\r\nHost: x\r\nContent-Length: ${whole}\r\n\r\n`);
    socket.write(Buffer.alloc(part, "a"));
  });
/** The same for a message, with pings after the first part. */
const halfMessage = async () => {
  const one = await open("/patient"), from = Date.now();
  one.send("mo", { isLast: false });
  const ping = setInterval(() => one.send("", { op: 9 }), 1000);
  while (!one.isClosed && Date.now() - from < 25_000) await pause(50);
  clearInterval(ping);
  one.socket.destroy();
  return (Date.now() - from) / 1000;
};
const stopped = Promise.all([halfway(1000, 2), halfway(5_000_000, 4_000_000), halfMessage()]);

/** A page that is updated every few seconds, until that has happened twice. */
const patient = (async () => {
  const one = await open("/patient"), from = Date.now(), texts = [await heard(one), await heard(one)].map(({ news }) => news);
  const took = Date.now() - from;
  await pause(4000);
  const more = one.take().length;
  one.socket.destroy();
  return { texts, took, more };
})();

// Messages between a page and the server

const html = await (await get("/")).text(), note = /data-note="(\w+)"/.exec(html)[1];
const ada = await open("/");
check("the first message contains the whole page", html.includes(ada.page.page) && ada.page.title === "Counter" && ada.page.note === note, `${ada.first.size} bytes for ${ada.page.page.length} characters`);
{
  ada.send("more?by=2");
  const answer = await heard(ada), clicked = after(ada.page.page, answer.answer);
  check("a click", clicked.count === "2", `${answer.size} bytes: ${answer.text}`);
  check("the response includes the page's own message", clicked.heard === "1" && clicked.told === "1", JSON.stringify(clicked));
  ada.send("rename?name=Grace %26 Søren");
  const named = await heard(ada);
  check("one field", after(ada.page.page, answer.answer, named.answer).shown === "Grace &amp; Søren", `${named.size} bytes: ${named.text}`);
  ada.send("nothing?");
  const none = await heard(ada);
  check("no change", none.text === '{"answer":[]}', `${none.size} bytes`);
  ada.send("entitle?name=Ada+L&tags[]=a%26b&tags[]=c%3Dd&&empty&_target=tags[]");
  const entitled = await heard(ada);
  check("a new title, with all the fields", entitled.text === '{"answer":[],"title":"name=Ada L tags[]=a&b tags[]=c=d empty= _target=tags[]"}', entitled.text);
  check("no title without a change", html.includes("<title>Counter</title>") && ![answer, named, none].some(({ title }) => title));
  ada.send("");
  check("the response to an empty message is empty", (await ada.next()).size === 2);
}
{
  const same = (one, other) => ["content-type", "cache-control", "content-security-policy"].every((name) => one.headers.get(name) === other.headers.get(name));
  const [got, head, none] = await Promise.all([get("/"), get("/", { method: "HEAD" }), get("/none", { method: "HEAD" })]);
  check("the response to HEAD is the same as to GET, without the body", head.status === 200 && same(got, head) && Number(head.headers.get("content-length")) > 100 && (await head.text()) === "" && none.status === 404, `${head.status} ${head.headers.get("content-length")} ${none.status}`);
}
{
  const calls = async () => Number(await (await get("/calls")).text()), first = await calls(), from = Date.now();
  const abort = new AbortController(), stream = await get("/news", { signal: abort.signal });
  let got = "";
  setTimeout(() => ada.send("more?"), 250);
  setTimeout(() => post("/both"), 350);
  for await (const data of stream.body) {
    got += Buffer.from(data);
    if (got.split("event: counter\n").length > 2 && got.split("event: calls").length > 6) break;
  }
  abort.abort();
  const passed = Date.now() - from, more = (await calls()) - first;
  check("a stream of events", stream.headers.get("content-type") === "text/event-stream" && /event: calls\ndata: "\d+"\n\n/.test(got) && /event: counter\ndata: null\n\n/.test(got));
  check("`every` is called at the set interval, and the state is preserved between the calls", more >= 5 && more <= passed / 100 + 2, `${more} calls in ${passed} ms`);
  await heard(ada);
  const both = await heard(ada);
  ada.send("nothing?");
  const next = await heard(ada);
  check("a message on two topics arrives once", both.news?.length && next.answer, next.text);
}
{
  check("a message from a request arrives on the page", (await post("/add")).status === 303 && (await heard(ada)).news.length);
  // The numbers of messages and of updates are displayed on the page.
  const one = await open("/");
  await post("/add-many?count=900");
  const { news, text } = await heard(one), { heard: count, told } = after(one.page.page, news);
  check("900 messages at once are delivered in one call", count === "900" && told === "1", text);
  one.socket.destroy();
  await heard(ada);
}
for (const [name, leave] of [["closes the WebSocket", (one) => one.send("", { op: 8 })], ["closes the connection", (one) => one.socket.end()]]) {
  const one = await open("/"), other = await open("/"), changes = [];
  for (let i = 0; i < 5; i++) other.send("more?");
  leave(other);
  let count = "0";
  while (count !== "5") {
    const said = await Promise.race([heard(one), pause(1000)]);
    if (!said) break;
    changes.push(...said.news);
    count = after(one.page.page, changes).heard;
  }
  check(`events that were sent before the browser ${name} are still processed`, count === "5", count);
  one.socket.destroy();
  await pause(50);
  ada.take();
}

// Events and messages that fail

{
  const one = await open("/moody"), other = await open("/moody");
  let page = one.page.page;
  const alert = () => /<p class="alert" role="alert">([^<]*)</.exec(page)?.[1];
  const does = async (name) => {
    one.send(`${name}?`);
    let said = await heard(one);
    // A page that is behind can also be updated immediately before the response.
    for (; said.news; said = await heard(one)) page = changed(page, said.news);
    page = changed(page, said.answer);
    return said;
  };
  const learns = async (mood) => {
    await post(`/mood?is=${mood}`);
    const { news } = await heard(one);
    page = changed(page, news ?? []);
  };
  check("a page without an error has no message", !alert());
  await does("away");
  check("after an event that fails, the reason is displayed, and the rest of the page is unchanged", alert()?.startsWith("The database isn&#39;t available") && after(page).now === "fine", page);
  await does("rejected");
  check("for a failure, the message of the application is displayed", alert() === "Not &lt;today&gt;.", alert());
  await does("fault");
  check("the details of an error in the application are only in the log", alert()?.includes("an error in the application") && !page.includes("a test of"), alert());
  await does("calm");
  check("the message is removed with the next event", !alert() && after(page).now === "calm", page);
  const gone = await does("elsewhere");
  check("an event with a redirect to another page", gone.go === "/patient" && !alert(), gone.text);

  await learns("away");
  check("there's a notice on a page that can't be updated", alert()?.startsWith("This page may be out of date"), alert());
  const from = Date.now();
  page = changed(page, (await heard(one)).news);
  check("it's updated automatically later", !alert() && Date.now() - from < 3500, `after ${Date.now() - from} ms: ${page}`);
  await learns("away");
  await does("quiet");
  check("or with the next event", !alert() && after(page).now === "quiet", page);
  // The other page is updated with an event as well. As long as a page is behind, it's updated with
  // an empty list in place of the next messages.
  other.send("quiet?");
  while ((await heard(other)).news);
  one.take();
  await post("/mood?is=gone");
  const codes = await Promise.all([one, other].map(ended));
  check("a page that doesn't exist any more is reloaded", codes.join() === "4000,4000", codes.join());
}
// Every combination of three of these is sent as an address to go to, and the result is interpreted as
// in a browser.
for (const name of ["leave", "sign-in"]) {
  const pieces = ["", "/", "\\", " ", "\t", "\n", "\0", ".", ":", "?", "@", "%2F", "http:", "https:", "javascript:", "JAVA\tscript:"];
  const wrong = [];
  let opened = 0, refused = 0;
  // The number of events on a connection is limited.
  for (const first of pieces) {
    const one = await open("/moody");
    for (const second of pieces) {
      for (const third of pieces) {
        const to = `${first}${second}${third}evil.example/a`;
        one.send(`${name}?to=${encodeURIComponent(to)}`);
        const { go, failed, answer } = await heard(one);
        if (go) opened++;
        else refused++;
        if (go ? URL.parse(go, `${origin}/moody`)?.origin !== origin : !failed || !answer) wrong.push(JSON.stringify([to, go]));
      }
    }
    one.socket.destroy();
  }
  check(`no address leads to another site or is a script (${name})`, !wrong.length && opened > 1000 && refused > 1000, `${opened} opened, ${refused} refused ${wrong.slice(0, 20).join(" ")}`);
}
for (const [why, status, words] of [
  ["away", 503, "<h1>Not available at the moment</h1>"],
  ["fault", 500, "<h1>Not working</h1>"],
  ["gone", 404, "<h1>Not found</h1>"],
  ["forbidden", 403, "<h1>Not allowed</h1>"],
  ["rejected", 403, "Not &lt;today&gt;."],
  ["elsewhere", 303, ""],
]) {
  const answer = await get(`/refused?why=${why}`), text = await answer.text();
  check(`a page that can't be displayed (${why})`, answer.status === status && text.includes(words) && !text.includes("a test") && (status === 303 ? answer.headers.get("location") === "/patient" : text.includes("live.js")), `${answer.status} ${text}`);
}
{
  const watching = await open("/moody"), form = (event) => post(`/moody?event=${event}`);
  const [calm, away, gone] = [await form("calm"), await form("away"), await form("elsewhere")], texts = [await calm.text(), await away.text()];
  check("a submitted form has the same effect as the event", calm.status === 200 && after(texts[0]).now === "calm", `${calm.status} ${texts[0]}`);
  check("the message arrives on other pages", after(watching.page.page, (await heard(watching)).news).heard === "1");
  check("the reason for a failure is on the page", away.status === 422 && texts[1].includes('role="alert">The database isn'), `${away.status} ${texts[1]}`);
  check("a redirect to another page", gone.status === 303 && gone.headers.get("location") === "/patient", gone.status);
  const short = ({ status, headers }) => `${status} ${headers.get("location")}`;
  for (const [to, there] of [["/a b", "/a%20b"], ["https://evil.example/", null], ["//evil.example/", null], ["javascript:alert(1)", null]]) {
    const given = new URLSearchParams({ to });
    const [left, first] = [await post("/moody?event=leave", { body: given }), await get(`/first?${given}`)].map(short);
    check(`a redirect to an address from the form, ${to}`, left === `${there ? 303 : 422} ${there}`, left);
    check(`a redirect to an address from a visitor when a page is opened, ${to}`, first === `${there ? 303 : 403} ${there}`, first);
  }
  watching.socket.destroy();
}

// Other sites, and other people

{
  const add = (headers) => raw(`POST /add HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nContent-Length: 0\r\nConnection: close\r\n${headers.map((one) => `${one}\r\n`).join("")}\r\n`);
  for (const [name, ...headers] of [
    ["from our own page", "Sec-Fetch-Site: same-origin", `Origin: ${origin}`],
    ["from a bookmark", "Sec-Fetch-Site: none"],
    ["from our page in an old browser", `Origin: ${origin}`],
  ]) {
    const said = await add(headers);
    check(`a change ${name}`, said.includes("303") && (await heard(ada)).news.length, said);
  }
  for (const [name, ...headers] of [
    ["from another site", "Sec-Fetch-Site: cross-site", "Origin: http://evil.example"],
    ["from another host of the same site", "Sec-Fetch-Site: same-site", "Origin: http://other.example"],
    ["from another site without an Origin", "Sec-Fetch-Site: cross-site"],
    ["from another site in an old browser", "Origin: http://evil.example"],
    ["from Origin: null in an old browser", "Origin: null"],
    ["from an origin that only starts like ours", `Origin: ${origin}.evil.example`],
  ]) {
    const said = await add(headers);
    check(`no change ${name}`, said.includes("403"), said);
  }
  const seen = await get("/", { headers: { "Sec-Fetch-Site": "cross-site" } });
  check("a page can be opened with a link from another site", seen.status === 200 && seen.headers.get("content-security-policy") === "frame-ancestors 'self'");
}
for (const [name, headers] of [
  ["another site's page", { Origin: "http://evil.example" }],
  ["a page without an origin", {}],
  ["an origin that only starts like ours", { Origin: `${origin}.evil.example` }],
]) check(`${name} can't connect`, (await connect(origin, "/", headers)).status === 403);
// In an attack on the network, any page can be displayed at an http:// address with the name of a
// site that uses HTTPS.
for (const [name, status, headers] of [
  ["a page with HTTPS", 101, { Origin: "https://lunch.example" }],
  ["one without it, on a site that has none", 101, { Origin: "http://lunch.example" }],
  ["the same through a proxy", 101, { Origin: "http://lunch.example", "X-Forwarded-Proto": "http" }],
  ["one without it, although the proxy uses it", 403, { Origin: "http://lunch.example", "X-Forwarded-Proto": "https" }],
  ["one without it, although the cookie is from one with it", 403, { Origin: "http://lunch.example", Cookie: "__Host-session=somebody" }],
  ["one without it, as Firefox marks it", 403, { Origin: "http://lunch.example", "Sec-Fetch-Site": "cross-site" }],
  ["one on this computer", 101, { Origin: origin, Host: new URL(origin).host, "X-Forwarded-Proto": "https" }],
]) {
  const one = await connect(origin, "/", { Host: "lunch.example", ...headers });
  one.socket.destroy();
  check(`${name} ${status === 101 ? "can" : "can't"} connect`, one.status === status, one.status);
}
{
  const cookie = { Cookie: "session=somebody" };
  const [other, same] = await Promise.all([open("/", { Origin: origin, ...cookie }), open("/")]);
  const theirs = /data-note="(\w+)"/.exec(await (await get("/", { headers: cookie })).text())[1];
  check("the note of a page is different if another person has signed in", other.page.note !== note && other.page.note === theirs && same.page.note === note);
  for (const one of [other, same]) one.socket.destroy();
}

// Pages that can't be displayed

{
  let away;
  const seen = new Set(), from = Date.now();
  for (; Date.now() - from < 3000 && !(away && seen.size > 1); await pause(30)) {
    const answer = await get("/flicker");
    if (answer.status !== 200) away = answer;
    const one = await open("/flicker");
    seen.add(one.page ? "shown" : one.code);
    one.socket.destroy();
  }
  const words = await away?.text();
  check("a page that isn't available", away?.status === 503 && away.headers.get("retry-after") === "5" && words.includes("<title>Not available at the moment</title>") && words.includes("live.js"), words);
  check("the connection is closed with the code 1013, and a later attempt succeeds", seen.size === 2 && seen.has(1013) && seen.has("shown"), [...seen].join(" "));
  const none = await get("/none"), text = await none.text();
  check("a page that doesn't exist has the same layout as the others", none.status === 404 && text.includes("<title>Not found</title>") && text.includes("live.js"), text);
  const codes = await Promise.all(["/none", "/calls", "/nowhere"].map(async (path) => (await open(path)).code));
  check("a page that doesn't exist is reloaded after connecting", codes.join() === "4000,4000,4000", codes.join());
}
{
  const broken = await get("/said?it=a%0d%0aX-Other:%20b"), alone = await get("/said?it=a%0ab"), whole = await get("/said?it=a%09b");
  check("headers can't be added with a line break", broken.status === 500 && !broken.headers.has("x-other") && !broken.headers.has("x-said") && alone.status === 500 && whole.status === 200 && whole.headers.get("x-said") === "a\tb", `${broken.status} ${[...broken.headers.keys()]}`);
  const sent = await get("/to?it=/%09/evil.example"), split = await get("/to?it=/a%0d%0aX-Other:%20b"), to = [sent, split].map((one) => one.headers.get("location"));
  check("the address of a redirect is escaped", sent.status === 303 && to[0] === "/%09/evil.example" && split.status === 303 && !split.headers.has("x-other") && to[1].startsWith("/a%0D%0AX-Other:"), to.join(" "));
}
{
  const script = (headers) => get("/_maratus/live.js", { headers }), first = await script({}), text = await first.text();
  const again = await script({ "If-None-Match": first.headers.get("etag") }), other = await script({ "If-None-Match": '"1"' });
  check("a script that hasn't changed isn't sent again", first.status === 200 && again.status === 304 && (await again.text()) === "" && other.status === 200, `${text.length} bytes`);
  const names = ["live.js", "ui.js", "resources.js", "ui.css", "resources.css", "theme.css"];
  const same = await Promise.all(names.map(async (name) => (await (await get(`/_maratus/${name}`)).text()) === readFileSync(new URL(`../client/${name}`, import.meta.url), "utf8")));
  check("the files are served unchanged", same.every(Boolean) && (await get("/_maratus/none.css")).status === 404, names.filter((_, at) => !same[at]).join());
}

// Messages that aren't sent by any browser

for (const [name, code, ...frames] of [
  ["a frame without a mask", 1002, ["more?", { isMasked: false }]],
  ["a message that isn't UTF-8", 1007, [Buffer.from([0x61, 0x3f, 0xff, 0xfe])]],
  ["an event with a wrong escape", 1003, ["more?by=%zz"]],
  ["one with escaped bytes that aren't valid UTF-8", 1003, ["more?by=%ff"]],
  ["one without the fields", 1003, ["more"]],
  ["JSON", 1003, ['{"more":1}']],
]) {
  const one = await open("/");
  for (const given of frames) one.send(...given);
  const got = await ended(one);
  check(name, got === code, `close ${got}`);
}
{
  const one = await open("/");
  one.socket.write(Buffer.from([0x81, 0xff, 0, 0, 0, 0, 0x7f, 0xff, 0xff, 0xff, 1, 2, 3, 4]));
  const code = await ended(one);
  check("a frame with a very large length", code === 1009, `close ${code}`);
}
{
  const one = await open("/");
  one.send("rename?name=E", { isLast: false });
  one.send("p", { op: 9 });
  one.send("ve", { op: 0 });
  const pong = await one.next(), { answer } = await heard(one);
  check("a message in parts, with a ping between", pong.op === 10 && pong.text === "p" && after(one.page.page, answer).shown === "Eve");
  one.send("", { op: 8 });
  check("the response to a close frame is a close frame", (await ended(one)) === 1000);
}
{
  const one = await open("/");
  for (let i = 0; i < 450; i++) one.send("nothing?");
  const code = await ended(one);
  check("too many events", code === 1008, `close ${code}`);
}
for (const [name, fields, code] of [["900 fields", 900, null], ["1,100 fields", 1100, 1008], ["50,000 fields", 50_000, 1008]]) {
  const one = await open("/"), from = Date.now();
  one.send(`nothing?${repeat(fields, () => "a=1").join("&")}`);
  const said = await heard(one);
  check(`an event with ${name}`, code ? one.code === code : said.answer, `${code ? `close ${one.code}` : "answered"} after ${Date.now() - from} ms`);
  one.socket.destroy();
}
{
  const one = await open("/");
  await post("/add-many?count=1001");
  const code = await ended(one), again = await open("/");
  check("a page with too many queued messages is disconnected, and can connect again", code === 1001 && again.page, `close ${code}`);
  again.socket.destroy();
}
{
  const one = await open("/"), first = Buffer.from([0x01, 0x81, 0, 0, 0, 0, 0x61]), more = Buffer.from([0x00, 0x81, 0, 0, 0, 0, 0x62]), from = Date.now();
  one.socket.write(Buffer.concat([first, ...repeat(100_000, () => more)]));
  const code = await ended(one), took = Date.now() - from;
  check("a message in 100,000 frames", code === 1009 && took < 500, `close ${code} after ${took} ms`);
}

// Requests that aren't sent by any browser

check("not HTTP", (await raw("hello\r\n\r\n")).includes("400"));
check("a path with the character U+0000", (await raw("GET /a%00b HTTP/1.1\r\nHost: x\r\n\r\n")).includes("400"));
check("headers too long", /4(13|31|00)/.test(await raw(`GET / HTTP/1.1\r\nHost: x\r\nA: ${"b".repeat(40_000)}\r\n\r\n`)));
check("body too long", (await raw("POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 999999999\r\n\r\n")).includes("413"));
for (const [name, body, kind, passes] of [
  ["1,000 fields", `${"a=1&".repeat(999)}a=1`, "application/x-www-form-urlencoded", true],
  ["one more", `${"a=1&".repeat(1000)}a=1`, "Application/X-WWW-Form-URLencoded; charset=utf-8", false],
  ["2 million", "&".repeat(2e6), "application/x-www-form-urlencoded", false],
  ["1 MB", `a=${"b".repeat(2 ** 20 - 2)}`, "application/x-www-form-urlencoded", true],
  ["a byte more", `a=${"b".repeat(2 ** 20 - 1)}`, "application/x-www-form-urlencoded", false],
  ["another kind", "&".repeat(5000), "text/plain", true],
]) {
  const from = Date.now(), { status } = await post("/both", { headers: { "content-type": kind }, body }).catch(() => ({ status: "reset" }));
  check(`a form with ${name}`, passes ? status === 303 : status === 413 || status === "reset", `${status} after ${Date.now() - from} ms`);
}
check("two lengths", (await raw("POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\nContent-Length: 6\r\n\r\nhello")).includes("400"));
check("length and chunks", (await raw("POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n")).includes("400"));
check("the connection is closed after a second request before the first response", await new Promise((done) => {
  const socket = net.connect(port, "127.0.0.1");
  let got = "";
  socket.on("data", (data) => (got += data));
  socket.on("close", () => done(got.split("HTTP/1.1 404").length === 2 && /connection: close/i.test(got)));
  socket.write("GET /a HTTP/1.1\r\nHost: x\r\n\r\nGET /b HTTP/1.1\r\nHost: x\r\n\r\n");
}));
check("a body in chunks", (await raw("POST /both HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n1\r\na\r\n")).includes("411"));

check("a body of 900 kB that takes 17 seconds arrives", (await steady).includes("303"), await steady);
{
  const all = await stopped;
  check("incomplete bodies and messages are cancelled after 15", all.every((one) => one > 14 && one < 18), `${all.map((one) => one.toFixed(1))} s`);
  const { texts, took, more } = await patient;
  check("a page can be updated every few seconds", JSON.stringify(texts) === '[[[3,1,"1"]],[[3,1,"2"]]]' && took < 7000 && more === 0, `${took} ms, ${more} more, ${JSON.stringify(texts)}`);
}
check("still serving", (await get("/")).status === 200);
{
  const lines = new Set(logged.split("\n").filter((line) => line && !/^\(\d+ more like this\)$/.test(line)));
  const expected = [
    "the database isn't available: a test",
    "a test of an error",
    "The response to /said isn't sent, because there is a line break in X-Said",
    "A page is disconnected, because of an event with more than 1000 fields",
  ];
  check("the log contains all errors, and nothing else", [...lines].sort().join("\n") === expected.sort().join("\n"), [...lines].join("; "));
}
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
