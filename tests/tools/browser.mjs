// Simulated browsers for an application with accounts.
import { request } from "node:http";

/**
 * A browser with cookies, but without scripts. With a copy of another browser's `jar`, it's the
 * browser of somebody who has stolen the cookies. `port` is a function that returns the port of the
 * server.
 */
export const browsers = (port) => ({ origin = `http://127.0.0.1:${port()}`, jar = new Map() } = {}) => {
  const { host } = new URL(origin);
  const ask = (method, path, form, headers = {}) => new Promise((done, stop) => {
    const body = form ? new URLSearchParams(form).toString() : "";
    request({
      method, path, port: port(), host: "127.0.0.1",
      headers: {
        Host: host, "Content-Length": body.length,
        ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
        ...(method === "POST" ? { Origin: origin } : {}),
        ...(jar.size ? { Cookie: [...jar].map((one) => one.join("=")).join("; ") } : {}),
        ...headers,
      },
    }, async (answer) => {
      let all = "";
      for await (const data of answer.setEncoding("utf8")) all += data;
      const cookies = answer.headers["set-cookie"] ?? [];
      for (const cookie of cookies) {
        const [name, value] = cookie.split(/[=;]/);
        if (/Max-Age=0/.test(cookie)) jar.delete(name);
        else jar.set(name, value);
      }
      const why = /class="notice \w+">(?:<span[^>]*>[^<]*<\/span>)?([^<]*)/.exec(all)?.[1].replaceAll("&#39;", "'");
      done({ status: answer.statusCode, to: answer.headers.location, headers: answer.headers, cookies, text: all, why, title: /<h1>(.*?)<\/h1>/.exec(all)?.[1] });
    }).on("error", stop).end(body);
  });
  const post = (path, form = {}, headers) => ask("POST", path, form, headers);
  return {
    origin, jar, post,
    get: (path, headers) => ask("GET", path, undefined, headers),
    /** Open a link that is only valid once. */
    async open(link) {
      return post(link);
    },
    async add(mine, change = {}) {
      const options = JSON.parse((await post("/account/passkeys/options")).text);
      mine.person = options.user.id;
      return post("/account/passkeys", { answer: mine.make(change.challenge ?? options.challenge, change) });
    },
    async signIn(mine, change = {}) {
      const options = JSON.parse((await post("/sign-in/options")).text);
      return post("/sign-in", { to: change.to ?? "/", answer: mine.show(change.challenge ?? options.challenge, change) });
    },
    /** The person who is signed in, or the address of the redirect. */
    async who() {
      const page = await ask("GET", "/");
      return /You are (\w+)/.exec(page.text)?.[1] ?? page.to;
    },
  };
};

/** The status of a response, and the address of the redirect or the error message. */
export const short = ({ status, to, why }) => [status, to ?? why].filter(Boolean).join(" ");
