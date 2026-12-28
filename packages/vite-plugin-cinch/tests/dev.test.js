import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";

import { counter, project, size } from "./project.js";

test("the dev server serves the module, and compiles it again after an edit to an import", async () => {
  // An import can be outside the project, where Vite doesn't watch by itself.
  const shared = project({ "steps/size.cinch": size("0.5") });
  const site = project(
    {
      "index.html": '<script type="module" src="/main.js"></script>',
      "main.js": 'import { load } from "./counter.cinch?wasm";\nload();\n',
      "counter.cinch": counter,
    },
    { folders: [shared.root] },
  );
  const server = await site.serve();
  if (!server.watcher.getWatched()[site.root]) await once(server.watcher, "ready");
  const { port } = /** @type {import("node:net").AddressInfo} */ (server.httpServer?.address());
  const get = async (/** @type {string} */ path) => {
    const response = await fetch(new URL(path, `http://127.0.0.1:${port}`));
    assert.equal(response.status, 200, `${path}: ${response.status}`);
    return response;
  };

  /** Follows the page's imports to the binary, as a browser does. */
  const counted = async () => {
    const follow = async (/** @type {string} */ path, /** @type {RegExp} */ link) => {
      const text = await (await get(path)).text();
      const [, found] = link.exec(text) ?? assert.fail(`${path} has no ${link}:\n${text}`);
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
  assert.ok(message, "the page wasn't told");
  assert.equal(await counted(), 4);
});
