import assert from "node:assert/strict";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";

import { counter, project, size } from "./project.js";

test("the module is available from the development server, and compiled again after a change to an import", async () => {
  // An import can be in another package, which is linked into `node_modules` in a workspace. By
  // default, files there and outside the project aren't watched by Vite.
  const shared = project({ "steps/size.cinch": size("0.5") });
  const site = project(
    {
      "index.html": '<script type="module" src="/main.js"></script>',
      "main.js": 'import { load } from "./counter.cinch?wasm";\nload();\n',
      "counter.cinch": counter,
    },
    { folders: ["node_modules/shared"] },
  );
  symlinkSync(shared.root, join(site.root, "node_modules/shared"));
  const server = await site.serve();
  while (!server.watcher.getWatched()[site.root]) await setTimeout(10);
  const { port } = /** @type {import("node:net").AddressInfo} */ (server.httpServer?.address());
  const get = async (/** @type {string} */ path) => {
    const response = await fetch(new URL(path, `http://127.0.0.1:${port}`));
    assert.equal(response.status, 200, `${path}: ${response.status}`);
    return response;
  };

  /** Follow the imports of the page to the binary, as in a browser. */
  const counted = async () => {
    const follow = async (/** @type {string} */ path, /** @type {RegExp} */ link) => {
      const text = await (await get(path)).text();
      const [, found] = link.exec(text) ?? assert.fail(`there's no ${link} in ${path}:\n${text}`);
      return found;
    };
    const glue = await follow("/main.js", /from "([^"]+cinch[^"]+)"/);
    assert.match(
      await (await get(await follow(glue, /import \{ loader \} from "([^"]+)"/))).text(),
      /instantiate/,
    );
    const asset = await follow(glue, /import url from "([^"]+)"/);
    const binary = await get(await follow(asset, /export default "([^"]+)"/));
    assert.match(String(binary.headers.get("Content-Type")), /^application\/wasm/);
    const { instance } = await WebAssembly.instantiate(await binary.arrayBuffer());
    const { create, next } = /** @type {Record<string, Function>} */ (instance.exports);
    return next(create(1, 1));
  };

  assert.equal(await counted(), 1.5);

  const changed = new Promise((resolve) => {
    const send = server.environments.client.hot.send.bind(server.environments.client.hot);
    server.environments.client.hot.send = (/** @type {any} */ ...sent) => {
      send(.../** @type {[any]} */ (sent));
      if (["update", "full-reload"].includes(sent[0]?.type)) resolve(sent[0]);
    };
  });
  shared.write({ "steps/size.cinch": size("3.0") });
  const message = await changed;
  assert.ok(message, "no message was sent to the page");
  assert.equal(await counted(), 4);
});
