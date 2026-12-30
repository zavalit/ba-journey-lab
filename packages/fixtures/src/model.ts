export type ApiRequest = Readonly<{ method: string; url: URL; body: string | null }>;
export type ApiAnswer = Readonly<{ status: number; body?: unknown; contentType?: string }>;

/** One local answer. `url` uses the capture's form, with `{id}` for identifiers. */
export type Route = Readonly<{
  method: string;
  url: string;
  /** Query keys that tell two uses of the same address apart. */
  queryKeys?: readonly string[];
  /** A function where the answer depends on what was saved before. Without a result the request has no local answer. */
  answer: ApiAnswer | ((request: ApiRequest) => ApiAnswer | undefined);
}>;

/** Browser state that exists before the first document loads. */
export type Seed = Readonly<{
  /** One item per origin, because each application keeps a session of its own. */
  storage: readonly Readonly<{ origin: string; sessionStorage: Readonly<Record<string, string>> }>[];
  cookies: readonly Readonly<{ name: string; value: string; domain: string; path: string }>[];
}>;

/** A complete starting condition. Each call that creates one returns independent data. */
export type Fixture = Readonly<{
  name: string;
  condition: string;
  seed: ((now: number) => Seed) | null;
  routes: readonly Route[];
}>;

export type FixtureSet = Readonly<Record<string, () => Fixture>>;

const pattern = (template: string): RegExp =>
  new RegExp(`^${template.split("{id}").map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[^/]+")}$`);

export function answerFor(routes: readonly Route[], request: ApiRequest): ApiAnswer | undefined {
  const address = request.url.origin + request.url.pathname;
  const answer = routes.find(
    (r) => r.method === request.method && pattern(r.url).test(address) && (r.queryKeys ?? []).every((k) => request.url.searchParams.has(k)),
  )?.answer;
  return typeof answer === "function" ? answer(request) : answer;
}
