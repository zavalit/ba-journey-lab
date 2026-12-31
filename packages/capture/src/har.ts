import { CaptureError } from "./model.ts";

/** The part of a HAR this workspace reads. Everything else is ignored. */
export type HarEntry = Readonly<{
  startedDateTime: string;
  method: string;
  url: URL;
  requestHeaders: ReadonlyMap<string, string>;
  requestBody: string | null;
  status: number;
  responseHeaders: ReadonlyMap<string, string>;
  mimeType: string;
  size: number;
  body: Buffer | null;
}>;

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

function at<T>(value: unknown, where: string, test: (v: unknown) => v is T): T {
  if (!test(value)) throw new CaptureError(`Malformed HAR: ${where}`);
  return value;
}
const isString = (v: unknown): v is string => typeof v === "string";
const isNumber = (v: unknown): v is number => typeof v === "number";

function headers(value: unknown, where: string): ReadonlyMap<string, string> {
  const result = new Map<string, string>();
  at(value, where, Array.isArray).forEach((h, i) => {
    const o = at(h, `${where}[${i}]`, isObject);
    const name = at(o["name"], `${where}[${i}].name`, isString).toLowerCase();
    const text = at(o["value"], `${where}[${i}].value`, isString);
    // Each cookie comes in a header of its own.
    result.set(name, name === "set-cookie" && result.has(name) ? `${result.get(name)}\n${text}` : text);
  });
  return result;
}

/** Decodes a HAR. Errors name the position in the file and never quote its content. */
export function decodeHar(text: string): readonly HarEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    // The parser's own message quotes the input, which may be sensitive.
    throw new CaptureError("Malformed HAR: not valid JSON (the file may be truncated)");
  }
  const log = at(at(parsed, "root", isObject)["log"], "log", isObject);
  return at(log["entries"], "log.entries", Array.isArray).map((raw, i) => {
    const where = `log.entries[${i}]`;
    const entry = at(raw, where, isObject);
    const request = at(entry["request"], `${where}.request`, isObject);
    const response = at(entry["response"], `${where}.response`, isObject);
    const content = at(response["content"], `${where}.response.content`, isObject);
    const text = content["text"];
    let url: URL;
    try {
      url = new URL(at(request["url"], `${where}.request.url`, isString));
    } catch {
      throw new CaptureError(`Malformed HAR: ${where}.request.url`);
    }
    const post = request["postData"];
    return {
      startedDateTime: at(entry["startedDateTime"], `${where}.startedDateTime`, isString),
      method: at(request["method"], `${where}.request.method`, isString),
      url,
      requestHeaders: headers(request["headers"] ?? [], `${where}.request.headers`),
      requestBody: isObject(post) && isString(post["text"]) ? post["text"] : null,
      status: at(response["status"], `${where}.response.status`, isNumber),
      responseHeaders: headers(response["headers"] ?? [], `${where}.response.headers`),
      mimeType: (isString(content["mimeType"]) ? content["mimeType"] : "").split(";")[0]!.trim().toLowerCase(),
      size: isNumber(content["size"]) ? content["size"] : -1,
      body: isString(text) && text !== "" ? Buffer.from(text, content["encoding"] === "base64" ? "base64" : "utf8") : null,
    };
  });
}
