// A user of the admin without a browser, for tests with requests and with the events of a live
// page. This way, a test can also send requests and events that aren't sent by any page.

/** Sign in with an account, or continue without one. */
export async function visitor(server, account) {
  let cookie = "";
  const received = [];

  const me = {
    /** All messages from the server for this person. */
    received,
    get cookie() { return cookie; },

    async request(method, path, { form, body, headers = {} } = {}) {
      const answer = await fetch(server.address + path, {
        method,
        redirect: "manual",
        headers: { ...(cookie && { cookie }), ...(method !== "GET" && { origin: server.address }), ...headers },
        body: form ? new URLSearchParams(form) : body,
      });
      const text = await answer.text();
      received.push(JSON.stringify([...answer.headers]), text);
      return { status: answer.status, to: answer.headers.get("location"), headers: answer.headers, text };
    },

    /** Fetch a file. */
    async bytes(path, headers = {}) {
      const answer = await fetch(server.address + path, { redirect: "manual", headers: { cookie, ...headers } });
      return { status: answer.status, headers: answer.headers, bytes: Buffer.from(await answer.arrayBuffer()) };
    },

    /** Open a live page, like the script in a browser. */
    async open(path) {
      const { status, text } = await me.request("GET", path);
      if (!text.includes('<div id="live"')) throw new Error(`${path} isn't a live page: ${status} ${text.slice(0, 200)}`);
      const socket = new WebSocket(server.address + path, { headers: { cookie, origin: server.address } });
      const waiting = [], news = [];
      let closed = null;
      const gone = new Promise((done) => socket.addEventListener("close", ({ code }) => {
        closed = { closed: code };
        for (const give of waiting) give(closed);
        done(code);
      }));
      const page = await new Promise((done, failed) => {
        gone.then((code) => failed(new Error(`${path}: closed with ${code}`)));
        socket.addEventListener("message", ({ data }) => {
          received.push(data);
          const said = JSON.parse(data);
          if (said.answer) waiting.shift()(said);
          else if (said.news) news.push(said);
          else done(said);
        });
      });
      return {
        html: text,
        /** The first message, with the whole page. */
        page,
        /** The messages that aren't responses. */
        news,
        gone,
        /** Send an event with these fields, and return the response. */
        event: (name, texts = {}) => new Promise((done) => {
          if (closed) return done(closed);
          waiting.push(done);
          socket.send(`${encodeURIComponent(name)}?${new URLSearchParams(texts)}`);
        }),
        /** Send any string. */
        send: (words) => socket.send(words),
        close: () => socket.close(),
      };
    },
  };

  if (account) {
    const { status, headers } = await me.request("POST", "/sign-in", { form: { account } });
    if (status !== 303) throw new Error(`account ${account} can't sign in: ${status}`);
    cookie = headers.getSetCookie()[0].split(";")[0];
  }
  return me;
}
