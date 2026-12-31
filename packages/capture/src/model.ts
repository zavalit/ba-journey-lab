/** Values a reviewed capture is made of. Nothing here can carry a recorded response value. */

export type Shape =
  | Readonly<{ kind: "string" | "number" | "boolean" | "null" | "unknown" }>
  | Readonly<{ kind: "array"; items: Shape }>
  | Readonly<{ kind: "object"; fields: Readonly<Record<string, Field>> }>
  | Readonly<{ kind: "union"; of: readonly Shape[] }>;

export type Field = Readonly<{ shape: Shape; optional: boolean }>;

export type Asset = Readonly<{
  /** Original address without its query. */
  url: string;
  /** Location inside the capture directory. */
  path: string;
  sha256: string;
  bytes: number;
  mimeType: string;
  status: number;
  headers: Readonly<Record<string, string>>;
  /** Whether the stored bytes have the length the browser reported for the original. */
  sizeMatchesOriginal: boolean;
  /** The request it answers. Without it, the address answers every GET, whatever the query. */
  request?: Readonly<{ method: string; query: Query }>;
}>;

/** The query of a request in its order. `null` stands for a value that may not be written, and fits any. */
export type Query = readonly (readonly [name: string, value: string | null])[];

export type Endpoint = Readonly<{
  method: string;
  /** Origin and path. Identifiers are replaced by `{id}`. */
  url: string;
  queryKeys: readonly string[];
  status: number;
  mimeType: string;
  response: Shape | null;
  /** Field paths whose name looked like data and was replaced by `<dynamic>`. */
  reviewKeys: readonly string[];
}>;

export type Excluded = Readonly<{ url: string; method: string; reason: ExclusionReason }>;
export type ExclusionReason =
  | "preflight"
  | "missing-body"
  | "not-successful"
  | "host-not-allowed"
  | "duplicate"
  | "conflicting-duplicate";

export type Manifest = Readonly<{
  schema: "ba-lab/capture@1";
  id: string;
  origin: "reviewed-capture" | "project-sample";
  source: Readonly<{
    page: string;
    capturedOn: string;
    environment: Readonly<{ chrome: string | null; platform: string | null; language: string | null }>;
  }>;
  allowedHosts: readonly string[];
  assets: readonly Asset[];
  endpoints: readonly Endpoint[];
  excluded: readonly Excluded[];
}>;

export class CaptureError extends Error {
  override name = "CaptureError";
}
