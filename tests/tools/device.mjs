// An authenticator with a passkey. The data that would be requested by a browser is signed with
// OpenSSL, and all parts of it can be changed in a test.
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";

export const text = (bytes) => Buffer.from(bytes).toString("base64url");
export const sha256 = (data) => createHash("sha256").update(data).digest();

/** The key types that are requested by Maratus. */
export const kinds = {
  "P-256": { algorithm: -7, hash: "sha256", keys: () => generateKeyPairSync("ec", { namedCurve: "P-256" }) },
  Ed25519: { algorithm: -8, hash: null, keys: () => generateKeyPairSync("ed25519") },
  RSA: { algorithm: -257, hash: "sha256", keys: () => generateKeyPairSync("rsa", { modulusLength: 2048 }) },
};

/** The AAGUID of Google Password Manager. */
export const provider = Buffer.from("ea9b8d664d011d213ce4b6b48cb575d4", "hex");

/**
 * The flags for: user present, user verified, eligible for a backup, backed up, and data of a new
 * passkey included.
 */
export const there = 1, unlocked = 4, copied = 8, copy = 16, fresh = 64;

/** An authenticator with a new passkey for the site with this origin. */
export function device(kind, here) {
  const { publicKey, privateKey } = kinds[kind].keys(), id = randomBytes(32), handle = randomBytes(64);
  const key = publicKey.export({ type: "spki", format: "der" });
  const about = ({ domain = new URL(here).hostname, flags, count = 0, more = Buffer.alloc(0) }) =>
    Buffer.concat([sha256(domain), Buffer.from([flags]), Buffer.from([count >>> 24, count >>> 16, count >>> 8, count]), more]);
  const client = (type, { challenge, origin = here, client = {} }) =>
    Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false, ...client }));
  const answer = (response) => JSON.stringify({ id: text(id), rawId: text(id), type: "public-key", authenticatorAttachment: "platform", clientExtensionResults: {}, response });
  return {
    id: text(id), person: text(handle), key: text(key),
    /** A challenge for a new passkey, with the user handle at the end. */
    asked: text(Buffer.concat([randomBytes(32), handle])),
    /** The result of `navigator.credentials.create`. */
    make(challenge, change = {}) {
      const size = change.id?.length ?? id.length;
      const more = Buffer.concat([provider, Buffer.from([size >> 8, size]), change.id ?? id, Buffer.from("a5010203262001", "hex")]);
      return answer({
        clientDataJSON: text(client(change.type ?? "webauthn.create", { challenge, ...change })),
        authenticatorData: text(about({ flags: there | unlocked | fresh, more, ...change })),
        transports: ["internal"],
        publicKey: text(change.key ?? key),
        publicKeyAlgorithm: change.algorithm ?? kinds[kind].algorithm,
        attestationObject: "o2NmbXRkbm9uZQ",
        ...change.response,
      });
    },
    /** The result of `navigator.credentials.get`, with the user handle in `person`. */
    show(challenge, change = {}) {
      const data = about({ flags: there | unlocked, ...change }), said = client(change.type ?? "webauthn.get", { challenge, ...change });
      return answer({
        clientDataJSON: text(said),
        authenticatorData: text(data),
        signature: text(sign(kinds[kind].hash, Buffer.concat([data, sha256(said)]), privateKey)),
        userHandle: this.person,
        ...change.response,
      });
    },
  };
}
