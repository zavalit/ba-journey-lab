import type { HarEntry } from "@ba-lab/capture";
import type { Recording } from "./intake.ts";

/** The recording in the form that `sanitize` reads, as if it came from a HAR. */
export const toHarEntries = ({ resources }: Recording): readonly HarEntry[] =>
  resources.map(({ resource: { startedAtMs, request, response, size }, body }) => ({
    startedDateTime: new Date(startedAtMs).toISOString(),
    method: request.method, url: new URL(request.url), requestHeaders: new Map(Object.entries(request.headers)), requestBody: request.body,
    status: response?.status ?? 0, responseHeaders: new Map(Object.entries(response?.headers ?? {})),
    mimeType: (response?.mimeType ?? "").split(";")[0]!.trim().toLowerCase(), size, body,
  }));
