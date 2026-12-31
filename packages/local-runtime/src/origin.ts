import type { Capture } from "@ba-lab/capture";
import { CaptureError } from "@ba-lab/capture";
import type { Fixture, Seed } from "@ba-lab/fixtures";
import { execFile } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import http from "node:http";
import https from "node:https";
import type { Socket } from "node:net";
import { promisify } from "node:util";
import type { Experience } from "./experience.ts";
import { assertIsolated } from "./isolation.ts";
import { replayOf } from "./replay.ts";
import { allowing, apiResponse, decide, describe, seedPath, type Traffic } from "./routing.ts";

/** Serves an experience to a browser that somebody else starts. */
export type Origin = Readonly<{
  /** Where every browser session has to begin. It resets the fixture, signs in and goes on to the start address. */
  url: string;
  /** Answers at the original addresses and passes nothing on. `publicKey` is the SHA-256 digest of its key. */
  proxy: Readonly<{ server: string; publicKey: string }>;
  /** Every request of all sessions and where it ended. */
  traffic: readonly Traffic[];
  /** Rejects if a request could not be answered because of a fault here. */
  close(): Promise<void>;
}>;

/** Writes the page that somebody sees instead of one that was not captured. */
export type Explain = (address: URL) => string;

/** One page of the way in. It writes what belongs to its origin. */
export type Stop = Readonly<{ url: string; sessionStorage: Readonly<Record<string, string>>; cookies: readonly string[] }>;

/** A leading dot includes the subdomains, as in the cookies of a browser. */
const accepts = (host: string, domain: string): boolean => (domain.startsWith(".") ? `.${host}`.endsWith(domain) : host === domain);

/** The way in: one stop for each origin with a session. Each cookie is set by the first stop whose host may set it. */
export function stopsOf(seed: Seed | null, startUrl: string): readonly Stop[] {
  const storage = seed?.storage.length ? seed.storage : [{ origin: new URL(startUrl).origin, sessionStorage: {} }];
  const owned = (seed?.cookies ?? []).map((cookie) => {
    const owner = storage.findIndex(({ origin }) => accepts(new URL(origin).hostname, cookie.domain));
    if (owner < 0) throw new CaptureError(`No origin of the fixture may set the cookie ${cookie.name} for ${cookie.domain}`);
    return { owner, cookie };
  });
  return storage.map(({ origin, sessionStorage }, i) => ({
    url: origin + seedPath,
    sessionStorage,
    cookies: owned
      .filter(({ owner }) => owner === i)
      .map(({ cookie: { name, value, domain, path } }) => `${name}=${value}; Path=${path}; SameSite=Lax${domain.startsWith(".") ? `; Domain=${domain}` : ""}`),
  }));
}

/** Replacing the address leaves no trace of the stop in the history. */
const stopPage = ({ sessionStorage }: Stop, next: string): string => {
  const literal = (value: unknown) => JSON.stringify(value).replaceAll("<", "\\u003c");
  return `<!doctype html><script>for (const [k, v] of Object.entries(${literal(sessionStorage)})) sessionStorage.setItem(k, v); location.replace(${literal(next)});</script>`;
};

type Identity = Readonly<{ key: string; cert: string; publicKey: string }>;

/** A key of this run only. No browser trusts its certificate, except a session that is told the digest of the key. */
async function newIdentity(): Promise<Identity> {
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const key = String(pair.privateKey.export({ type: "pkcs8", format: "pem" }));
  const signing = promisify(execFile)("openssl", ["req", "-x509", "-key", "/dev/stdin", "-subj", "/CN=ba-lab.invalid", "-days", "1"]);
  signing.child.stdin?.end(key);
  const { stdout: cert } = await signing;
  return { key, cert, publicKey: createHash("sha256").update(pair.publicKey.export({ type: "spki", format: "der" })).digest("base64") };
}

async function textOf(request: http.IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return chunks.length ? Buffer.concat(chunks).toString() : null;
}

/** A header that was sent several times is captured as one text with line breaks. One that Node refuses to send is left out. */
function sendable(headers: Readonly<Record<string, string>>): http.OutgoingHttpHeaders {
  const isValid = (name: string, value: string): boolean => {
    try { http.validateHeaderValue(name, value); return true; } catch { return false; }
  };
  return Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, value.split("\n")] as const).filter(([name, lines]) => lines.every((line) => isValid(name, line))));
}

/** A browser says what it wants a document for, but only at secure addresses. */
const isDocumentNavigation = ({ headers }: http.IncomingMessage, url: URL): boolean =>
  url.protocol === "https:" ? headers["sec-fetch-dest"] === "document" : (headers.accept ?? "").startsWith("text/html");

/**
 * Answers every request from the capture or the fixture, like `openSession`, but to a browser that connects through `port`.
 * All sessions share the fixture, and each one resets it when it begins, so they have to follow one another.
 * Opening a page that was not captured leaves the current one in place, unless `explain` writes one for it.
 */
export async function serveOrigin(experience: Pick<Experience, "startUrl">, capture: Capture, create: () => Fixture, port: number, explain?: Explain): Promise<Origin> {
  await assertIsolated();
  const begin = () => {
    const fixture = create();
    return { fixture, replay: replayOf(capture), stops: stopsOf(fixture.seed?.(Date.now()) ?? null, experience.startUrl) };
  };
  let current = begin();
  const entry = current.stops[0]!.url;
  const traffic: Traffic[] = [];
  const failures: unknown[] = [];
  const note = (outcome: Traffic["outcome"], method: string, url: URL, type: string) => traffic.push({ outcome, method, url: describe(url), type });

  const answer = async (request: http.IncomingMessage, response: http.ServerResponse, url: URL): Promise<void> => {
    const { method = "GET", headers } = request;
    if (url.href === entry) current = begin();
    const stop = current.stops.findIndex((s) => s.url === url.href);
    if (stop >= 0) {
      const { [stop]: here, [stop + 1]: next } = current.stops;
      // The start address must not learn where the browser was before.
      response.writeHead(200, { "content-type": "text/html", "cache-control": "no-store", "referrer-policy": "no-referrer", "set-cookie": [...here!.cookies] });
      response.end(stopPage(here!, next?.url ?? experience.startUrl));
      return;
    }
    // Playwright answers this question of the browser unasked. The request that follows is the one that counts.
    const wanted = headers["access-control-request-method"];
    if (method === "OPTIONS" && wanted) {
      const wantedHeaders = headers["access-control-request-headers"];
      response.writeHead(204, { ...allowing(headers.origin), "access-control-allow-methods": wanted, ...(wantedHeaders && { "access-control-allow-headers": wantedHeaders }) }).end();
      return;
    }
    const type = String(headers["sec-fetch-dest"] ?? "unknown");
    // The lab's own sessions block service workers, so none is installed here either.
    if (type === "serviceworker") {
      note("no-local-answer", method, url, type);
      request.socket.destroy();
      return;
    }
    const navigation = isDocumentNavigation(request, url);
    const decision = decide(current.replay, current.fixture.routes, { method, url, body: await textOf(request) }, navigation);
    note(decision.kind === "blocked" ? decision.reason : decision.kind, method, url, type);
    switch (decision.kind) {
      case "asset":
        response.writeHead(decision.asset.status, { ...allowing(headers.origin), ...sendable(decision.asset.headers) }).end(capture.read(decision.asset));
        return;
      case "api": {
        const { status, headers: own, body } = apiResponse(decision.answer, headers.origin);
        response.writeHead(status, own).end(body);
        return;
      }
      case "blocked":
        // Status 205 leaves the current document in place and ends the navigation, like an aborted one. After 204 the document stays
        // too, but Playwright goes on waiting for a new one. Anything else fails as a broken connection.
        if (navigation && explain) response.writeHead(404, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(explain(url));
        else if (navigation) response.writeHead(205).end();
        else request.socket.destroy();
    }
  };
  const listener = (addressOf: (request: http.IncomingMessage) => string): http.RequestListener => (request, response) => {
    answer(request, response, new URL(addressOf(request))).catch((cause: unknown) => {
      // A browser that is closed takes its requests with it. Anything else is a fault of the lab.
      if (!request.socket.destroyed) failures.push(cause);
      request.socket.destroy();
    });
  };
  const refuseSocket = (scheme: string) => (request: http.IncomingMessage, socket: { destroy(): unknown }) => {
    note("websocket", "GET", new URL(`${scheme}://${request.headers.host}${request.url}`), "websocket");
    socket.destroy();
  };

  const { publicKey, ...identity } = await newIdentity();
  // It listens nowhere. The proxy hands it the connections that a browser opens to an https address.
  const site = https.createServer(identity, listener(({ headers, url }) => `https://${headers.host}${url}`));
  site.on("upgrade", refuseSocket("wss"));
  // To a proxy, a browser states the whole address of a page without https.
  const proxy = http.createServer(listener(({ url }) => url!));
  const tunnels = new Set<Socket>();
  proxy.on("connect", (request, socket: Socket) => {
    tunnels.add(socket);
    socket.on("close", () => tunnels.delete(socket));
    // A browser may end a connection at any time.
    socket.on("error", () => socket.destroy());
    if (request.url!.endsWith(":80")) {
      // Only WebSockets without encryption ask for a tunnel to this port.
      note("websocket", "GET", new URL(`ws://${request.url}`), "websocket");
      socket.destroy();
      return;
    }
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    site.emit("connection", socket);
  });
  await new Promise<void>((resolve, reject) => proxy.once("error", reject).listen(port, "127.0.0.1", resolve));
  return {
    url: entry,
    proxy: { server: `http://127.0.0.1:${port}`, publicKey },
    traffic,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        proxy.close((error) => (error ? reject(error) : resolve()));
        proxy.closeAllConnections();
        for (const socket of tunnels) socket.destroy();
      });
      if (failures.length) throw new AggregateError(failures, `${failures.length} requests failed inside the lab, first: ${String(failures[0])}`);
    },
  };
}
