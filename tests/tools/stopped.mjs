// A test clears up in handlers for the `exit` of its process, and Node skips those when a signal
// ends it, such as Ctrl-C or a time limit. With this it doesn't: a test that's stopped takes its
// servers, browsers and files with it.
import { constants } from "node:os";

for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"]) {
  // `timeout` sends its signal twice. With `once`, the second would end the clearing up.
  process.on(signal, () => process.exit(128 + constants.signals[signal]));
}
