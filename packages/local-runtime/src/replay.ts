import type { Asset, Capture, Query } from "@ba-lab/capture";
import type { ApiRequest } from "@ba-lab/fixtures";

/** What was captured for a request. Asking counts as a request, so ask once for each. */
export type Replay = (request: Pick<ApiRequest, "method" | "url">) => Asset | undefined;

const byName = (query: Query): Query => [...query].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

/** Whether a query is the recorded one. The order of different names does not matter, and a value that was not written fits any. */
export function fits(actual: URLSearchParams, recorded: Query): boolean {
  const [a, b] = [byName([...actual]), byName(recorded)];
  return a.length === b.length && a.every(([name, value], i) => b[i]![0] === name && (b[i]![1] === null || b[i]![1] === value));
}

const placeholders = ({ request }: Asset): number => request?.query.filter(([, value]) => value === null).length ?? 0;

/**
 * Answers for one session. Where a site answered the same request differently over time, the n-th request gets the n-th answer and
 * every later one the last.
 */
export function replayOf({ manifest: { assets } }: Pick<Capture, "manifest">): Replay {
  const asked = new Map<string, number>();
  return ({ method, url }) => {
    const address = url.origin + url.pathname;
    const here = assets.filter((a) => a.url === address);
    const candidates = here.filter((a) => a.request && a.request.method === method && fits(url.searchParams, a.request.query));
    if (candidates.length === 0) return method === "GET" ? here.find((a) => !a.request) : undefined;
    const fewest = Math.min(...candidates.map(placeholders));
    const of = (a: Asset) => JSON.stringify(a.request);
    const chosen = of(candidates.find((a) => placeholders(a) === fewest)!);
    const answers = candidates.filter((a) => of(a) === chosen);
    const key = `${address} ${chosen}`;
    const count = asked.get(key) ?? 0;
    asked.set(key, count + 1);
    return answers[Math.min(count, answers.length - 1)];
  };
}
