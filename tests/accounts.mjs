// Checks how Maratus checks passwords and passkeys: node accounts.mjs PROGRAM
//
// PROGRAM is tests/programs/accounts.cinch. This plays the browser and the device that keeps the
// passkeys, and signs with OpenSSL.
import { spawnSync } from "node:child_process";
import { createHash, createPublicKey, generateKeyPairSync, randomBytes, sign } from "node:crypto";

const [program] = process.argv.slice(2);
let failed = 0;
function check(name, found, expected) {
  const fine = typeof expected === "string" ? found === expected : expected.test(found);
  if (!fine) failed++;
  console.log(fine ? "ok  " : "FAIL", fine ? name : `${name}: ${found}\n     and not ${expected}`);
}

/** What the program says, or why it has turned something down. */
function ask(...words) {
  const { status, stdout, stderr } = spawnSync(program, words, { encoding: "utf8" });
  return status === 0 ? stdout.trimEnd() : `no: ${stderr.trimEnd()}`;
}

const text = (bytes) => Buffer.from(bytes).toString("base64url");
const sha256 = (data) => createHash("sha256").update(data).digest();
const here = "https://lunch.example", site = "lunch.example";

const kinds = {
  "P-256": { algorithm: -7, hash: "sha256", keys: () => generateKeyPairSync("ec", { namedCurve: "P-256" }) },
  Ed25519: { algorithm: -8, hash: null, keys: () => generateKeyPairSync("ed25519") },
  RSA: { algorithm: -257, hash: "sha256", keys: () => generateKeyPairSync("rsa", { modulusLength: 2048 }) },
};
const provider = Buffer.from("ea9b8d664d011d213ce4b6b48cb575d4", "hex");

/** The flags for: there, unlocked, can have a copy, has a copy, with the key of a new passkey. */
const there = 1, unlocked = 4, copied = 8, copy = 16, fresh = 64;

/** A device with a new passkey. */
function device(kind) {
  const { publicKey, privateKey } = kinds[kind].keys(), id = randomBytes(32), person = randomBytes(64);
  const key = publicKey.export({ type: "spki", format: "der" });
  const about = ({ domain = site, flags, count = 0, more = Buffer.alloc(0) }) =>
    Buffer.concat([sha256(domain), Buffer.from([flags]), Buffer.from([count >>> 24, count >>> 16, count >>> 8, count]), more]);
  const client = (type, { challenge, origin = here, client = {} }) =>
    Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false, ...client }));
  const answer = (response) => JSON.stringify({ id: text(id), rawId: text(id), type: "public-key", authenticatorAttachment: "platform", clientExtensionResults: {}, response });
  return {
    id: text(id), person: text(person), key: text(key),
    /** A challenge for a new passkey, which ends with the user handle. */
    asked: text(Buffer.concat([randomBytes(32), person])),
    /** What `navigator.credentials.create` returns. */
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
    /** What `navigator.credentials.get` returns. */
    show(challenge, change = {}) {
      const data = about({ flags: there | unlocked, ...change }), said = client(change.type ?? "webauthn.get", { challenge, ...change });
      return answer({
        clientDataJSON: text(said),
        authenticatorData: text(data),
        signature: text(sign(kinds[kind].hash, Buffer.concat([data, sha256(said)]), privateKey)),
        userHandle: text(person),
        ...change.response,
      });
    },
  };
}

// Passkeys

const challenge = text(randomBytes(32));
for (const kind of Object.keys(kinds)) {
  const mine = device(kind), other = device(kind);
  const made = (change) => ask("made", here, mine.make(mine.asked, change));
  const shown = (change, key = mine.key) => ask("shown", here, key, mine.show(challenge, change));

  check(`${kind}: a new passkey`, made(), `${mine.id} ${mine.key} 0 ${provider.toString("hex")} ${mine.person} ${mine.asked}`);
  check(`${kind}: signing in with it`, shown(), `${mine.id} ${mine.person} 0 ${challenge}`);
  check(`${kind}: one that counts, and has a copy`, shown({ count: 4_000_000_000, flags: there | unlocked | copied | copy }),
    `${mine.id} ${mine.person} 4000000000 ${challenge}`);
  // The first digits of a number in a signature can be zeros, which are left out.
  check(`${kind}: 200 signatures`, String(Array.from({ length: 200 }, () => text(randomBytes(32)))
    .filter((one) => ask("shown", here, mine.key, mine.show(one)) === `${mine.id} ${mine.person} 0 ${one}`).length), "200");

  for (const [what, ask] of [["a new passkey", made], ["signing in", shown]]) {
    check(`${kind}: ${what} on another site`, ask({ domain: "elsewhere.example" }), "no: the passkey is for another site");
    check(`${kind}: ${what} at another origin`, ask({ origin: "https://www.lunch.example" }), /^no: the page was at https:\/\/www.lunch.example and not/);
    check(`${kind}: ${what} without HTTPS`, ask({ origin: "http://lunch.example" }), /^no: the page was at http:/);
    check(`${kind}: ${what} in a frame`, ask({ client: { crossOrigin: true } }), "no: the page was in a frame of another site");
    check(`${kind}: ${what} in a frame of a site`, ask({ client: { topOrigin: "https://elsewhere.example" } }), "no: the page was in a frame of another site");
    check(`${kind}: ${what} with nobody there`, ask({ flags: unlocked | fresh }), "no: nobody has unlocked the passkey");
    check(`${kind}: ${what} without unlocking it`, ask({ flags: there | fresh }), "no: nobody has unlocked the passkey");
    check(`${kind}: ${what} with flags that can't be`, ask({ flags: there | unlocked | copy | fresh }), "no: a passkey that can't have a copy has one");
    check(`${kind}: ${what} without client data`, ask({ response: { clientDataJSON: undefined } }), "no: there's no clientDataJSON");
    check(`${kind}: ${what} with other client data`, ask({ response: { clientDataJSON: text("{") } }), "no: the client data isn't JSON");
    check(`${kind}: ${what} without authenticator data`, ask({ response: { authenticatorData: null } }), "no: there's no authenticatorData");
    check(`${kind}: ${what} with short authenticator data`, ask({ response: { authenticatorData: text(sha256(site)) } }), "no: nobody has unlocked the passkey");
  }
  check(`${kind}: a new passkey from an answer for signing in`, made({ type: "webauthn.get" }), "no: the client data is for webauthn.get");
  check(`${kind}: signing in with an answer for a new passkey`, shown({ type: "webauthn.create" }), "no: the client data is for webauthn.create");
  check(`${kind}: a new passkey without its identifier`, made({ flags: there | unlocked }), "no: the authenticator data is about another passkey");
  check(`${kind}: a new passkey with another identifier`, made({ id: randomBytes(32) }), "no: the authenticator data is about another passkey");
  check(`${kind}: a new passkey with a shorter identifier`, made({ id: Buffer.alloc(0) }), "no: the authenticator data is about another passkey");
  check(`${kind}: a new passkey for another algorithm`, made({ algorithm: -37 }), "no: the key isn't of a kind that was asked for");
  check(`${kind}: a new passkey with a broken key`, made({ key: randomBytes(91) }), "no: the key isn't of a kind that was asked for");
  check(`${kind}: a new passkey without a key`, made({ response: { publicKey: null } }), "no: there's no publicKey");

  check(`${kind}: somebody else's key`, shown({}, other.key), "no: it's signed by somebody else");
  check(`${kind}: no key`, shown({}, "?"), "no: it's signed by somebody else");
  check(`${kind}: no user handle`, shown({ response: { userHandle: null } }), "no: there's no userHandle");
  check(`${kind}: no signature`, shown({ response: { signature: "" } }), "no: there's no signature");
  const right = JSON.parse(mine.show(challenge)), response = right.response;
  const changed = (more) => ask("shown", here, mine.key, JSON.stringify({ ...right, response: { ...response, ...more } }));
  check(`${kind}: another challenge after signing`,
    changed({ clientDataJSON: text(Buffer.from(response.clientDataJSON, "base64url").toString().replace(challenge, text(randomBytes(32)))) }),
    "no: it's signed by somebody else");
  const counted = Buffer.from(response.authenticatorData, "base64url");
  counted[36] = 9;
  check(`${kind}: another count after signing`, changed({ authenticatorData: text(counted) }), "no: it's signed by somebody else");
  const signature = Buffer.from(response.signature, "base64url");
  check(`${kind}: a signature with one bit changed, for every byte`, String([...signature.keys()].filter((at) => {
    const wrong = Buffer.from(signature);
    wrong[at] ^= 1 << at % 8;
    return changed({ signature: text(wrong) }) !== "no: it's signed by somebody else";
  }).length), "0");
}
check("P-384, which nobody has asked for", ask("made", here, device("P-256").make(challenge, {
  key: generateKeyPairSync("ec", { namedCurve: "P-384" }).publicKey.export({ type: "spki", format: "der" }),
})), "no: the key isn't of a kind that was asked for");
check("an RSA key that takes long to check", ask("made", here, device("RSA").make(challenge, {
  key: createPublicKey({ key: { kty: "RSA", n: text(Buffer.alloc(2048, 255)), e: "AQAB" }, format: "jwk" }).export({ type: "spki", format: "der" }),
})), "no: the key isn't of a kind that was asked for");
check("no JSON", ask("made", here, "passkey"), "no: the answer isn't JSON");
check("a list", ask("shown", here, "", "[]"), "no: there's no rawId");
{
  const mine = device("P-256"), at = "http://localhost:4000";
  check("on localhost", ask("shown", at, mine.key, mine.show(challenge, { origin: at, domain: "localhost" })), `${mine.id} ${mine.person} 0 ${challenge}`);
}

// Passwords

const about = ["Vera Rubin", "vera.rubin@lunch.example", "Lunch"];
const weakness = (chosen) => ask("weakness", chosen, ...about);
for (const chosen of ["correct horse battery stable", "wir essen heute Kartoffelsalat", "ανάγκα και θεοί πείθονται", "🥗🥪🍲🍕🍣🥗🍩🍪🍏🍐🍊🍋🍌🍉🍇",
  "vera likes soup and salad", "8Yr!kq2_Zt@v9Lm", "271 is the 58th prime", "a".repeat(10) + " few others 27 there"])
  check(`a password: ${chosen}`, weakness(chosen), "");
for (const chosen of ["", "password", "soup and salad", "ανάγκα θεοί πε"])
  check(`too short: ${chosen}`, weakness(chosen), "Use at least 15 characters, such as four or five words.");
check("too long", weakness("correct horse battery stable".repeat(40)), "Use at most 1000 characters.");
for (const chosen of ["Password12345678", "P-a-s-s-w-o-r-d-!-!", "Correct Horse Battery Staple", "iloveyou 2 0 2 6!", "qwertyuiopasdfgh", "1qaz2wsx3edc4rfv", "abcdefghijklmnopq",
  "123456789012345678", "aaaaaaaaaaaaaaaa", "salad salad salad", "SaladsaladSalad!", "1212121212121212", "Monday 2026-12-28", "                 "])
  check(`easy to guess: ${chosen}`, weakness(chosen), "That's easy to guess. Choose something else.");
for (const chosen of ["Vera Rubin Vera 1", "vera.rubin@lunch.example", "RubinVera12.7.28!"])
  check(`about the person: ${chosen}`, weakness(chosen), "That's mostly your name or address, which is easy to guess. Choose something else.");

{
  const chosen = "correct horse battery stable", hash = ask("hashed", chosen);
  check("a hash has its parameters", hash, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[\w+/]{22}\$[\w+/]{43}$/);
  check("another hash has another salt", String(ask("hashed", chosen) === hash), "false");
  check("the password", ask("fits", hash, chosen), "yes");
  for (const other of ["", "correct horse battery stabl", "correct horse battery stable ", "Correct horse battery stable"])
    check(`another password: ${other}`, ask("fits", hash, other), "no");
  check("no hash", ask("fits", "?", chosen), /^no: libargon2 has failed with the code -\d+$/);
  // From src/test.c in the reference implementation
  check("a known hash", ask("fits", "$argon2id$v=19$m=65536,t=2,p=1$c29tZXNhbHQ$CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc", "password"), "yes");
}

console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
