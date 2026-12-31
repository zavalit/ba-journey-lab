import { CaptureError } from "@ba-lab/capture";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { captureOf, hasCapture, type Experience } from "./experience.ts";
import { openPort } from "./isolation.ts";
import { serveOrigin, type Origin } from "./origin.ts";
import { decide, unanswered } from "./routing.ts";

/**
 * What Mesh expects of a component with the role `preparation`, as far as it is used here. Mesh is not published, so its
 * types cannot be imported.
 */
type Outcome<R> = Readonly<{ kind: "not-provided"; error: Error }> | Readonly<{ kind: "provided"; result: R; releaseErrors: readonly Error[] }>;
type Request = Readonly<{ artifacts: Readonly<{ path: string }> }>;
type Application = Pick<Origin, "url" | "proxy">;

const asError = (cause: unknown): Error => (cause instanceof Error ? cause : new Error(String(cause), { cause }));

function textOf(option: string, value: unknown): string {
  if (typeof value !== "string" || !value) throw new Error(`${option} must be a text`);
  return value;
}

/** A schema next to its data is how Mesh recognizes a data product. */
const schema = {
  $schema: "http://json-schema.org/draft-07/schema#",
  $id: "ba-lab/unanswered-requests/v1",
  description: "Requests of all sessions that found no local answer. Each is listed once.",
  type: "array",
  items: {
    type: "object",
    required: ["outcome", "method", "url"],
    additionalProperties: false,
    properties: { outcome: { enum: ["boundary", "no-local-answer", "websocket"] }, method: { type: "string" }, url: { type: "string" } },
  },
};

function publish(directory: string, origin: Origin): void {
  const file = path.join(directory, "unanswered-requests.json");
  writeFileSync(file, JSON.stringify(unanswered(origin.traffic), null, 2) + "\n", { flag: "wx" });
  writeFileSync(`${file}.schema.json`, JSON.stringify(schema, null, 2) + "\n", { flag: "wx" });
}

/**
 * Lets Mesh test an experience with a browser of its own. Provides `{ url, proxy }` for the client
 * `@ux-app-patterns/executor-playwright/url`. A suite may choose another `fixture` and another `startUrl`.
 */
export const preparationOf = (experience: Experience) => ({
  role: "preparation" as const,
  create({ options }: Readonly<{ options: Readonly<Record<string, unknown>> }>) {
    const { fixture = experience.defaultFixture, startUrl = experience.startUrl, ...others } = options;
    const unknown = Object.keys(others);
    if (unknown.length) throw new Error(`Unknown option of ${experience.id}: ${unknown.join(", ")}`);
    const name = textOf("fixture", fixture);
    const create = Object.hasOwn(experience.fixtures, name) ? experience.fixtures[name] : undefined;
    if (!create) throw new Error(`Unknown fixture ${name}. Available: ${Object.keys(experience.fixtures).join(", ")}`);
    const start = textOf("startUrl", startUrl);
    if (!URL.canParse(start)) throw new Error(`startUrl is not an address: ${start}`);

    const serve = async (): Promise<Origin> => {
      if (!hasCapture(experience)) throw new CaptureError(`${experience.title}: no capture on this machine. ${experience.request}`);
      const capture = captureOf(experience);
      if (decide(capture, create().routes, { method: "GET", url: new URL(start), body: null }, true).kind === "blocked")
        throw new CaptureError(`The capture holds no page at ${start}`);
      return serveOrigin({ startUrl: start }, capture, create, openPort());
    };
    return async <R>({ artifacts }: Request, use: (application: Application) => Promise<R>): Promise<Outcome<R>> => {
      let origin: Origin;
      try {
        origin = await serve();
      } catch (cause) {
        return { kind: "not-provided", error: asError(cause) };
      }
      const releaseErrors: Error[] = [];
      const release = async (step: () => void | Promise<void>) => {
        try {
          await step();
        } catch (cause) {
          releaseErrors.push(asError(cause));
        }
      };
      let result: R;
      try {
        result = await use({ url: origin.url, proxy: origin.proxy });
      } finally {
        await release(() => origin.close());
        await release(() => publish(artifacts.path, origin));
      }
      return { kind: "provided", result, releaseErrors };
    };
  },
});
