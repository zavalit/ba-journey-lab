import { type HarEntry, looksRandom } from "@ba-lab/capture";

/**
 * What somebody allowed in a cookie dialog, in the form that IAB Europe's Transparency and Consent Framework 2 prescribes. Many
 * websites wait for it before they do anything else. It says what was allowed and when, and not by whom.
 */
const digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const letter = 26;

class Bits {
  readonly #bits: string;
  #at = 0;
  constructor(text: string) { this.#bits = [...text].map((c) => digits.indexOf(c).toString(2).padStart(6, "0")).join(""); }
  skip(length: number): string {
    const part = this.#bits.slice(this.#at, (this.#at += length));
    if (part.length < length) throw new RangeError("Too short");
    return part;
  }
  take(length: number, below = 2 ** length): number {
    const value = parseInt(this.skip(length), 2);
    if (value >= below) throw new RangeError("Not possible here");
    return value;
  }
  /** Zeros fill the last characters. Anything else would be something the standard does not know. */
  end(): void {
    const rest = this.#bits.slice(this.#at);
    if (rest.length >= 24 || rest.includes("1")) throw new RangeError("Too long");
  }
}

function ranges(bits: Bits, last = 0xffff): void {
  for (let left = bits.take(12); left > 0; left -= 1) {
    const isRange = bits.take(1) === 1;
    const from = bits.take(16, last + 1);
    if (from === 0 || (isRange && bits.take(16, last + 1) < from)) throw new RangeError("Not a range");
  }
}
function vendors(bits: Bits): void {
  const last = bits.take(16);
  if (bits.take(1) === 1) ranges(bits, last);
  else bits.skip(last);
}

/** Times count in tenths of a second. */
const day = 864_000;
const since = Date.UTC(2018, 0) / 100;
function core(bits: Bits): readonly number[] {
  if (bits.take(6) !== 2) throw new RangeError("Another version");
  const times = [bits.take(36), bits.take(36)];
  if (times.some((t) => t < since || t > Date.now() / 100 + day)) throw new RangeError("Not a time");
  // The program that asked, its version and its screen. Then the language, two versions, and what was allowed for which purpose.
  bits.skip(12 + 12 + 6);
  for (const length of [6, 6]) bits.take(length, letter);
  bits.skip(12 + 6 + 1 + 1 + 12 + 24 + 24 + 1);
  for (const length of [6, 6]) bits.take(length, letter);
  vendors(bits);
  vendors(bits);
  for (let left = bits.take(12); left > 0; left -= 1) {
    bits.skip(8);
    ranges(bits);
  }
  bits.end();
  return times;
}
function addition(bits: Bits): number {
  const kind = bits.take(3);
  if (kind === 1 || kind === 2) vendors(bits);
  else if (kind === 3) {
    bits.skip(24 + 24);
    bits.skip(2 * bits.take(6));
  } else throw new RangeError("Another kind");
  bits.end();
  return kind;
}

const written = (time: number): string => Array.from({ length: 6 }, (_, i) => digits[Math.floor(time / 64 ** (5 - i)) % 64]).join("");

/** The same consent without the time of the day. Null if the value is anything else, or has more in it than a consent. */
export function consentIn(value: string): string | null {
  if (!/^C[\w-]{36,}(\.[\w-]+){0,3}$/.test(value)) return null;
  const [first, ...others] = value.split(".") as [string, ...string[]];
  try {
    const times = core(new Bits(first));
    const kinds = others.map((other) => addition(new Bits(other)));
    if (new Set(kinds).size < kinds.length) return null;
    return first[0] + times.map((t) => written(t - (t % day))).join("") + value.slice(13);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

const pair = (text: string): readonly [name: string, value: string] => {
  const [, name = "", value = ""] = /^\s*([^=]*)=\s*"?(.*?)"?\s*$/s.exec(text) ?? [];
  return [name, value];
};

/**
 * The cookies in an answer that hold a consent and nothing else. Their end is left out, because a replica forgets every cookie when
 * it is closed. So is one that no script can see, because only the page itself is of use in a replica.
 */
export function consentCookies(setCookie: string): readonly string[] {
  return setCookie.split("\n").flatMap((line) => {
    const [first = "", ...settings] = line.split(";").map((s) => s.trim());
    const [name, value] = pair(first);
    const consent = consentIn(value);
    const isOver = settings.some((s) => /^max-age=(0|-)/i.test(s) || (/^expires=/i.test(s) && Date.parse(s.slice(8)) < Date.now()));
    if (consent === null || name === "" || looksRandom(name) || isOver || settings.some((s) => /^httponly$/i.test(s))) return [];
    return [[`${name}=${consent}`, ...settings.filter((s) => /^((domain|path|samesite)=.*|secure|partitioned)$/i.test(s))].join("; ")];
  });
}

/** The names of all cookies with a consent. */
export const consentCookieNames = (entries: readonly HarEntry[]): readonly string[] => [...new Set(entries.flatMap(({ requestHeaders, responseHeaders }) =>
  [...(requestHeaders.get("cookie") ?? "").split(";"), ...(responseHeaders.get("set-cookie") ?? "").split("\n").map((line) => line.split(";")[0]!)]
    .map(pair).filter(([, value]) => consentIn(value) !== null).map(([name]) => name)))];
