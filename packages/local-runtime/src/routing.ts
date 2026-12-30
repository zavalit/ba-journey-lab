import type { Asset, Capture } from "@ba-lab/capture";
import { maskPath } from "@ba-lab/capture";
import { answerFor, type ApiAnswer, type ApiRequest, type Route } from "@ba-lab/fixtures";

export type Decision =
  | Readonly<{ kind: "asset"; asset: Asset }>
  | Readonly<{ kind: "api"; answer: ApiAnswer }>
  | Readonly<{ kind: "blocked"; reason: "boundary" | "no-local-answer" }>;

/** Where a request ends. Every request ends inside this process: there is no fourth outcome. */
export function decide(capture: Capture, routes: readonly Route[], request: ApiRequest, isNavigation: boolean): Decision {
  const address = request.url.origin + request.url.pathname;
  const asset = request.method === "GET" ? capture.manifest.assets.find((a) => a.url === address) : undefined;
  if (asset) return { kind: "asset", asset };
  const answer = answerFor(routes, request);
  if (answer) return { kind: "api", answer };
  return { kind: "blocked", reason: isNavigation ? "boundary" : "no-local-answer" };
}

/** A request as it may appear in a report. */
export const describe = (url: URL): string => {
  const keys = [...new Set(url.searchParams.keys())];
  return url.origin + maskPath(url.pathname) + (keys.length ? `?${keys.join("&")}` : "");
};
