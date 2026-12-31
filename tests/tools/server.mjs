// Start programs with a web server. They're stopped at the end of the test at the latest.
import { spawn } from "node:child_process";

const running = new Set();
process.once("exit", () => running.forEach((one) => one.kill()));

/**
 * Start a server, and wait until its address is printed on a separate line. `said` is the output up
 * to this point, including the log, unless that is written somewhere else because of `options`.
 * `output` returns everything until now.
 */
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
  return { address, said, output: () => said, pid: child.pid, stop: () => (child.kill(), gone) };
}
