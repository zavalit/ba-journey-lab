import { looksRandom } from "@ba-lab/capture";

/** A content as it is searched: one character for each byte, so that anything can be replaced without touching the rest. */
export type Bytes = string;
export type Charset = "utf8" | "latin1";
export const charsetOf = (contentType: string): Charset => (/charset\s*=\s*["']?(iso-8859-1|iso-8859-15|windows-1252|latin1)/i.test(contentType) ? "latin1" : "utf8");
export const bytesOf = (text: string, charset: Charset = "utf8"): Bytes => Buffer.from(text, charset).toString("latin1");
export const textOf = (bytes: Bytes, charset: Charset = "utf8"): string => Buffer.from(bytes, "latin1").toString(charset);

const escapes = (text: string): string => JSON.stringify(text).slice(1, -1);
const asciiOnly = (text: string): string => text.replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
/** The ways in which a page, a script, a data file or an address writes the same text. */
const writings: readonly ((text: string) => string)[] = [
  (t) => t, escapes, encodeURIComponent, (t) => encodeURIComponent(t).replaceAll("%20", "+"),
  (t) => asciiOnly(escapes(t)), (t) => escapes(t).replaceAll("/", "\\/"), (t) => asciiOnly(escapes(t)).replaceAll("/", "\\/"),
  (t) => t.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;"),
];
/** Keeps the look of a value and nothing of what it says. */
export const placeholder = (value: string): string => value.replace(/\p{N}/gu, "0").replace(/\p{L}/gu, "x");

/**
 * Where a word begins and ends. Bytes from 0x80 on belong to letters, except those of quotation marks, dashes and spaces that are
 * not plain ASCII. A word also begins after an escaped character, such as `%20`, `\n` or `\u00a0`.
 */
const { raw } = String;
const letters = { utf8: raw`A-Za-z0-9\x80-\xff`, latin1: raw`A-Za-z0-9\xc0-\xff` } as const;
const escaped = raw`(?<=%[0-9A-Fa-f]{2})|(?<=\\(?:[bfnrt]|u[0-9A-Fa-f]{4}))`;
const edges: Readonly<Record<Charset, readonly [start: string, end: string]>> = {
  utf8: [raw`(?:(?<![${letters.utf8}])|${escaped}|(?<=\xc2[\x80-\xbf])|(?<=\xe2[\x80-\xaf][\x80-\xbf]))`, raw`(?:(?![${letters.utf8}])|(?=\xc2[\x80-\xbf])|(?=\xe2[\x80-\xaf]))`],
  latin1: [raw`(?:(?<![${letters.latin1}])|${escaped})`, raw`(?![${letters.latin1}])`],
};

export type Finder = Readonly<{ value: string; in(bytes: Bytes, charset?: Charset): boolean; replace(bytes: Bytes, charset?: Charset): Bytes }>;

/** Looks for one value. An ordinary word counts only on its own, a random value also inside a longer one. `to` stands in its place. */
export function finder(value: string, { anyCase = false, to }: Readonly<{ anyCase?: boolean; to?: string }> = {}): Finder {
  const wordsOnly = !looksRandom(value);
  const prepared = new Map<Charset, readonly Readonly<{ from: Bytes; to: Bytes; pattern: RegExp }>[]>();
  const prepare = (charset: Charset) => {
    const known = prepared.get(charset);
    if (known) return known;
    // The pattern itself ignores the case of plain letters only.
    const spellings = anyCase ? [value, value.toLowerCase(), value.toUpperCase()] : [value];
    const pairs = new Map(spellings.flatMap((spelling) => writings.flatMap((write) => {
      // Half a character cannot be written into an address.
      try { return [[bytesOf(write(spelling), charset), bytesOf(write(to ?? placeholder(spelling)), charset)] as const]; } catch { return []; }
    })));
    const made = [...pairs].filter(([from]) => from !== "").map(([from, to]) => {
      const literal = from.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
      return { from, to, pattern: new RegExp(wordsOnly ? edges[charset][0] + literal + edges[charset][1] : literal, anyCase ? "gi" : "g") };
    });
    prepared.set(charset, made);
    return made;
  };
  return {
    value,
    in: (bytes, charset = "utf8") => prepare(charset).some(({ from, pattern }) => (anyCase || bytes.includes(from)) && ((!wordsOnly && !anyCase) || bytes.search(pattern) >= 0)),
    replace: (bytes, charset = "utf8") => prepare(charset).reduce((b, { from, to, pattern }) => (anyCase || b.includes(from) ? b.replace(pattern, () => to) : b), bytes),
  };
}

/** 1 to 36 for a letter without its case or a digit, 0 for anything else. */
const codes = Uint8Array.from({ length: 256 }, (_, i) => { const at = "0123456789abcdefghijklmnopqrstuvwxyz".indexOf(String.fromCharCode(i).toLowerCase()); return i < 128 ? at + 1 : 0; });
/** Calls `each` for every four letters or digits in a row, as one number. */
function pieces(bytes: Bytes, each: (piece: number) => void): void {
  for (let i = 0, piece = 0, length = 0; i < bytes.length; i += 1) {
    const code = codes[bytes.charCodeAt(i)]!;
    if (code === 0) length = 0;
    else {
      piece = ((piece << 6) | code) & 0xffffff;
      if (++length >= 4) each(piece);
    }
  }
}

/**
 * Tells at once that a value is in none of many contents, which is the answer for most. Every way of writing a value keeps its
 * plain letters and digits, so what has a piece that no content has is not there. It never denies a value that is.
 */
export class Pieces {
  readonly #seen = new Uint8Array(1 << 21);
  add(bytes: Bytes): void { pieces(bytes, (p) => { this.#seen[p >> 3]! |= 1 << (p & 7); }); }
  mayHave(value: string): boolean {
    let all = true;
    pieces(bytesOf(value), (p) => { all &&= (this.#seen[p >> 3]! & (1 << (p & 7))) !== 0; });
    return all;
  }
}
