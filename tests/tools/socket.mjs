// A live page without a browser, for tests with messages that aren't sent by any browser.
import crypto from "node:crypto";
import net from "node:net";

/**
 * A WebSocket frame. `op` is 1 for text, 8 for closing the connection, 9 for a ping and 10 for a
 * pong.
 */
export function frame(text, { op = 1, isLast = true, isMasked = true } = {}) {
  const body = Buffer.from(text), size = body.length, key = isMasked ? crypto.randomBytes(4) : Buffer.alloc(0);
  const head = Buffer.alloc(size < 126 ? 2 : size < 65_536 ? 4 : 10);
  head[0] = (isLast ? 128 : 0) | op;
  head[1] = (isMasked ? 128 : 0) | (size < 126 ? size : size < 65_536 ? 126 : 127);
  if (head.length === 4) head.writeUInt16BE(size, 2);
  if (head.length === 10) head.writeBigUInt64BE(BigInt(size), 2);
  return Buffer.concat([head, key, isMasked ? body.map((byte, at) => byte ^ key[at & 3]) : body]);
}

/** The first frame in these bytes and the remaining bytes, if the frame is complete. */
function frameIn(bytes) {
  if (bytes.length < 2) return null;
  const short = bytes[1] & 127, start = short < 126 ? 2 : short === 126 ? 4 : 10;
  if (bytes.length < start) return null;
  const size = short < 126 ? short : short === 126 ? bytes.readUInt16BE(2) : Number(bytes.readBigUInt64BE(2));
  if (bytes.length < start + size) return null;
  const body = bytes.subarray(start, start + size);
  return { op: bytes[0] & 15, body, text: String(body), size: start + size, rest: bytes.subarray(start + size) };
}

/**
 * Open a WebSocket connection to a page on the server with this address, such as
 * `http://127.0.0.1:4000`. The result is the connection, once the response has arrived.
 */
export const connect = (address, path = "/", headers = { Origin: address }) =>
  new Promise((done) => {
    const { host, hostname, port } = new URL(address), socket = net.connect(port, hostname);
    const frames = [], waits = [];
    let held = Buffer.alloc(0);
    const one = {
      socket,
      /** The status of the response, which is 101 if the connection was accepted. */
      status: null,
      /** The code with which the connection was closed by the server. */
      code: null,
      isClosed: false,
      /** The number of bytes that have arrived. */
      bytes: 0,
      send: (text, options) => socket.write(frame(text, options)),
      /** The next frame, or null after the end. */
      next: () => new Promise((give) => { waits.push(give); wake(); }),
      /** All frames that weren't read yet. */
      take: () => frames.splice(0),
    };
    const wake = () => {
      while (waits.length && (frames.length || one.isClosed)) waits.shift()(frames.shift() ?? null);
    };
    socket.setNoDelay(true);
    socket.on("error", () => {});
    socket.on("close", () => {
      one.isClosed = true;
      wake();
      done(one);
    });
    socket.on("data", (data) => {
      one.bytes += data.length;
      held = Buffer.concat([held, data]);
      if (one.status === null) {
        const end = held.indexOf("\r\n\r\n");
        if (end < 0) return;
        one.status = Number(held.subarray(9, 12));
        held = held.subarray(end + 4);
        if (one.status !== 101) return socket.destroy();
        done(one);
      }
      for (let found; (found = frameIn(held)); held = found.rest) {
        if (found.op === 8) one.code = found.body.readUInt16BE(0);
        frames.push(found);
      }
      wake();
    });
    const key = crypto.randomBytes(16).toString("base64");
    const all = { Host: host, Upgrade: "websocket", Connection: "keep-alive, Upgrade", "Sec-WebSocket-Version": 13, "Sec-WebSocket-Key": key, ...headers };
    socket.write(`GET ${path} HTTP/1.1\r\n${Object.entries(all).map(([name, text]) => `${name}: ${text}\r\n`).join("")}\r\n`);
  });
