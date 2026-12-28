// Connects the live page. If the server answers `reload`, after a sign-out or when the page's
// token is too old, the page loads again. If it answers `later`, because the page can't be
// shown at the moment, the page stays and joins again after a few seconds. Runs after
// cinch-live.js, in the same file.
(function () {
  const socket = new CinchLiveSocket("/_cinchweb/live", { hooks: globalThis.cinchwebHooks || {} });
  const root = document.documentElement;
  const mark = (state) => root.setAttribute("data-live", state);
  mark("connecting");
  socket.onClose(() => mark("disconnected"));
  socket.onMessage(({ event, payload, topic }) => {
    if (event !== "phx_reply" || !payload) return;
    if (payload.response && payload.response.rendered !== undefined) mark("connected");
    if (payload.status !== "error") return;
    const reason = payload.response && payload.response.reason;
    if (reason === "later") {
      mark("waiting");
      // The client's own timer would join again after 10 ms. `disconnect` would destroy the
      // page's hooks, and with them the copy of what was typed in a form.
      const channel = socket.channels.find((one) => one.topic === topic);
      if (channel) {
        channel._clearRejoinTimer();
        channel.rejoinTimer = setTimeout(() => socket.isConnected() && channel._rejoin(), 2000 + 3000 * Math.random());
      }
    }
    if (reason === "reload") {
      socket.disconnect();
      const last = Number(sessionStorage.getItem("cinchweb-reload") || 0);
      sessionStorage.setItem("cinchweb-reload", String(Date.now()));
      if (Date.now() - last > 5000) location.reload();
      else mark("refused");
    }
  });
  const start = () => socket.connect();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
  globalThis.cinchwebSocket = socket;
})();
