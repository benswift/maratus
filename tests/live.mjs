// Runs tests/programs/counter.cinch, and talks to it without a browser: the size of patches,
// then clients that misbehave.
//
//     node tests/live.mjs PROGRAM
import net from "node:net";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import "./tools/stopped.mjs";

const server = spawn(process.argv[2], ["0"], { stdio: ["ignore", "pipe", "inherit"] });
process.on("exit", () => server.kill());
const port = Number((await new Promise((ready) => server.stdout.once("data", (d) => ready(String(d))))).trim().split(":").pop());
const origin = `http://127.0.0.1:${port}`;
const page = async (path = "/") => (await (await fetch(origin + path)).text()).match(/data-phx-session="([^"]+)"/)[1];
const connect = (headers = { Origin: origin }, path = "/_cinchweb/live") => new Promise((done) => {
  const s = net.connect(port, "127.0.0.1"); let held = Buffer.alloc(0), open = false; const frames = []; const waits = []; let status = null, code = null;
  const wake = () => { while (waits.length && (frames.length || s.closedByPeer)) waits.shift()(frames.shift() ?? null); };
  s.on("error", () => {}); s.on("close", () => { s.closedByPeer = true; wake(); if (!open) done({ status, closed: true }); });
  s.on("data", (d) => { held = Buffer.concat([held, d]);
    if (!open) { const i = held.indexOf("\r\n\r\n"); if (i < 0) return; status = Number(held.subarray(9, 12)); if (status !== 101) { s.destroy(); return done({ status }); }
      open = true; held = held.subarray(i + 4); done({ status, send, raw: (b) => s.write(b), next: () => new Promise((r) => { waits.push(r); wake(); }), /** What has come and wasn't read. */ take: () => frames.splice(0), end: () => s.destroy(), code: () => code, socket: s }); }
    for (;;) { if (held.length < 2) return; let n = held[1] & 127, o = 2; if (n === 126) { n = held.readUInt16BE(2); o = 4; } else if (n === 127) { n = Number(held.readBigUInt64BE(2)); o = 10; }
      if (held.length < o + n) return; const op = held[0] & 15, body = held.subarray(o, o + n); held = held.subarray(o + n); if (op === 8) code = body.readUInt16BE(0); frames.push({ op, text: body.toString(), size: o + n }); wake(); } });
  const send = (text, { op = 1, fin = true, mask = true } = {}) => { const b = Buffer.from(text), m = crypto.randomBytes(4); let h = b.length < 126 ? Buffer.from([0, b.length]) : b.length < 65536 ? Buffer.from([0, 126, b.length >> 8, b.length & 255]) : (() => { const x = Buffer.alloc(10); x[1] = 127; x.writeBigUInt64BE(BigInt(b.length), 2); return x; })();
    h[0] = (fin ? 128 : 0) | op; if (mask) { h[1] |= 128; s.write(Buffer.concat([h, m, Buffer.from(b.map((c, i) => c ^ m[i & 3]))])); } else s.write(Buffer.concat([h, b])); };
  s.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: keep-alive, Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${crypto.randomBytes(16).toString("base64")}\r\n${Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join("")}\r\n`);
});
const join = async (c, session) => { c.send(JSON.stringify(["1", "1", "lv:live", "phx_join", { url: origin, session, params: {} }])); return c.next(); };
const event = (ref, name, value = {}) => JSON.stringify(["1", String(ref), "lv:live", "event", { type: "click", event: name, value }]);
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const add = (count) => fetch(`${origin}/add-many?count=${count}`, { method: "POST", redirect: "manual" });
/** Reads changes until the page has heard this many messages, or nothing comes for a second. */
const count = async (c, wanted) => { let now = 0; while (now < wanted) { const f = await Promise.race([c.next(), pause(1000)]); if (!f) break; now = Number(/"1":"(\d+)"/.exec(f.text)?.[1] ?? now); } return now; };
const raw = (text) => new Promise((done) => { const s = net.connect(port, "127.0.0.1"); let got = ""; s.on("data", (d) => (got += d)); s.on("close", () => done(got.split("\r\n")[0])); s.on("error", () => done("reset")); s.write(text); setTimeout(() => s.destroy(), 1500); });
let failed = 0; const check = (name, ok, more = "") => { if (!ok) failed++; console.log(ok ? "ok  " : "FAIL", name, more); };

// Two that send slowly, while everything else goes on
const slow = Promise.all([
  new Promise((done) => { const s = net.connect(port, "127.0.0.1"); let got = "", sent = 0; s.on("error", () => {}); s.on("data", (d) => (got += d)); s.on("close", () => done(got.split("\r\n")[0] || "nothing"));
    s.write("POST /both HTTP/1.1\r\nHost: x\r\nConnection: close\r\nContent-Length: 918000\r\n\r\n"); const each = setInterval(() => { s.write(Buffer.alloc(5400, "a")); if (++sent === 170) clearInterval(each); }, 100); }),
  ...[[1000, 2], [5_000_000, 4_000_000]].map(([whole, part]) => new Promise((done) => { const s = net.connect(port, "127.0.0.1"), t = Date.now(); s.on("error", () => {}); s.on("close", () => done((Date.now() - t) / 1000)); s.resume(); s.write(`POST /both HTTP/1.1\r\nHost: x\r\nContent-Length: ${whole}\r\n\r\n`); s.write(Buffer.alloc(part, "a")); })),
  // A message that stops halfway, with pings after it
  (async () => { const c = await connect(), t = Date.now(); c.send("[1,", { fin: false }); const ping = setInterval(() => c.send("", { op: 9 }), 1000); while (!c.socket.closedByPeer && Date.now() - t < 25_000) await pause(50); clearInterval(ping); c.end(); return (Date.now() - t) / 1000; })(),
]).then(([steady, ...stopped]) => ({ steady, stopped }));

// A page that's called again every few seconds, until it doesn't want to be
const patient = (async () => { const c = await connect(), note = await page("/patient"); c.send(JSON.stringify(["1", "1", "lv:live", "phx_join", { url: origin + "/patient", session: note, params: {} }])); await c.next();
  const from = Date.now(), one = await c.next(), two = await c.next(), took = Date.now() - from; await pause(4000); const more = c.take().length; c.end(); return { texts: [one.text, two.text], took, more }; })();

const note = await page(), a = await connect();
const joined = await join(a, note); check("join", joined.text.includes('"rendered"'), `${joined.size} bytes`);
a.send(event(2, "more")); const more = await a.next(), news = await a.next();
check("one click", more.text.includes('"diff"'), `${more.size} bytes: ${more.text}`); check("the news of it", news.text.includes('"diff"'), `${news.size} bytes: ${news.text}`);
a.send(event(3, "rename", { name: "x".repeat(10) })); const named = await a.next(); check("one field", true, `${named.size} bytes: ${named.text}`);
a.send(event(4, "nothing")); const none = await a.next(); check("no change", true, `${none.size} bytes: ${none.text}`);
a.send(event(5, "entitle", { name: "Ada", tags: ["a", "b"], _target: ["tags[]"] })); const entitled = await a.next();
check("the title at first", (await (await fetch(origin + "/")).text()).includes("<title>Counter</title>") && joined.text.includes('"title":"Counter"'));
check("a new title, with all the fields", entitled.text.includes('"diff":{"title":"name=Ada tags[]=a tags[]=b _target=tags[]"}'), entitled.text);
check("no title if it's the same", ![more, news, named, none].some((one) => one.text.includes('"title"')));
{ const same = (a, b) => ["content-type", "cache-control", "content-security-policy"].every((name) => a.headers.get(name) === b.headers.get(name));
  const [got, head, none] = await Promise.all([fetch(origin + "/"), fetch(origin + "/", { method: "HEAD" }), fetch(origin + "/none", { method: "HEAD" })]);
  check("HEAD gives what GET does, without the body", head.status === 200 && same(got, head) && Number(head.headers.get("content-length")) > 100 && await head.text() === "" && none.status === 404, `${head.status} ${head.headers.get("content-length")} ${none.status}`); }
{ const calls = async () => Number(await (await fetch(origin + "/calls")).text()), first = await calls(), t = Date.now();
  const abort = new AbortController(), r = await fetch(origin + "/news", { signal: abort.signal }); let got = "";
  setTimeout(() => a.send(event(9, "more")), 250); setTimeout(() => fetch(origin + "/both", { method: "POST", redirect: "manual" }), 350);
  try { for await (const d of r.body) { got += Buffer.from(d); if (got.split("event: counter\n").length > 2 && got.split("event: calls").length > 6) break; } } catch {}
  abort.abort(); const passed = Date.now() - t, more = await calls() - first;
  check("a stream of events", r.headers.get("content-type") === "text/event-stream" && /event: calls\ndata: "\d+"\n\n/.test(got) && /event: counter\ndata: null\n\n/.test(got));
  check("the hook keeps its pace and its state", more >= 5 && more <= passed / 100 + 2, `${more} calls in ${passed} ms`); await a.next(); await a.next();
  const heard = await a.next(); a.send(event(10, "nothing")); const after = await a.next();
  check("a message on two topics comes once", heard.text.includes('"diff"') && after.text.includes("phx_reply"), after.text); }
{ const post = (headers, path = "/add") => raw(`POST ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nContent-Length: 0\r\nConnection: close\r\n${headers.map((h) => h + "\r\n").join("")}\r\n`);
  check("news from a request", (await post([])).includes("303") && (await a.next()).text.includes('"diff"'));
  // The page shows how many messages it heard, and how often it was told some.
  { const b = await connect(); await join(b, note); await add(900); const many = await b.next(); await a.next();
    check("900 messages at once reach a page in one call", many.text.includes('"1":"900","4":"1"'), many.text); b.end(); }
  for (const [name, leave] of [["says goodbye", (c) => c.send("", { op: 8 })], ["hangs up", (c) => c.socket.end()]]) {
    const b = await connect(), c = await connect(); await join(b, note); await join(c, note);
    for (let i = 2; i < 7; i++) c.send(event(i, "more")); leave(c); const heard = await count(b, 5);
    check(`what somebody sent before their browser ${name} is still done`, heard === 5, heard); b.end(); await pause(50); a.take(); }
  const passes = async (name, headers) => { const said = await post(headers); check("a change " + name, said.includes("303") && (await a.next()).text.includes('"diff"'), said); };
  const fails = async (name, headers) => { const said = await post(headers); check("no change " + name, said.includes("403"), said); };
  await passes("from our own page", ["Sec-Fetch-Site: same-origin", `Origin: ${origin}`]); await passes("from a bookmark", ["Sec-Fetch-Site: none"]); await passes("from our page in an old browser", [`Origin: ${origin}`]);
  await fails("from another site", ["Sec-Fetch-Site: cross-site", "Origin: http://evil.example"]); await fails("from another host of the same site", ["Sec-Fetch-Site: same-site", "Origin: http://other.example"]); await fails("from another site without an Origin", ["Sec-Fetch-Site: cross-site"]);
  await fails("from another site in an old browser", ["Origin: http://evil.example"]); await fails("from Origin: null in an old browser", ["Origin: null"]); await fails("from an origin that only starts like ours", [`Origin: ${origin}.evil.example`]);
  const seen = await fetch(origin + "/", { headers: { "Sec-Fetch-Site": "cross-site" } }); check("another site can link to us", seen.status === 200 && seen.headers.get("content-security-policy") === "frame-ancestors 'self'"); }
check("another site's page", (await connect({ Origin: "http://evil.example" })).status === 403);
check("no origin", (await connect({})).status === 403);
check("origin that only starts like ours", (await connect({ Origin: origin + ".evil.example" })).status === 403);
{ const c = await connect(), dot = note.indexOf("."), signature = Buffer.from(note.slice(dot + 1), "base64url"); let kept = 0;
  for (let bit = 0; bit < 256; bit++) { const other = Buffer.from(signature); other[bit >> 3] ^= 1 << (bit & 7); kept += (await join(c, note.slice(0, dot + 1) + other.toString("base64url") + "=")).text.includes("reload"); }
  check("a note with any bit of its signature changed", signature.length === 32 && kept === 256, `${kept} of 256`); const again = await join(c, note); check("a good note after a bad one", again.text.includes("rendered")); c.end(); }
{ const c = await connect({ Origin: origin, Cookie: "session=somebody-else" }); check("another reader's note", (await join(c, note)).text.includes("reload")); c.end(); }
{ const seen = new Set(); let mine, away;
  for (let i = 0; i < 40 && !(mine && away); i++, await pause(50)) { const r = await fetch(origin + "/flicker"); if (r.status === 200) mine = (await r.text()).match(/data-phx-session="([^"]+)"/)[1]; else away = r; }
  const words = await away?.text(); check("a page that can't be shown now", away?.status === 503 && away.headers.get("retry-after") === "5" && words.includes("<title>Not available</title>") && words.includes("live.js"), words);
  const none = await fetch(origin + "/none"), text = await none.text(); check("a page that isn't there has the layout of the others", none.status === 404 && text.includes("<title>Not found</title>") && text.includes("live.js"), text);
  const c = await connect(); for (let i = 0; i < 40; i++, await pause(30)) { const said = (await join(c, mine)).text; seen.add(said.includes('"later"') ? "later" : said.includes('"rendered"') ? "rendered" : said); }
  check("an open page is asked to wait, and gets in later", seen.size === 2 && seen.has("later") && seen.has("rendered"), [...seen].join(" ")); c.end(); }
{ const get = (path) => fetch(origin + path, { redirect: "manual" }), broken = await get("/said?it=a%0d%0aX-Other:%20b"), alone = await get("/said?it=a%0ab"), whole = await get("/said?it=a%09b");
  check("a line break can't add a header", broken.status === 500 && !broken.headers.has("x-other") && !broken.headers.has("x-said") && alone.status === 500 && whole.status === 200 && whole.headers.get("x-said") === "a\tb", `${broken.status} ${[...broken.headers.keys()]}`);
  const sent = await get("/to?it=/%09/evil.example"), split = await get("/to?it=/a%0d%0aX-Other:%20b"); check("a redirect escapes its address", sent.status === 303 && sent.headers.get("location") === "/%09/evil.example" && split.status === 303 && !split.headers.has("x-other") && split.headers.get("location").startsWith("/a%0D%0AX-Other:"), sent.headers.get("location") + " " + split.headers.get("location")); }
{ const get = (headers) => fetch(origin + "/_cinchweb/live.js", { headers }), first = await get({}), tag = first.headers.get("etag"), text = await first.text();
  const again = await get({ "If-None-Match": tag }), other = await get({ "If-None-Match": '"1"' });
  check("a script that hasn't changed isn't sent again", first.status === 200 && text.length > 50000 && again.status === 304 && (await again.text()) === "" && other.status === 200, `${text.length} bytes`);
  const file = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8"), wanted = { "live.js": file("../upstream/cinch-web/client/cinch-live.js") + "\n" + file("client/live.js") };
  for (const name of ["resources.js", "resources.css", "theme.css"]) wanted[name] = file(`client/${name}`);
  const given = await Promise.all(Object.entries(wanted).map(async ([name, text]) => [name, (await (await fetch(`${origin}/_cinchweb/${name}`)).text()) === text]));
  check("the server has its files as they are", given.every(([, same]) => same) && (await fetch(origin + "/_cinchweb/none.css")).status === 404, given.filter(([, same]) => !same).join()); }
{ const c = await connect(); c.send(event(1, "more")); check("event before joining", (await c.next()).text.includes("not_joined")); c.end(); }
{ const c = await connect(); c.send("hello", { mask: false }); const f = await c.next(); check("unmasked frame", f?.op === 8, `close ${c.code()}`); }
{ const c = await connect(); c.send("not json"); const f = await c.next(); check("not JSON", f?.op === 8, `close ${c.code()}`); }
{ const c = await connect(); c.send(Buffer.from([0xff, 0xfe])); const f = await c.next(); check("not UTF-8", f?.op === 8, `close ${c.code()}`); }
{ const c = await connect(); c.send("[".repeat(100000)); const f = await c.next(); check("deeply nested JSON", f?.op === 8, `close ${c.code()}`); }
{ const c = await connect(); c.raw(Buffer.from([0x81, 0xff, 0, 0, 0, 0, 0x7f, 0xff, 0xff, 0xff, 1, 2, 3, 4])); const f = await c.next(); check("huge frame announced", f?.op === 8, `close ${c.code()}`); }
{ const c = await connect(); const text = JSON.stringify(["1", "1", "lv:live", "phx_join", { session: note }]); c.send(text.slice(0, 20), { fin: false }); c.send("p", { op: 9 }); c.send(text.slice(20), { op: 0 }); const pong = await c.next(), r = await c.next(); check("fragments with a ping between", pong.op === 10 && pong.text === "p" && r.text.includes("rendered")); c.end(); }
{ const c = await connect(); await join(c, note); for (let i = 0; i < 450; i++) c.send(event(i + 5, "nothing")); let f; do f = await c.next(); while (f && f.op !== 8); check("too many events", f?.op === 8, `close ${c.code()}`); }
for (const [name, value, passes] of [["900 fields", Object.fromEntries(Array.from({ length: 900 }, (_, i) => ["x" + i, "1"])), true], ["1,100 fields", Object.fromEntries(Array.from({ length: 1100 }, (_, i) => ["x" + i, "1"])), false], ["a list of 50,000", { a: Array(50000).fill("1") }, false]]) {
  const c = await connect(), t = Date.now(); await join(c, note); c.send(event(2, "nothing", value)); const f = await c.next(); check("an event with " + name, passes ? f?.text.includes('"ok"') : f?.op === 8 && c.code() === 1008, `${passes ? "answered" : "close " + c.code()} after ${Date.now() - t} ms`); c.end(); }
{ const c = await connect(); await join(c, note); c.send("", { op: 8 }); const f = await c.next(); check("close is answered", f?.op === 8, `close ${c.code()}`); }
check("not HTTP", (await raw("hello\r\n\r\n")).includes("400")); check("headers too long", /4(13|31|00)/.test(await raw("GET / HTTP/1.1\r\nHost: x\r\nA: " + "b".repeat(40000) + "\r\n\r\n")));
check("body too long", (await raw("POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 999999999\r\n\r\n")).includes("413"));
for (const [name, body, kind, passes] of [["1,000 fields", "a=1&".repeat(999) + "a=1", "application/x-www-form-urlencoded", true], ["one more", "a=1&".repeat(1000) + "a=1", "Application/X-WWW-Form-URLencoded; charset=utf-8", false], ["2 million", "&".repeat(2e6), "application/x-www-form-urlencoded", false], ["another kind", "&".repeat(5000), "text/plain", true]]) {
  const t = Date.now(), { status } = await fetch(origin + "/both", { method: "POST", redirect: "manual", headers: { "content-type": kind }, body }).catch(() => ({ status: "reset" })); check("a form with " + name, passes ? status === 303 : status === 413 || status === "reset", `${status} after ${Date.now() - t} ms`); }
check("two lengths", (await raw("POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\nContent-Length: 6\r\n\r\nhello")).includes("400"));
check("length and chunks", (await raw("POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n")).includes("400"));
check("a second request before the first is answered ends the connection", await new Promise((done) => { const s = net.connect(port, "127.0.0.1"); let got = ""; s.on("data", (d) => (got += d)); s.on("close", () => done(got.split("HTTP/1.1 404").length === 2 && /connection: close/i.test(got))); s.write("GET /a HTTP/1.1\r\nHost: x\r\n\r\nGET /b HTTP/1.1\r\nHost: x\r\n\r\n"); }));
check("a body in chunks", (await raw("POST /both HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n1\r\na\r\n")).includes("411"));
{ const c = await connect(); await join(c, note); await add(1001); const f = await c.next(); check("a page that's too far behind has to connect again", f?.op === 8 && c.code() === 1001, `close ${c.code()}`);
  const d = await connect(); check("and can", (await join(d, note)).text.includes('"rendered"')); d.end(); }
{ const c = await connect(); await join(c, note); const first = Buffer.from([0x01, 0x81, 0, 0, 0, 0, 0x5b]), more = Buffer.from([0x00, 0x81, 0, 0, 0, 0, 0x31]), t = Date.now();
  c.raw(Buffer.concat([first, ...Array(100_000).fill(more)])); const f = await c.next(), took = Date.now() - t; check("a message in 100,000 frames", f?.op === 8 && took < 500, `close ${c.code()} after ${took} ms`); }
{ const got = await slow; check("a body of 900 kB that takes 17 seconds arrives", got.steady.includes("303"), got.steady); check("bodies and a message that stop are given up after 15", got.stopped.every((one) => one > 14 && one < 18), `${got.stopped.map((one) => one.toFixed(1))} s`); }
{ const got = await patient; check("a page can be called again every few seconds", got.texts[0].includes('"0":"1"') && got.texts[1].includes('"0":"2"') && got.took < 7000 && got.more === 0, `${got.took} ms, ${got.more} more, ${got.texts}`); }
check("still serving", (await fetch(origin + "/")).status === 200); a.end(); console.log(failed ? `${failed} FAILED` : "all passed"); process.exit(failed ? 1 : 0);
