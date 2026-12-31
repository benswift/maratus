// Test the verification of passwords and passkeys: node accounts.mjs PROGRAM
//
// PROGRAM is the compiled tests/programs/accounts.cinch. The browser and the authenticator are
// simulated here, with signatures from OpenSSL.
import { spawnSync } from "node:child_process";
import { createPublicKey, generateKeyPairSync, randomBytes } from "node:crypto";
import { copied, copy, device, fresh, kinds, provider, sha256, text, there, unlocked } from "./tools/device.mjs";

const [program] = process.argv.slice(2);
let failed = 0;
function check(name, found, expected) {
  const fine = typeof expected === "string" ? found === expected : expected.test(found);
  if (!fine) failed++;
  console.log(fine ? "ok  " : "FAIL", fine ? name : `${name}: ${found}\n     and not ${expected}`);
}

/** The output of the program, or the reason for a rejection. */
function ask(...words) {
  const { status, stdout, stderr } = spawnSync(program, words, { encoding: "utf8" });
  return status === 0 ? stdout.trimEnd() : `no: ${stderr.trimEnd()}`;
}

const here = "https://lunch.example", site = "lunch.example";

// Passkeys

const challenge = text(randomBytes(32));
/**
 * For each type of key, the number of bytes before and between the numbers in the encoding of a
 * public key. These bytes are the same in all keys of the type, apart from the lengths.
 */
const frames = { "P-256": 27, Ed25519: 12, RSA: 32 };
for (const kind of Object.keys(kinds)) {
  const mine = device(kind, here), other = device(kind, here);
  const made = (change) => ask("made", here, mine.make(mine.asked, change));
  const shown = (change, key = mine.key) => ask("shown", here, key, mine.show(challenge, change));

  check(`${kind}: a new passkey`, made(), `${mine.id} ${mine.key} 0 ${provider.toString("hex")} ${mine.person} ${mine.asked}`);
  check(`${kind}: signing in with it`, shown(), `${mine.id} ${mine.person} 0 ${challenge}`);
  check(`${kind}: one with a counter and a backup`, shown({ count: 4_000_000_000, flags: there | unlocked | copied | copy }),
    `${mine.id} ${mine.person} 4000000000 ${challenge}`);
  // Zeros at the start of a number are left out in a signature.
  check(`${kind}: 200 signatures`, String(Array.from({ length: 200 }, () => text(randomBytes(32)))
    .filter((one) => ask("shown", here, mine.key, mine.show(one)) === `${mine.id} ${mine.person} 0 ${one}`).length), "200");

  for (const [what, ask] of [["a new passkey", made], ["signing in", shown]]) {
    check(`${kind}: ${what} on another site`, ask({ domain: "elsewhere.example" }), "no: the passkey is for another site");
    check(`${kind}: ${what} at another origin`, ask({ origin: "https://www.lunch.example" }), /^no: the origin of the page was https:\/\/www.lunch.example, and not/);
    check(`${kind}: ${what} without HTTPS`, ask({ origin: "http://lunch.example" }), /^no: the origin of the page was http:/);
    check(`${kind}: ${what} in a frame`, ask({ client: { crossOrigin: true } }), "no: the page was in a frame of another site");
    check(`${kind}: ${what} in a frame of a site`, ask({ client: { topOrigin: "https://elsewhere.example" } }), "no: the page was in a frame of another site");
    check(`${kind}: ${what} without a user present`, ask({ flags: unlocked | fresh }), "no: the passkey wasn't unlocked");
    check(`${kind}: ${what} without user verification`, ask({ flags: there | fresh }), "no: the passkey wasn't unlocked");
    check(`${kind}: ${what} with an invalid combination of flags`, ask({ flags: there | unlocked | copy | fresh }), "no: the passkey is marked as backed up, but not as eligible for a backup");
    check(`${kind}: ${what} without client data`, ask({ response: { clientDataJSON: undefined } }), "no: there's no clientDataJSON");
    check(`${kind}: ${what} with other client data`, ask({ response: { clientDataJSON: text("{") } }), "no: the client data isn't JSON");
    check(`${kind}: ${what} without authenticator data`, ask({ response: { authenticatorData: null } }), "no: there's no authenticatorData");
    check(`${kind}: ${what} with short authenticator data`, ask({ response: { authenticatorData: text(sha256(site)) } }), "no: the authenticator data is too short");
  }
  check(`${kind}: a new passkey from a response for signing in`, made({ type: "webauthn.get" }), "no: the client data is for webauthn.get");
  check(`${kind}: signing in with a response for a new passkey`, shown({ type: "webauthn.create" }), "no: the client data is for webauthn.create");
  check(`${kind}: a new passkey without its identifier`, made({ flags: there | unlocked }), "no: the authenticator data is for another passkey");
  check(`${kind}: a new passkey with another identifier`, made({ id: randomBytes(32) }), "no: the authenticator data is for another passkey");
  check(`${kind}: a new passkey with a shorter identifier`, made({ id: Buffer.alloc(0) }), "no: the authenticator data is for another passkey");
  check(`${kind}: a new passkey for another algorithm`, made({ algorithm: -37 }), "no: the key isn't of a requested type");
  const key = Buffer.from(mine.key, "base64url"), unusable = "no: the key isn't of a requested type";
  check(`${kind}: a new passkey with an invalid key`, made({ key: randomBytes(key.length) }), unusable);
  check(`${kind}: one without the last byte`, made({ key: key.subarray(0, -1) }), unusable);
  check(`${kind}: one with another byte`, made({ key: Buffer.concat([key, Buffer.alloc(1)]) }), unusable);
  check(`${kind}: one with a bit changed, for every byte before its numbers`, String(Array.from({ length: frames[kind] }, (_, at) => {
    const wrong = Buffer.from(key);
    wrong[at] ^= 1 << at % 8;
    return made({ key: wrong });
  }).filter((said) => said !== unusable).length), "0");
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
check("P-384, which wasn't requested", ask("made", here, device("P-256", here).make(challenge, {
  key: generateKeyPairSync("ec", { namedCurve: "P-384" }).publicKey.export({ type: "spki", format: "der" }),
})), "no: the key isn't of a requested type");
{
  const mine = device("P-256", here), off = Buffer.from(mine.key, "base64url");
  off[90] ^= 1;
  check("a point that isn't on the curve", ask("made", here, mine.make(challenge, { key: off })), "no: the key isn't of a requested type");
}
for (const [size, expected] of [[1024, "no: the key isn't of a requested type"], [3072, /^\S+ MIIBojAN/]]) {
  const key = generateKeyPairSync("rsa", { modulusLength: size }).publicKey.export({ type: "spki", format: "der" });
  check(`an RSA key with ${size} bits`, ask("made", here, device("RSA", here).make(challenge, { key })), expected);
}
check("an RSA key with a slow verification", ask("made", here, device("RSA", here).make(challenge, {
  key: createPublicKey({ key: { kty: "RSA", n: text(Buffer.alloc(2048, 255)), e: "AQAB" }, format: "jwk" }).export({ type: "spki", format: "der" }),
})), "no: the key isn't of a requested type");
check("no JSON", ask("made", here, "passkey"), "no: the response isn't JSON");
check("a list", ask("shown", here, "", "[]"), "no: there's no rawId");
{
  const at = "http://localhost:4000", mine = device("P-256", at);
  check("on localhost", ask("shown", at, mine.key, mine.show(challenge)), `${mine.id} ${mine.person} 0 ${challenge}`);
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
  check(`easy to guess: ${chosen}`, weakness(chosen), "This password is easy to guess. Choose another one.");
for (const chosen of ["Vera Rubin Vera 1", "vera.rubin@lunch.example", "RubinVera12.7.28!"])
  check(`about the person: ${chosen}`, weakness(chosen), "This password is mostly your name or address, which is easy to guess. Choose another one.");

{
  const chosen = "correct horse battery stable", hash = ask("hashed", chosen);
  check("a hash contains the parameters", hash, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[\w+/]{22}\$[\w+/]{43}$/);
  check("each hash has a different salt", String(ask("hashed", chosen) === hash), "false");
  check("the password", ask("fits", hash, chosen), "yes");
  for (const other of ["", "correct horse battery stabl", "correct horse battery stable ", "Correct horse battery stable"])
    check(`another password: ${other}`, ask("fits", hash, other), "no");
  check("no hash", ask("fits", "?", chosen), /^no: libargon2 failed with the code -\d+$/);
  // From src/test.c in the reference implementation
  check("a known hash", ask("fits", "$argon2id$v=19$m=65536,t=2,p=1$c29tZXNhbHQ$CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc", "password"), "yes");
}

console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
