// Floods a server with requests, messages and connections, while somebody else asks for a page
// every 10 ms: node floods.mjs PROGRAM [WORD]...
//
// PROGRAM is tests/programs/counter.cinch. Each attack gets a server of its own. It fails if the
// others wait for long, or if the server keeps much memory during an attack or after it.
import crypto from "node:crypto";
import net from "node:net";
import { execFile, execFileSync, spawn } from "node:child_process";
import "./tools/stopped.mjs";

const [program, ...words] = process.argv.slice(2);
const pause = (time) => new Promise((done) => setTimeout(done, time));
const repeat = (count, make) => Array.from({ length: count }, (_, i) => make(i));

/** The most megabytes that a server may still have after an attack. macOS counts what a program
 *  has given back until something else needs it. */
const mostAfter = process.platform === "darwin" ? 200 : 60;

const running = new Set();
process.once("exit", () => running.forEach((child) => child.kill()));

async function start() {
  const child = spawn(program, ["0"], { stdio: ["ignore", "pipe", "ignore"] });
  running.add(child);
  child.once("exit", () => running.delete(child));
  const said = String(await new Promise((done) => child.stdout.once("data", done)));
  return {
    address: said.trim(),
    port: Number(new URL(said).port),
    /** Megabytes. */
    memory: () => Math.round(Number(execFileSync("ps", ["-o", "rss=", "-p", child.pid])) / 1024),
    stop: () => child.kill(),
  };
}

/** A connection that this side writes to as it likes. */
const open = (server) =>
  new Promise((done, failed) => {
    const socket = net.connect(server.port, "127.0.0.1", () => done(socket));
    socket.setNoDelay(true);
    socket.on("error", () => {});
    socket.once("error", failed);
  });

/** A frame of a WebSocket, with a mask of zeros. */
function frame(text) {
  const body = Buffer.from(text), head = Buffer.alloc(14);
  head[0] = 0x81;
  head[1] = 0xff;
  head.writeBigUInt64BE(BigInt(body.length), 2);
  return Buffer.concat([head, body]);
}

/** A live page. */
async function live(server) {
  const html = await (await fetch(server.address)).text();
  const session = /data-phx-session="([^"]+)"/.exec(html)[1];
  const socket = await open(server);
  let wake = () => {};
  const page = { socket, bytes: 0, closed: false, next: () => new Promise((done) => { wake = done; }) };
  socket.on("data", (data) => { page.bytes += data.length; wake(); });
  socket.on("close", () => { page.closed = true; wake(); });
  const opened = page.next();
  socket.write(`GET /_maratus/live HTTP/1.1\r\nHost: 127.0.0.1:${server.port}\r\nOrigin: ${server.address}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${crypto.randomBytes(16).toString("base64")}\r\n\r\n`);
  await opened;
  page.join = async () => {
    const joined = page.next();
    socket.write(frame(JSON.stringify(["1", "1", "lv:live", "phx_join", { url: "/", session, params: {} }])));
    await joined;
  };
  await page.join();
  return page;
}

const event = (value) => JSON.stringify(["1", "2", "lv:live", "event", { type: "click", event: "nothing", value }]);
const until = async (done) => { while (!done()) await pause(2); };
/** Does something many times, 50 at once. */
const crowd = async (count, make) => {
  const all = [];
  while (all.length < count) all.push(...await Promise.all(repeat(50, make)));
  return all;
};

// Each says what happened, or throws. `most` is how many megabytes the server may have meanwhile.
const attacks = {
  async "a body in small pieces"(server) {
    const socket = await open(server), piece = Buffer.alloc(1000, "a"), from = performance.now();
    socket.write("POST /both HTTP/1.1\r\nHost: x\r\nContent-Length: 10000000\r\n\r\n");
    for (let sent = 0; sent < 4_000_000; await pause(1))
      for (const due = (performance.now() - from) * 1500; sent < due; sent += 1000) socket.write(piece);
    socket.destroy();
    return "4 MB, 1 kB at a time";
  },

  async "headers byte for byte"(server) {
    const sockets = await Promise.all(repeat(10, () => open(server)));
    for (const socket of sockets) socket.write("GET / HTTP/1.1\r\nHost: x\r\n");
    const line = `A: ${"b".repeat(60)}\r\n`;
    for (let i = 0; i < 15_000; i++) {
      for (const socket of sockets) socket.write(line[i % line.length]);
      if (i % 3 === 0) await new Promise(setImmediate);
    }
    for (const socket of sockets) socket.destroy();
    return "10 times 15,000 bytes";
  },

  async "long messages"(server) {
    const kinds = {
      text: event({ a: "b".repeat(250_000) }),
      escapes: event({ a: "\u0001".repeat(40_000) }),
      list: `[${"1,".repeat(125_000)}1]`,
      objects: `[${'{"a":1},'.repeat(27_500)}1]`,
      names: event(Object.fromEntries(repeat(20_000, (i) => [`n${i}`, "1"]))),
    };
    const times = [];
    for (const [name, text] of Object.entries(kinds)) {
      const page = await live(server), from = performance.now(), answer = page.next();
      page.socket.write(frame(text));
      await answer;
      times.push(`${name} ${Math.round(performance.now() - from)} ms`);
      page.socket.destroy();
    }
    return `250 kB each: ${times.join(", ")}`;
  },

  async "a message in many frames"(server) {
    const page = await live(server), closed = page.next();
    const first = Buffer.from([0x01, 0x81, 0, 0, 0, 0, 0x5b]), more = Buffer.from([0x00, 0x81, 0, 0, 0, 0, 0x31]);
    page.socket.write(Buffer.concat([first, ...repeat(100_000, () => more)]));
    await closed;
    await until(() => page.closed);
    return "100,000 frames";
  },

  async "a connection that joins again and again"(server) {
    const page = await live(server);
    for (let i = 0; i < 390; i++) await page.join();
    page.socket.destroy();
    return "391 times";
  },

  async "more events than one person sends"(server) {
    const page = await live(server);
    page.socket.write(Buffer.concat(repeat(1000, () => frame(event({})))));
    await until(() => page.closed);
    return "1,000 at once";
  },

  async "bodies that never end"(server) {
    const part = Buffer.alloc(9_000_000, "a"), sockets = await Promise.all(repeat(100, () => open(server)));
    let away = 0;
    await Promise.all(sockets.map((socket) => new Promise((done) => {
      socket.once("data", (data) => { if (String(data).startsWith("HTTP/1.1 503")) away++; });
      socket.on("close", done);
      socket.write("POST /both HTTP/1.1\r\nHost: x\r\nContent-Length: 10000000\r\n\r\n");
      socket.write(part, done);
    })));
    await pause(200);
    // A small request still gets through, also in two parts.
    const small = await open(server), answer = new Promise((done) => small.once("data", (data) => done(String(data).slice(0, 12))));
    small.write("GET /calls HTTP/1.1\r\nHo");
    await pause(50);
    small.write("st: x\r\nConnection: close\r\n\r\n");
    const said = await answer;
    for (const socket of sockets) socket.destroy();
    if (!away) throw new Error("the server takes all of them");
    if (said !== "HTTP/1.1 200") throw new Error(`a small request gets ${said}`);
    return `100 times 9 MB of 10, of which ${away} are turned away`;
  },

  async "browsers that don't read"(server) {
    const sockets = await Promise.all(repeat(100, () => open(server)));
    for (const socket of sockets) {
      socket.pause();
      socket.write("GET /_maratus/live.js HTTP/1.1\r\nHost: x\r\n\r\n".repeat(150));
    }
    await pause(1500);
    for (const socket of sockets) socket.destroy();
    return "100 times 150 requests for a script";
  },

  async "news for many pages"(server) {
    const pages = await crowd(1000, () => live(server)), before = pages.map((page) => page.bytes), from = performance.now();
    await fetch(`${server.address}/add`, { method: "POST", redirect: "manual" });
    await until(() => pages.every((page, i) => page.bytes > before[i]));
    const took = Math.round(performance.now() - from);
    for (const page of pages) page.socket.destroy();
    return `1,000 pages, and the last has it after ${took} ms`;
  },

  async "pages that nobody connects to"(server) {
    await crowd(5000, async () => (await fetch(server.address)).text());
    return "5,000";
  },

  async "browsers that leave at once"(server) {
    await crowd(3000, async () => (await live(server)).socket.destroy());
    return "3,000";
  },

  async "as many connections as possible"(server) {
    // This program measures how long others wait, so six others do it. With more at once, the
    // system drops some, and whoever is dropped only tries again after a second.
    const code = `const net = require("node:net"), until = Date.now() + 3000;
      let made = 0;
      const one = () => Date.now() < until && net.connect(${server.port}, "127.0.0.1").on("error", () => {})
        .on("connect", function () { made++; this.resetAndDestroy(); }).on("close", one);
      for (let i = 0; i < 60; i++) one();
      process.once("exit", () => console.log(made));`;
    const made = await Promise.all(repeat(6, () => new Promise((done) => { execFile(process.execPath, ["-e", code], (_, said) => done(Number(said))); })));
    return `${Math.round(made.reduce((a, b) => a + b) / 3000)},000 a second`;
  },
};

/** Does an attack while somebody else uses a server, and says how that went. */
async function attacked(attack) {
  const server = await start(), waits = [];
  let on = true, peak = 0, broken = false;
  const others = (async () => {
    while (on) {
      const from = performance.now();
      await fetch(`${server.address}/calls`).then((answer) => answer.text()).catch(() => { waits.push(Infinity); on = false; });
      waits.push(performance.now() - from);
      await pause(10);
    }
  })();
  const watch = setInterval(() => { peak = Math.max(peak, server.memory()); }, 100);
  const late = pause(30_000).then(() => { throw new Error("it takes more than half a minute"); });
  const said = await Promise.race([attack(server), late]).catch((error) => { broken = true; return `FAILED: ${error.message}`; });
  on = false;
  clearInterval(watch);
  peak = Math.max(peak, server.memory());
  await others;
  await pause(300);
  const longest = Math.round(Math.max(...waits)), after = server.memory();
  server.stop();
  return {
    fine: !broken && longest < 250 && peak < 200 && after < mostAfter,
    text: `(${said}): others wait ${longest} ms at most, ${peak} MB meanwhile, ${after} MB afterwards`,
  };
}

let failed = 0;
for (const [name, attack] of Object.entries(attacks)) {
  if (words.length && !words.some((word) => name.includes(word))) continue;
  // Other programs on this machine can make somebody wait as well, so it has three tries.
  let one = { fine: false };
  for (let tries = 0; tries < 3 && !one.fine; tries++) one = await attacked(attack);
  if (!one.fine) failed++;
  console.log(one.fine ? "ok  " : "FAIL", name, one.text);
}
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
