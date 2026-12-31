import type { Asset, Capture } from "@ba-lab/capture";
import { maskPath } from "@ba-lab/capture";
import { answerFor, type ApiAnswer, type ApiRequest, type Route } from "@ba-lab/fixtures";
import { replayOf, type Replay } from "./replay.ts";

/** Local addresses that write a signed-in state before the original page exists. */
export const seedPath = "/__ba-lab-seed";

/** One request and where it ended. */
export type Traffic = Readonly<{ outcome: "asset" | "api" | "boundary" | "no-local-answer" | "websocket"; method: string; url: string; type: string }>;

/** The requests that found no local answer, each once. */
export const unanswered = (traffic: readonly Traffic[]): readonly Pick<Traffic, "outcome" | "method" | "url">[] => {
  const open = traffic.filter((t) => t.outcome !== "asset" && t.outcome !== "api").map(({ outcome, method, url }) => ({ outcome, method, url }));
  return [...new Map(open.map((t) => [`${t.outcome} ${t.method} ${t.url}`, t])).values()];
};

export type Decision =
  | Readonly<{ kind: "asset"; asset: Asset }>
  | Readonly<{ kind: "api"; answer: ApiAnswer }>
  | Readonly<{ kind: "blocked"; reason: "boundary" | "no-local-answer" }>;

/**
 * Where a request ends. Every request ends inside this process: there is no fourth outcome.
 * A capture in place of its replay answers as at the beginning of a session.
 */
export function decide(source: Capture | Replay, routes: readonly Route[], request: ApiRequest, isNavigation: boolean): Decision {
  const asset = (typeof source === "function" ? source : replayOf(source))(request);
  if (asset) return { kind: "asset", asset };
  const answer = answerFor(routes, request);
  if (answer) return { kind: "api", answer };
  return { kind: "blocked", reason: isNavigation ? "boundary" : "no-local-answer" };
}

/** Lets a page use an answer of another origin. */
export const allowing = (origin: string | undefined): Readonly<Record<string, string>> =>
  origin ? { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" } : {};

export const apiResponse = ({ status, body, contentType }: ApiAnswer, origin: string | undefined) => ({
  status,
  headers: { ...allowing(origin), ...(body === undefined ? {} : { "content-type": contentType ?? "application/json" }) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

/** A request as it may appear in a report. */
export const describe = (url: URL): string => {
  const keys = [...new Set(url.searchParams.keys())];
  return url.origin + maskPath(url.pathname) + (keys.length ? `?${keys.join("&")}` : "");
};
