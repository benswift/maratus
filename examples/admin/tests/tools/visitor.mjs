// Somebody who uses the admin without a browser: with requests, and with the events of a live
// page. So a test can send what no page of ours would.

/** Signs in with an account, or stays nobody without one. */
export async function visitor(server, account) {
  let cookie = "";
  const received = [];

  const me = {
    /** Every text that the server has sent to this person. */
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

    /** Gets a file. */
    async bytes(path, headers = {}) {
      const answer = await fetch(server.address + path, { redirect: "manual", headers: { cookie, ...headers } });
      return { status: answer.status, headers: answer.headers, bytes: Buffer.from(await answer.arrayBuffer()) };
    },

    /** Opens a live page, as the script in a browser does. */
    async open(path) {
      const { status, text } = await me.request("GET", path);
      const session = /data-phx-session="([^"]+)"/.exec(text)?.[1];
      if (!session) throw new Error(`${path} isn't a live page: ${status} ${text.slice(0, 200)}`);
      const socket = new WebSocket(server.address.replace("http", "ws") + "/_cinchweb/live", { headers: { cookie, origin: server.address } });
      const answers = new Map(), pushes = [];
      let last = 0, closed = null;
      socket.addEventListener("message", ({ data }) => {
        received.push(data);
        const [, ref, , event, payload] = JSON.parse(data);
        if (event !== "phx_reply") return pushes.push({ event, payload });
        answers.get(ref)?.(payload);
        answers.delete(ref);
      });
      const gone = new Promise((done) => socket.addEventListener("close", ({ code }) => {
        closed = code;
        for (const done of answers.values()) done({ closed: code });
        done(code);
      }));
      const send = (event, payload) => new Promise((done) => {
        if (closed !== null) return done({ closed });
        const ref = String(++last);
        answers.set(ref, done);
        socket.send(JSON.stringify(["1", ref, "lv:live", event, payload]));
      });
      await new Promise((done, failed) => { socket.addEventListener("open", done); socket.addEventListener("error", () => failed(new Error(`${path}: no socket`))); });
      const joined = await send("phx_join", { url: server.address + path, session, params: {} });
      return {
        html: text,
        joined,
        /** What came without being asked for: news, and where to go. */
        pushes,
        gone,
        /** Sends an event, and gives the answer. */
        event: (name, value = {}, type = "submit") => send("event", { type, event: name, value }),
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
