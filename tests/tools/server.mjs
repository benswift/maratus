// Starts programs that serve pages. They end with the test at the latest.
import { spawn } from "node:child_process";

const running = new Set();
process.once("exit", () => running.forEach((one) => one.kill()));

/** Starts a server, and waits until it says where it is, on a line of its own. `said` is what it
 *  has said until then, and its log if `options` don't send that to another place. */
export async function start(program, words, options = {}) {
  const child = spawn(program, words, { stdio: ["ignore", "pipe", "pipe"], ...options });
  running.add(child);
  const gone = new Promise((done) => child.once("exit", () => (running.delete(child), done())));
  let said = "";
  const address = await new Promise((done, stop) => {
    const hear = (data) => {
      said += data;
      const found = /^(http:\/\/[\w.]+:\d+)\/?\n/m.exec(said);
      if (found) done(found[1]);
    };
    child.stdout.on("data", hear);
    child.stderr?.on("data", hear);
    child.once("exit", () => stop(new Error(`${program} ended: ${said}`)));
  });
  return { address, said, pid: child.pid, stop: () => (child.kill(), gone) };
}
