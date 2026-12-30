// Tests clean up in handlers for the `exit` event of the process, which aren't called in Node if
// the process is ended by a signal, for example after Ctrl-C or a time limit. With this module,
// they're also called in that case, so all servers, browsers and files of a stopped test are
// removed.
import { constants } from "node:os";

for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"]) {
  // `timeout` sends the signal twice. With `once`, the cleanup would be interrupted by the second
  // one.
  process.on(signal, () => process.exit(128 + constants.signals[signal]));
}
