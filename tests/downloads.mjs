// Downloads files that are bigger than what a server keeps for one browser, quickly, slowly and
// halfway: node downloads.mjs PROGRAM
//
// PROGRAM is tests/programs/downloads.cinch. It drops whoever takes nothing for two seconds, unless
// it's told to be patient.
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import "./tools/stopped.mjs";

const pause = (time) => new Promise((done) => setTimeout(done, time));
const repeat = (count, make) => Array.from({ length: count }, (_, i) => make(i));
const digest = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "maratus-downloads-"));
const big = crypto.randomBytes(30_000_000), small = crypto.randomBytes(100_000);
fs.writeFileSync(path.join(folder, "big.bin"), big);
fs.writeFileSync(path.join(folder, "small.bin"), small);
fs.writeFileSync(path.join(folder, "empty.txt"), "");
fs.writeFileSync(path.join(folder, "shorter.bin"), big);
// This takes no room on the disk.
fs.closeSync(fs.openSync(path.join(folder, "huge.bin"), "w"));
fs.truncateSync(path.join(folder, "huge.bin"), 2_000_000_000);

/** Starts the program, and says where it is. */
async function start(...options) {
  const server = spawn(process.argv[2], [folder, ...options], { stdio: ["ignore", "pipe", "inherit"] });
  process.once("exit", () => server.kill());
  return { server, address: String(await new Promise((done) => server.stdout.once("data", done))).trim() };
}
process.once("exit", () => fs.rmSync(folder, { recursive: true, force: true }));
const { server, address } = await start();
const port = Number(new URL(address).port);
const memory = (server) => Math.round(Number(execFileSync("ps", ["-o", "rss=", "-p", server.pid])) / 1024);
const open = () => (fs.existsSync("/proc/self/fd") ? fs.readdirSync(`/proc/${server.pid}/fd`).length : 0);

let failed = 0;
function check(name, fine, text = "") {
  if (!fine) failed++;
  console.log(fine ? "ok  " : "FAIL", name, text);
}

/** Asks over a connection of its own. `take` gets the socket, and decides when it reads. */
const ask = (name, take = (socket) => socket.resume(), head = "") => new Promise((done) => {
  const parts = [], socket = net.connect(port, "127.0.0.1");
  socket.pause();
  socket.on("data", (part) => parts.push(part));
  socket.on("error", () => {});
  socket.on("close", () => {
    const all = Buffer.concat(parts), end = all.indexOf("\r\n\r\n");
    done({ head: String(all.subarray(0, end)), body: all.subarray(end + 4) });
  });
  socket.write(`GET ${name} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n${head}\r\n`);
  take(socket);
});
/** Reads for a moment, and then waits for a moment. */
const inSteps = (time) => async (socket) => {
  while (!socket.destroyed) {
    socket.resume();
    await pause(5);
    socket.pause();
    await pause(time);
  }
};

const before = open();

for (const [name, content] of [["big", big], ["small", small]]) {
  const answer = await fetch(`${address}/${name}.bin`), body = Buffer.from(await answer.arrayBuffer());
  check(`a ${name} file`, digest(body) === digest(content), `${body.length} bytes, ${answer.headers.get("content-type")}`);
  const head = await fetch(`${address}/${name}.bin`, { method: "HEAD" });
  check(`  its size alone`, Number(head.headers.get("content-length")) === content.length && !(await head.text()));
  const again = await fetch(`${address}/${name}.bin`, { headers: { "If-None-Match": answer.headers.get("etag") } });
  check(`  it isn't sent again`, again.status === 304);
}
for (const name of ["empty.txt", "nothing"]) {
  const answer = await fetch(`${address}/${name}`);
  check(`an empty file, /${name}`, answer.status === 200 && (await answer.text()) === "");
}
check("a file that's gone", (await fetch(`${address}/gone`)).status === 404);
check("a big answer that isn't a file", (await (await fetch(`${address}/made`)).arrayBuffer()).byteLength === 20_000_000);

for (const [range, from, to] of [["1000-1999", 1000, 2000], ["-5", 29_999_995, 30_000_000], ["29000000-", 29_000_000, 30_000_000], ["5000000-14999999", 5_000_000, 15_000_000], ["0-99999999", 0, 30_000_000]]) {
  const answer = await fetch(`${address}/big.bin`, { headers: { Range: `bytes=${range}` } });
  const body = Buffer.from(await answer.arrayBuffer());
  check(`bytes ${range}`, answer.status === 206 && body.equals(big.subarray(from, to)) && answer.headers.get("content-range") === `bytes ${from}-${to - 1}/30000000`, answer.headers.get("content-range"));
}
{
  const answer = await fetch(`${address}/big.bin`, { headers: { Range: "bytes=30000000-" } });
  check("bytes after the end", answer.status === 416 && answer.headers.get("content-range") === "bytes */30000000");
  const small = await fetch(`${address}/small.bin`, { headers: { Range: "bytes=10-19" } });
  check("bytes of a small file", small.status === 206 && (await small.arrayBuffer()).byteLength === 10);
}

{
  // On a busy computer, this program doesn't take something from each of them every two seconds.
  const patient = await start("patient"), whole = digest(big);
  const all = await Promise.all(repeat(50, async () => {
    const hash = crypto.createHash("sha256");
    for await (const part of (await fetch(`${patient.address}/big.bin`)).body) hash.update(part);
    return hash.digest("hex");
  }));
  check("50 at once", all.every((one) => one === whole), `${memory(patient.server)} MB in the server`);
  patient.server.kill();
}
{
  const slow = await ask("/big.bin", inSteps(100));
  check("somebody who reads slowly", digest(slow.body) === digest(big), `${slow.body.length} bytes`);
}
{
  const from = performance.now(), slow = await ask("/big.bin", inSteps(1000));
  check("somebody who pauses for a second again and again", digest(slow.body) === digest(big), `${Math.round((performance.now() - from) / 1000)} s`);
}
for (const name of ["/big.bin", "/made"]) {
  // Whoever takes nothing keeps neither memory nor a file open for long.
  const count = name === "/made" ? 3 : 200, from = performance.now();
  let most = 0;
  const stuck = [];
  repeat(count, () => ask(name, (socket) => stuck.push(socket)));
  const watch = setInterval(() => { most = Math.max(most, memory(server)); }, 50);
  await pause(1000);
  const meanwhile = open();
  await pause(4000);
  clearInterval(watch);
  check(`${count} who stop reading ${name}`, open() === before && most < (name === "/made" ? 120 : 60), `${most} MB and ${meanwhile} files meanwhile, ${open()} files after ${Math.round((performance.now() - from) / 1000)} s`);
  // What they haven't read is in the system's memory for the network, and macOS has little of it.
  for (const socket of stuck) socket.destroy();
}
{
  // Somebody who's fast doesn't delay the others.
  let on = true, longest = 0;
  const fast = repeat(4, () => fetch(`${address}/huge.bin`).then(async (answer) => { for await (const part of answer.body) if (!on) break; }));
  await pause(100);
  for (let i = 0; i < 50; i++) {
    const from = performance.now();
    await (await fetch(`${address}/empty.txt`)).text();
    longest = Math.max(longest, performance.now() - from);
    await pause(10);
  }
  on = false;
  await Promise.all(fast);
  check("four who read 2 GB don't delay others", longest < 200, `${Math.round(longest)} ms at most`);
}
{
  const cut = ask("/shorter.bin", async (socket) => { await pause(300); fs.truncateSync(path.join(folder, "shorter.bin"), 1_000_000); socket.resume(); });
  const { head, body } = await cut;
  check("a file that gets shorter ends the connection", /Content-Length: 30000000/i.test(head) && body.length < 30_000_000, `${body.length} bytes`);
}
// The connections of `fetch` stay open for a while.
for (let i = 0; i < 100 && open() !== before; i++) await pause(100);
check("no file stays open", open() === before, `${open()} and ${before}`);
check("still serving", (await fetch(`${address}/small.bin`)).status === 200, `${memory(server)} MB`);

console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
