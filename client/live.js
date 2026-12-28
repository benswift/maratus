// Connects the live page. If the server answers `reload`, after a sign-out or when the page's
// token is too old, the page loads again. If it answers `later`, because the page can't be
// shown at the moment, the page stays and joins again after a few seconds. Runs after
// cinch-live.js, in the same file.
(function () {
  // Each change is made from the version of the page that the server sent before it, so the
  // page has to take all of them, and none that belongs to an earlier connection. The model in
  // tests/programs/connection.cinch shows what happens otherwise. The client drops an answer
  // that takes longer than ten seconds:
  const { CinchChannel, LiveViewInstance } = globalThis.CinchLive;
  const { pushEvent } = LiveViewInstance.prototype;
  LiveViewInstance.prototype.pushEvent = function (...given) {
    const push = pushEvent.apply(this, given), { channel } = this;
    push.receive("timeout", () => {
      if (!push.sent) return;
      const name = channel.replyEventName(push.ref);
      channel.on(name, ({ status, response }) => {
        channel.off(name);
        if (status === "ok" && response && response.diff) this.applyDiff(response.diff, false);
      });
    });
    return push;
  };
  // and it takes news for an earlier connection.
  const { isMember } = CinchChannel.prototype;
  CinchChannel.prototype.isMember = function (topic, event, payload, joinRef) {
    return isMember.call(this, topic, event, payload, joinRef) && (!joinRef || joinRef === this.joinRef());
  };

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
