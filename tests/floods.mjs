// Send large numbers of requests, messages and connections to a server, while another client
// requests a page every 10 ms: node floods.mjs PROGRAM [WORD]...
//
// PROGRAM is the compiled tests/programs/counter.cinch. There's a separate server for each attack.
// The test fails if the response times for the other client are too long, or if the server uses too
// much memory during or after an attack.
import net from "node:net";
import { execFile, execFileSync, spawn } from "node:child_process";
import { Worker } from "node:worker_threads";
import { connect, frame } from "./tools/socket.mjs";
import "./tools/stopped.mjs";

const [program, ...words] = process.argv.slice(2);
const pause = (time) => new Promise((done) => setTimeout(done, time));
const repeat = (count, make) => Array.from({ length: count }, (_, i) => make(i));

/**
 * The maximum memory of a server after an attack, in megabytes. On macOS, memory that was released
 * by a program is still counted until it's needed elsewhere.
 */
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
    /** In megabytes. */
    memory: () => Math.round(Number(execFileSync("ps", ["-o", "rss=", "-p", child.pid])) / 1024),
    stop: () => child.kill(),
  };
}

/** A connection for requests, to which any data can be written. */
const open = (server) =>
  new Promise((done, failed) => {
    const socket = net.connect(server.port, "127.0.0.1", () => done(socket));
    socket.setNoDelay(true);
    socket.on("error", () => {});
    socket.once("error", failed);
  });

/** A live page that has arrived completely. */
async function live(server) {
  const page = await connect(server.address);
  await page.next();
  return page;
}

const until = async (done) => { while (!done()) await pause(2); };
/** Call a function many times, with 50 calls in parallel. */
const crowd = async (count, make) => {
  const all = [];
  while (all.length < count) all.push(...await Promise.all(repeat(50, make)));
  return all;
};

// Each of these returns a description of the result, or throws an error. `most` is the maximum
// memory of the server during the attack, in megabytes.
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
      "one text": `nothing?a=${"b".repeat(1_000_000)}`,
      escapes: `nothing?a=${"%26".repeat(330_000)}`,
      "1,000 fields": `nothing?${repeat(1000, (i) => `n${i}=${"b".repeat(990)}`).join("&")}`,
      "a long name": `${"b".repeat(1_000_000)}?`,
    };
    const times = [];
    for (const [name, text] of Object.entries(kinds)) {
      const page = await live(server), from = performance.now();
      page.send(text);
      if ((await page.next())?.text !== '{"answer":[]}') throw new Error(`there's no response for ${name}`);
      times.push(`${name} ${Math.round(performance.now() - from)} ms`);
      page.socket.destroy();
    }
    return `1 MB each: ${times.join(", ")}`;
  },

  async "a message in many frames"(server) {
    const page = await live(server), more = Buffer.from([0x00, 0x81, 0, 0, 0, 0, 0x62]);
    page.socket.write(Buffer.concat([frame("a", { isLast: false }), ...repeat(100_000, () => more)]));
    await until(() => page.isClosed);
    return "100,000 frames";
  },

  async "a browser that connects repeatedly"(server) {
    for (let i = 0; i < 2000; i++) (await live(server)).socket.destroy();
    return "2,000 times";
  },

  async "more events than one person sends"(server) {
    const page = await live(server);
    page.socket.write(Buffer.concat(repeat(1000, () => frame("nothing?"))));
    await until(() => page.isClosed);
    return "1,000 at once";
  },

  async "incomplete bodies"(server) {
    const part = Buffer.alloc(9_000_000, "a"), sockets = await Promise.all(repeat(100, () => open(server)));
    let away = 0;
    await Promise.all(sockets.map((socket) => new Promise((done) => {
      socket.once("data", (data) => { if (String(data).startsWith("HTTP/1.1 503")) away++; });
      socket.on("close", done);
      socket.write("POST /both HTTP/1.1\r\nHost: x\r\nContent-Length: 10000000\r\n\r\n");
      socket.write(part, done);
    })));
    await pause(200);
    // A small request still succeeds, also in two parts.
    const small = await open(server), answer = new Promise((done) => small.once("data", (data) => done(String(data).slice(0, 12))));
    small.write("GET /calls HTTP/1.1\r\nHo");
    await pause(50);
    small.write("st: x\r\nConnection: close\r\n\r\n");
    const said = await answer;
    for (const socket of sockets) socket.destroy();
    if (!away) throw new Error("none of them is rejected");
    if (said !== "HTTP/1.1 200") throw new Error(`the response to a small request is ${said}`);
    return `100 times 9 MB of 10, of which ${away} are rejected`;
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

  async "messages for many pages"(server) {
    const pages = await crowd(1000, () => live(server)), before = pages.map((page) => page.bytes), from = performance.now();
    await fetch(`${server.address}/add`, { method: "POST", redirect: "manual" });
    await until(() => pages.every((page, i) => page.bytes > before[i]));
    const took = Math.round(performance.now() - from);
    for (const page of pages) page.socket.destroy();
    return `1,000 pages, and the message arrives on the last one after ${took} ms`;
  },

  async "pages without a connection"(server) {
    await crowd(5000, async () => (await fetch(server.address)).text());
    return "5,000";
  },

  async "browsers that disconnect immediately"(server) {
    await crowd(3000, async () => (await live(server)).socket.destroy());
    return "3,000";
  },

  async "as many connections as possible"(server) {
    // Six programs, because the server isn't busy enough with only one. With more simultaneous
    // connections, some are dropped by the system, and the next attempt for those is only made
    // after a second.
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

/**
 * Another client that requests a page every 10 ms, in a separate thread, because this one is busy
 * with the attack. The returned function stops it, and returns the longest response time.
 */
function other(address) {
  const thread = new Worker(`const { parentPort, workerData } = require("node:worker_threads");
    let on = true, longest = 0;
    parentPort.once("message", () => { on = false; });
    (async () => {
      while (on) {
        const from = performance.now();
        await fetch(workerData).then((answer) => answer.text()).catch(() => { longest = Infinity; on = false; });
        longest = Math.max(longest, performance.now() - from);
        await new Promise((done) => setTimeout(done, 10));
      }
      parentPort.postMessage(longest);
      parentPort.close();
    })();`, { eval: true, workerData: `${address}/calls` });
  const longest = new Promise((done, failed) => thread.once("message", done).once("error", failed));
  return () => { thread.postMessage("enough"); return longest; };
}

/** Run an attack while another client uses the server, and return the result. */
async function attacked(attack) {
  const server = await start(), waited = other(server.address);
  let peak = 0, broken = false;
  const watch = setInterval(() => { peak = Math.max(peak, server.memory()); }, 100);
  const late = pause(30_000).then(() => { throw new Error("it takes more than half a minute"); });
  const said = await Promise.race([attack(server), late]).catch((error) => { broken = true; return `FAILED: ${error.message}`; });
  clearInterval(watch);
  peak = Math.max(peak, server.memory());
  const longest = Math.round(await waited());
  await pause(300);
  const after = server.memory();
  server.stop();
  return {
    fine: !broken && longest < 500 && peak < 200 && after < mostAfter,
    text: `(${said}): at most ${longest} ms for other requests, ${peak} MB during the attack, ${after} MB afterwards`,
  };
}

let failed = 0;
for (const [name, attack] of Object.entries(attacks)) {
  if (words.length && !words.some((word) => name.includes(word))) continue;
  // Response times can also be longer because of other programs on this computer, so there are
  // three attempts, with a pause in which those can finish.
  let one = { fine: false };
  for (let tries = 0; tries < 3 && !one.fine; tries++) {
    await pause(tries * 10_000);
    one = await attacked(attack);
  }
  if (!one.fine) failed++;
  console.log(one.fine ? "ok  " : "FAIL", name, one.text);
}
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
