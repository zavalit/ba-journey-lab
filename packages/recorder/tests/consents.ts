/** From the description of the standard by IAB Europe. */
export const published = "COvFyGBOvFyGBAbAAAENAPCAAOAAAAAAAAAAAEEUACCKAAA.IFoEUQQgAIQwgIwQABAEAAAAOIAACAIAAAAQAIAgEAACEAAAAAgAQBAAAAAAAGBAAgAAAAAAAFAAECAAAgAAQARAEQAAAAAJAAIAAgAAAYQEAAAQmAgBC3ZAYzUw";

const digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const bits = (value: number, length: number): string => value.toString(2).padStart(length, "0");
const packed = (text: string): string => text.padEnd(Math.ceil(text.length / 24) * 24, "0").match(/.{6}/g)!.map((six) => digits[parseInt(six, 2)]).join("");

/** A consent as a website writes it: everything is allowed, for so many vendors or for these ranges of them. */
export function written({ at, vendors = 40 }: Readonly<{ at: number; vendors?: number | readonly (readonly [from: number, to: number])[] }>): string {
  const last = typeof vendors === "number" ? vendors : 900;
  const list = bits(last, 16) + (typeof vendors === "number" ? "0" + "1".repeat(vendors) : `1${bits(vendors.length, 12)}${vendors.map(([from, to]) => (from === to ? `0${bits(from, 16)}` : `1${bits(from, 16)}${bits(to, 16)}`)).join("")}`);
  const time = bits(Math.floor(at / 100), 36);
  const language = bits(3, 6) + bits(4, 6);
  return [
    packed(bits(2, 6) + time + time + bits(60, 12) + bits(7, 12) + bits(0, 6) + language + bits(191, 12) + bits(5, 6) + "10" + "1".repeat(12 + 24 + 24) + "0" + language + list + list + bits(0, 12)),
    packed(bits(1, 3) + list), packed(bits(3, 3) + "1".repeat(48) + bits(6, 6) + "1".repeat(12)),
  ].join(".");
}
