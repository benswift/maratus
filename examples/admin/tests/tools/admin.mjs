// Start the compiled admin for a test, with a database that contains the example data.
import { execFileSync, spawn } from "node:child_process";
import { resolve } from "node:path";

/** The program for the tests. Set ADMIN to test another one, such as build/release/admin. */
const program = resolve(process.env.ADMIN ?? "build/dev/admin");
export const pause = (time) => new Promise((done) => setTimeout(done, time));

/** Wait until a condition is true, for up to 10 seconds. */
export async function until(isSo) {
  const end = Date.now() + 10_000;
  while (!isSo() && Date.now() < end) await pause(5);
}

const ended = (child) => new Promise((done) => child.once("exit", done));

/** Run the program once, and return its exit status. */
export const once = (...words) => ended(spawn(program, words, { stdio: "inherit" }));

/** Start a server that can be stopped in the test, and started again on the same port. */
export async function admin(database, folder, { seeded = true, uploads = `${folder}/uploads` } = {}) {
  if (seeded && await once("seed", "--database", database)) throw new Error("the example data can't be added");
  let child, said = "", port = "0", address;
  const start = async () => {
    child = spawn(program, ["serve", "--database", database, "--port", port, "--uploads", uploads], { stdio: ["ignore", "pipe", "pipe"] });
    const mine = child;
    process.once("exit", () => mine.kill());
    address = await new Promise((done, failed) => {
      const hear = (data) => {
        said += data;
        const found = /http:\/\/[\w.]+:(\d+)/.exec(String(data));
        if (found) { port = found[1]; done(found[0]); }
      };
      child.stdout.on("data", hear);
      child.stderr.on("data", hear);
      child.once("exit", (code) => failed(new Error(`the server ended with ${code}: ${said}`)));
    });
  };
  const stop = async (signal = "SIGTERM") => {
    if (child.exitCode !== null || child.signalCode) return;
    const gone = ended(child);
    child.kill(signal);
    await gone;
  };
  await start();
  return {
    get address() { return address; },
    get pid() { return child.pid; },
    /** The resident memory of the server in megabytes. */
    memory: () => Number(execFileSync("ps", ["-o", "rss=", "-p", child.pid])) / 1024,
    said: () => said,
    start,
    stop,
    /**
     * Stop the server, call `between`, start it again, and call `after`. The result is the time in
     * ms.
     */
    async again(between = async () => {}, after = async () => {}) {
      await stop();
      await between();
      const begun = performance.now();
      await start();
      await after();
      return Math.round(performance.now() - begun);
    },
  };
}
