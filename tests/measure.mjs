// Measure the performance of the framework: node measure.mjs COMMAND [PART]...
//
// COMMAND is bin/maratus. The parts are `site`, `server`, `compile` and `manual`, and all of them
// together take 12 minutes. Each line contains the median, and in brackets the minimum, the maximum
// and the number of values. Any other program on this computer makes the results worse.
import net from "node:net";
import os from "node:os";
import { execFileSync, spawn } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import "./tools/stopped.mjs";

const [command, ...words] = [resolve(process.argv[2]), ...process.argv.slice(3)];
const root = resolve(import.meta.dirname, ".."),
  local = process.env.MARATUS_TESTS ?? join(root, ".local/build/tests");
mkdirSync(local, { recursive: true });
const home = mkdtempSync(join(local, "measure-"));
const running = new Set();
process.once("exit", () => {
  running.forEach((child) => child.kill());
  rmSync(home, { recursive: true, force: true });
});

const say = (name, values, unit, digits = 0) => {
  const sorted = [...values].sort((one, other) => one - other),
    shown = (value) =>
      value.toLocaleString("en", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const spread =
    sorted.length > 1
      ? ` (${shown(sorted[0])} to ${shown(sorted.at(-1))}, ${sorted.length} times)`
      : "";
  console.log(`| ${name} | ${shown(sorted[sorted.length >> 1])} ${unit}${spread} |`);
};
const run = (folder, ...given) =>
  execFileSync(command, given, { cwd: folder, stdio: ["ignore", "ignore", "inherit"] });
/** Measure the time of a function in milliseconds. */
const timed = async (act) => {
  const from = performance.now();
  await act();
  return performance.now() - from;
};
const times = async (count, act) => {
  const all = [];
  for (let i = 0; i < count; i++) all.push(await timed(() => act(i)));
  return all;
};
const seconds = (all) => all.map((one) => one / 1000);

/** Start a server, and wait until its address is printed. */
async function serving(program, folder, ...given) {
  const child = spawn(program, given, { cwd: folder, stdio: ["ignore", "pipe", "ignore"] });
  running.add(child);
  child.once("exit", () => running.delete(child));
  let said = "";
  const address = await new Promise((done, failed) => {
    child.once("exit", () => failed(new Error(`${program} ends`)));
    child.stdout.on("data", (data) => {
      const found = /http:\S+?:\d+/.exec((said += data));
      if (found) done(found[0]);
    });
  });
  const stat = () => readFileSync(`/proc/${child.pid}/stat`, "utf8").split(") ")[1].split(" ");
  return {
    address,
    port: Number(new URL(address).port),
    /** The processor time so far, in milliseconds. */
    used: () => (Number(stat()[11]) + Number(stat()[12])) * 10,
    /** In kilobytes. */
    memory: () =>
      Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${child.pid}/status`, "utf8"))[1]),
    stop: () =>
      new Promise((done) => {
        child.once("exit", done);
        child.kill("SIGINT");
      }),
  };
}

/** Wait for messages about changes, like an open page. */
async function follower(address) {
  const reader = (await fetch(`${address}/_maratus/changes`)).body.getReader(),
    text = new TextDecoder();
  let all = "",
    from = 0;
  return async (name) => {
    for (;;) {
      const at = all.indexOf(name, from);
      if (at >= 0) {
        from = at + name.length;
        return;
      }
      const { value, done } = await reader.read();
      if (done) throw new Error("the server has ended");
      all += text.decode(value);
    }
  };
}

const vocabulary =
  "the garden soil frost tomatoes bees strawberries morning water shade compost garlic leaves winter bed row seeds rain clay straw between under slowly early again often dry warm deep thin plant dig pull cover count carry wait until because while though".split(
    " ",
  );

/** A post of 11 kB, always the same one for the same number. */
function post(number) {
  let state = number * 7919 + 1;
  const next = (limit) => (state = (state * 48271) % 2147483647) % limit;
  const phrase = (count) =>
    Array.from({ length: count }, () => vocabulary[next(vocabulary.length)]).join(" ");
  const sentence = () => {
    const text = phrase(8 + next(10));
    return `${text[0].toUpperCase()}${text.slice(1)}, *${phrase(2)}* or [${phrase(2)}](post-${1 + next(1000)}.md) and \`${phrase(1)}\`.`;
  };
  const paragraph = () => Array.from({ length: 4 }, sentence).join(" ");
  const section = (title) =>
    `## ${title} ${phrase(2)}\n\n${paragraph()}\n\n${paragraph()}\n\n- ${phrase(6)}\n- ${phrase(9)}\n- ${phrase(4)}\n\n${paragraph()}\n`;
  return `---
title: Post ${number} about ${phrase(2)}
date: 20${10 + next(16)}-0${1 + next(9)}-1${next(10)}
tags: [${vocabulary[3 + next(4)]}, ${vocabulary[7 + next(4)]}]
---

${paragraph()}

${section("First")}
\`\`\`python
def ${phrase(1)}(rows: list[int]) -> int:
    # ${phrase(5)}
    return sum(row * ${next(100)} for row in rows if row > ${next(9)})
\`\`\`

${section("Second")}
| ${phrase(1)} | ${phrase(1)} |
| --- | ---: |
| ${phrase(2)} | ${next(1000)} |
| ${phrase(2)} | ${next(1000)} |

${section("Third")}
${section("Last")}`;
}

const parts = {
  async site() {
    run(home, "new", "garden");
    const garden = join(home, "garden");
    say(
      "a new site, the first build",
      await times(11, () => {
        rmSync(join(garden, "build"), { recursive: true, force: true });
        run(garden, "build");
      }),
      "ms",
    );
    say("the same again, without a change", await times(11, () => run(garden, "build")), "ms");

    run(home, "new", "many");
    const many = join(home, "many"),
      file = (number) => join(many, `content/posts/post-${number}.md`);
    let size = 0;
    for (let i = 1; i <= 1000; i++) {
      const text = post(i);
      size += Buffer.byteLength(text);
      writeFileSync(file(i), text);
    }
    const what = `1,000 posts, ${(size / 1e6).toFixed(0)} MB of Markdown`;
    say(
      `${what}, the first build`,
      seconds(
        await times(5, () => {
          rmSync(join(many, "build"), { recursive: true, force: true });
          run(many, "build");
        }),
      ),
      "s",
      2,
    );
    say(
      "the same again, without a change",
      seconds(await times(5, () => run(many, "build"))),
      "s",
      2,
    );
    for (const [name, folder, edited] of [
      ["a new site", garden, join(garden, "content/index.md")],
      ["1,000 posts", many, file(500)],
    ]) {
      const ready = [];
      let server;
      for (let i = 0; i < 3; i++) {
        await server?.stop();
        ready.push(
          await timed(async () => {
            server = await serving(command, folder, "dev", "--port", "0");
            await (await fetch(server.address)).text();
          }),
        );
      }
      say(`\`dev\` with ${name}: until the first page`, seconds(ready), "s", 2);
      const told = await follower(server.address);
      await new Promise((done) => setTimeout(done, 500));
      say(
        `\`dev\` with ${name}: from saving a file until the message arrives in the browser`,
        seconds(
          await times(5, async (i) => {
            appendFileSync(edited, `\nOne more line, number ${i}.\n`);
            await told("event: changed");
          }),
        ),
        "s",
        2,
      );
      await server.stop();
    }
  },

  async server() {
    const program = join(home, "counter");
    execFileSync(
      "sh",
      [
        join(root, "tools/build.sh"),
        join(root, "tests/programs/counter.cinch"),
        program,
      ],
      { stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, RELEASE: "1" } },
    );
    const server = await serving(program, home, "0");
    const ask = (path, many) =>
      new Promise((done, failed) => {
        const text = `GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${server.port}\r\n\r\n`;
        let left = many,
          size = 0,
          need = 0;
        const socket = net.connect(server.port, "127.0.0.1", () => socket.write(text));
        socket.setNoDelay(true);
        socket.on("error", failed);
        socket.on("data", (data) => {
          size += data.length;
          if (!need) {
            const head = String(data);
            need = head.indexOf("\r\n\r\n") + 4 + Number(/Content-Length: (\d+)/i.exec(head)[1]);
          }
          if (size < need) return;
          size = need = 0;
          if (--left > 0) socket.write(text);
          else {
            socket.destroy();
            done();
          }
        });
      });
    const crowd = (path, connections, many) =>
      Promise.all(Array.from({ length: connections }, () => ask(path, many)));
    await crowd("/calls", 50, 100);
    for (const [name, path, connections, many] of [
      ["a small response", "/calls", 50, 1000],
      ["a small response", "/calls", 1000, 50],
      ["a page with a live view", "/", 50, 200],
    ]) {
      const each = [],
        rate = [];
      for (let i = 0; i < 5; i++) {
        const before = server.used(),
          took = await timed(() => crowd(path, connections, many));
        each.push(((server.used() - before) * 1000) / (connections * many));
        rate.push((connections * many * 1000) / took);
      }
      say(
        `${name} to ${connections.toLocaleString("en")} connections: processor time for each`,
        each,
        "µs",
        1,
      );
      say("and the number per second, with the client on the same computer", rate, "");
    }
    say("memory of the server after that", [server.memory() / 1024], "MB");
    await server.stop();
  },

  async compile() {
    for (const [kind, option, edited] of [
      ["a site with a program", "--code", "src/main.cinch"],
      ["a live application", "--live", "src/main.cinch"],
      ["the same with a database", "--data", "src/main.cinch"],
    ]) {
      const name = `with${option}`,
        folder = join(home, name);
      run(home, "new", name, option);
      say(`${kind}: the first build`, seconds(await times(1, () => run(folder, "build"))), "s", 1);
      say(
        "after a change to its code",
        seconds(
          await times(3, (i) => {
            appendFileSync(join(folder, edited), `\nmore${i}: Int\nmore${i} = ${i}\n`);
            run(folder, "build");
          }),
        ),
        "s",
        1,
      );
      say("without a change", seconds(await times(3, () => run(folder, "build"))), "s", 2);
      say(
        "for a release",
        seconds(await times(1, () => run(folder, "build", "--release"))),
        "s",
        1,
      );
    }
  },

  async manual() {
    const out = join(home, "manuals");
    for (const [name, folder, as] of [
      ["cinch-sqlite, 24 modules", "upstream/cinch-sqlite", "sqlite"],
      ["the framework itself", ".", "maratus"],
    ]) {
      say(
        `the manual of ${name}`,
        seconds(await times(1, () => run(root, "docs", folder, "--out", join(out, as)))),
        "s",
        1,
      );
      const pages = join(out, `${as}-again`);
      say(
        "only the pages, from the data of the compiler",
        seconds(
          await times(5, () =>
            run(root, "docs", "pages", join(out, `${as}.work/data`), "--out", pages),
          ),
        ),
        "s",
        2,
      );
    }
  },
};

const unknown = words.filter((word) => !(word in parts));
if (unknown.length)
  throw new Error(
    `there's no part ${unknown.join(", ")}. The parts are ${Object.keys(parts).join(", ")}`,
  );
console.log(
  `${new Date().toLocaleDateString("sv")}, ${os.cpus()[0].model}, ${os.cpus().length} threads, Linux ${os.release()}, load ${os.loadavg()[0].toFixed(1)} before this\n`,
);
for (const [name, part] of Object.entries(parts)) {
  if (words.length && !words.includes(name)) continue;
  console.log(`| ${name} | |\n| --- | --- |`);
  await part();
  console.log("");
}
