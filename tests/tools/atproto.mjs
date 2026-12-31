// A simulated atproto network on https://localhost: a DNS service, the directory for DIDs, and a
// server with accounts, on which people sign in. Requests are checked as in the specification:
// https://atproto.com/specs/oauth
import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:https";

const text = (bytes) => Buffer.from(bytes).toString("base64url");
const digest = (value) => text(createHash("sha256").update(value).digest());

/** A key and a certificate for localhost, signed by a new authority, in this folder. */
function certificates(folder) {
  const openssl = (...words) => {
    const { status, stderr } = spawnSync("openssl", words, { cwd: folder, encoding: "utf8" });
    if (status !== 0) throw new Error(stderr);
  };
  const key = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes"];
  const authority = (name) => openssl("req", "-x509", ...key, "-keyout", `${name}.key`, "-out", `${name}.pem`, "-days", "2", "-subj", `/CN=${name}`,
    "-addext", "basicConstraints=critical,CA:TRUE");
  authority("trusted");
  authority("unknown");
  openssl("req", "-x509", ...key, "-CA", "trusted.pem", "-CAkey", "trusted.key", "-keyout", "server.key", "-out", "server.pem", "-days", "2",
    "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-addext", "basicConstraints=critical,CA:FALSE");
  return { key: readFileSync(`${folder}/server.key`), cert: readFileSync(`${folder}/server.pem`) };
}

/**
 * Start the network. `people` is an object with a DID for each handle. Tests change its behaviour
 * in `wrong`: a function there receives a normal response and returns another one, and is called
 * by the last part of the path, such as `token`. `problems` is a list of all mistakes in requests.
 */
export async function atproto(folder, people) {
  const wrong = {}, problems = [], pushed = new Map(), codes = new Map(), tokens = new Map(), used = new Set();
  let count = 0, nonce = text(randomBytes(9)), origin;
  const mistake = (what) => (problems.push(what), { status: 400, json: { error: "invalid_request", error_description: what } });

  /** Check the signature of a request. The result is the ID of the key, or a response. */
  function signer(request, path) {
    const [above, claims, seal] = (request.headers.dpop ?? "").split(".");
    if (!seal) return mistake("there's no DPoP");
    const { typ, alg, jwk } = JSON.parse(Buffer.from(above, "base64url"));
    const { jti, htm, htu, iat, nonce: given } = JSON.parse(Buffer.from(claims, "base64url"));
    if (typ !== "dpop+jwt" || alg !== "ES256" || jwk.d) return mistake("the header of the DPoP is wrong");
    const key = createPublicKey({ key: jwk, format: "jwk" });
    if (!verify("sha256", Buffer.from(`${above}.${claims}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(seal, "base64url"))) return mistake("the DPoP isn't signed by its key");
    if (htm !== "POST" || htu !== origin + path || Math.abs(Date.now() / 1000 - iat) > 60) return mistake("the DPoP is for another request");
    if (used.has(jti)) return mistake("the DPoP was used before");
    used.add(jti);
    if (given !== nonce) return { status: 400, json: { error: "use_dpop_nonce" } };
    return digest(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y }));
  }

  function answer(request, url, form) {
    const { pathname: path, searchParams: asked } = url;
    const did = decodeURIComponent(path.slice(5)), handle = Object.keys(people).find((one) => people[one] === did);
    if (path === "/dns") {
      const found = people[asked.get("name").replace("_atproto.", "")];
      return { json: { Status: 0, Answer: found ? [{ name: asked.get("name"), type: 16, data: `"did=${found}"` }] : undefined } };
    }
    if (path.startsWith("/plc/")) return handle ? {
      json: {
        id: did, alsoKnownAs: [`at://${handle}`],
        service: [{ id: "#other", type: "Other", serviceEndpoint: "https://example.org" }, { id: "#atproto_pds", type: "AtprotoPersonalDataServer", serviceEndpoint: origin }],
      },
    } : { status: 404, json: {} };
    if (path === "/.well-known/oauth-protected-resource") return { json: { resource: origin, authorization_servers: [origin] } };
    if (path === "/.well-known/oauth-authorization-server") return {
      json: {
        issuer: origin, authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, pushed_authorization_request_endpoint: `${origin}/par`,
        revocation_endpoint: `${origin}/revoke`,
        response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none", "private_key_jwt"], scopes_supported: ["atproto", "transition:generic"], dpop_signing_alg_values_supported: ["ES256"],
        authorization_response_iss_parameter_supported: true, require_pushed_authorization_requests: true, client_id_metadata_document_supported: true,
      },
    };
    if (path === "/par") {
      const key = signer(request, path);
      if (typeof key !== "string") return key;
      const client = form.get("client_id"), back = form.get("redirect_uri");
      const local = new URL(client).origin === "http://localhost" && new URL(client).searchParams;
      if (local ? local.get("redirect_uri") !== back || local.get("scope") !== "atproto" || !/^http:\/\/127\.0\.0\.1[:/]/.test(back) : new URL(client).origin !== new URL(back).origin) return mistake("the client isn't valid");
      if (form.get("response_type") !== "code" || form.get("scope") !== "atproto" || form.get("code_challenge_method") !== "S256") return mistake("the form isn't complete");
      if (form.get("state").length < 40 || form.get("code_challenge").length !== 43) return mistake("the random values are too short");
      const name = `urn:ietf:params:oauth:request_uri:${++count}`;
      pushed.set(name, { ...Object.fromEntries(form), key });
      return { status: 201, json: { request_uri: name, expires_in: 60 } };
    }
    if (path === "/token") {
      const key = signer(request, path), known = codes.get(form.get("code"));
      if (typeof key !== "string") return key;
      codes.delete(form.get("code"));
      if (!known) return mistake("the code isn't valid");
      if (known.key !== key) return mistake("the key is another one");
      if (known.client_id !== form.get("client_id") || known.redirect_uri !== form.get("redirect_uri") || form.get("grant_type") !== "authorization_code") return mistake("the request for a token is wrong");
      if (known.code_challenge !== digest(form.get("code_verifier"))) return mistake("the verifier is wrong");
      const access = text(randomBytes(9)), refresh = text(randomBytes(9)), given = { access_token: access, token_type: "DPoP", expires_in: 300, sub: known.did, scope: "atproto" };
      tokens.set(access, { ...known, all: [access] });
      // Other applications don't have the grant type for this in their metadata.
      if (new URL(known.client_id).origin === "http://localhost") {
        tokens.set(refresh, { ...known, all: [access, refresh] });
        given.refresh_token = refresh;
      }
      return { json: given };
    }
    if (path === "/revoke") {
      const key = signer(request, path), known = tokens.get(form.get("token"));
      if (typeof key !== "string") return key;
      if (!known) return mistake("the token isn't valid");
      if (known.key !== key || known.client_id !== form.get("client_id")) return mistake("the token belongs to another application");
      for (const token of known.all) tokens.delete(token);
      return { json: {} };
    }
    return { status: 404, json: {} };
  }

  const server = createServer(certificates(folder), async (request, response) => {
    let body = "";
    for await (const data of request.setEncoding("utf8")) body += data;
    const url = new URL(request.url, origin), name = url.pathname.split("/").pop();
    const usual = { status: 200, headers: {}, ...answer(request, url, new URLSearchParams(body)) };
    if (["par", "token", "revoke"].includes(name)) usual.headers["DPoP-Nonce"] = nonce;
    const { status, headers, json, wait = 0 } = wrong[url.pathname.startsWith("/plc/") ? "plc" : name]?.(usual) ?? usual;
    setTimeout(() => response.writeHead(status, { "Content-Type": "application/json", ...headers }).end(JSON.stringify(json)), wait);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  origin = `https://localhost:${server.address().port}`;

  return {
    origin, wrong, problems,
    /** The tokens that haven't been revoked yet. */
    tokens,
    /** The file with the authority that has signed the certificate, and one with another. */
    trusted: `${folder}/trusted.pem`, unknown: `${folder}/unknown.pem`,
    /** From now on, another value is required in signatures. */
    renew: () => (nonce = text(randomBytes(9))),
    /**
     * Somebody opens the address for signing in, and signs in as `did`, or the person who was asked
     * for. The result is the address to which the browser is redirected.
     */
    signIn(address, { did, error } = {}) {
      const asked = new URL(address), found = pushed.get(asked.searchParams.get("request_uri"));
      if (asked.origin + asked.pathname !== `${origin}/authorize` || found?.client_id !== asked.searchParams.get("client_id")) throw new Error(`a wrong address: ${address}`);
      pushed.delete(asked.searchParams.get("request_uri"));
      const back = new URL(found.redirect_uri), code = text(randomBytes(9));
      codes.set(code, { ...found, did: did ?? people[found.login_hint] });
      for (const [name, value] of Object.entries({ iss: origin, state: found.state, ...(error ? { error } : { code }) })) back.searchParams.set(name, value);
      return back;
    },
    stop: () => (server.closeAllConnections(), server.close()),
  };
}
