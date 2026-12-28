// Starts the live page, and reloads it when the server won't take it back: after a
// sign-out, or once the page is too old. Runs after cinch-live.js, in the same file.
(function () {
  const socket = new CinchLiveSocket("/_cinchweb/live", { hooks: globalThis.cinchwebHooks || {} });
  const root = document.documentElement;
  const mark = (state) => root.setAttribute("data-live", state);
  mark("connecting");
  socket.onOpen(() => mark("connected"));
  socket.onClose(() => mark("disconnected"));
  socket.onMessage(({ event, payload }) => {
    if (event !== "phx_reply" || !payload || payload.status !== "error") return;
    if (payload.response && payload.response.reason === "reload") {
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
