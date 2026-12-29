// Starts the built admin for a test, on a database with the invented people.
import { execFileSync, spawn } from "node:child_process";
import { resolve } from "node:path";

/** The one for tests. Set ADMIN to try another, such as build/release/admin. */
const program = resolve(process.env.ADMIN ?? "build/dev/admin");
export const pause = (time) => new Promise((done) => setTimeout(done, time));

/** Waits until something is so, for up to 10 seconds. */
export async function until(isSo) {
  const end = Date.now() + 10_000;
  while (!isSo() && Date.now() < end) await pause(5);
}

const ended = (child) => new Promise((done) => child.once("exit", done));

/** Runs the program once, and returns its exit status. */
export const once = (...words) => ended(spawn(program, words, { stdio: "inherit" }));

/** Starts a server that the test can stop, and start again on the same port. */
export async function admin(database, folder, { seeded = true, uploads = `${folder}/uploads` } = {}) {
  if (seeded && await once("seed", "--database", database)) throw new Error("the invented people can't be added");
  let child, said = "", port = "0", address;
  const start = async () => {
    child = spawn(program, ["serve", "--database", database, "--port", port, "--secret", `${folder}/secret`, "--uploads", uploads], { stdio: ["ignore", "pipe", "pipe"] });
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
    /** How much it holds, in megabytes. */
    memory: () => Number(execFileSync("ps", ["-o", "rss=", "-p", child.pid])) / 1024,
    said: () => said,
    start,
    stop,
    /** Stops the server, calls `between`, starts it again, and calls `after`. Returns ms. */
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
