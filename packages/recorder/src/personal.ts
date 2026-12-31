import { looksRandom } from "@ba-lab/capture";

const matches = (text: string, pattern: RegExp): readonly string[] => [...text.matchAll(pattern)].map((m) => (m[1] ?? m[0]).trim());

// A content can be one word of a million characters, such as a picture in a style sheet. So no pattern here may look at the same
// character from more than a few hundred starting points: what repeats has an end, or begins only where the word begins.
const isFile = (name: string) => /\.(png|jpe?g|gif|svg|webp|avif|js|css|json)$/i.test(name);
function emails(text: string): readonly string[] {
  const found: string[] = [];
  for (let at = text.indexOf("@"); at >= 0; at = text.indexOf("@", at + 1)) {
    // No part of a mail address before the @ is longer than 64 characters, and no host longer than 255.
    const name = /[\p{L}\p{N}._%+-]+$/u.exec(text.slice(Math.max(0, at - 64), at))?.[0];
    const host = name && /^[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.[a-z]{2,}/iu.exec(text.slice(at + 1, at + 256))?.[0];
    if (host && !isFile(host)) found.push(`${name}@${host}`);
  }
  return found;
}
const phones = (text: string) =>
  [...matches(text, /tel:([+\d][\d\s()./-]{5,40}\d)/gi), ...matches(text, /(?<![\w+/=.])\+\d[\d ()/.-]{6,40}\d/g)].filter((v) => { const n = v.replace(/\D/g, "").length; return n >= 7 && n <= 15; });

function isAccount(value: string): boolean {
  const code = value.replaceAll(" ", "");
  if (code.length < 15 || code.length > 34) return false;
  const digits = (code.slice(4) + code.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  return [...digits].reduce((rest, d) => (rest * 10 + Number(d)) % 97, 0) === 1;
}
const accounts = (text: string) => matches(text, /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g).filter(isAccount);

const ips = (text: string) =>
  matches(text, /(?<=["'>\s=])(?:\d{1,3}\.){3}\d{1,3}(?=["'<\s,;&])/g).filter((v) => v.split(".").every((n) => Number(n) < 256) && !/^(0|10|127|255|192\.168)\./.test(v));

/** What may belong to a person, in a file that the site does not declare the same for everybody. */
export const personalValues = { email: emails, phone: phones, bank: accounts, ip: ips } as const;

/** Tokens that a page or an answer hands to the browser, by their form or by what they are called. */
export const handedTokens = (text: string): readonly string[] => [
  ...matches(text, /(?<![\w-])eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g),
  ...matches(text, /(?:csrf|xsrf|session|token|jwt|secret|passw|auth)[\w-]{0,60}["']?\s{0,20}[:=]\s{0,20}["']([^"'\s<>]{8,4000})["']/gi),
  ...matches(text, /\bname=["'][^"']{0,100}(?:csrf|xsrf|token|session)[^"']{0,100}["'][^>]{0,1000}?\b(?:content|value)=["']([^"']{8,4000})["']/gi),
  ...matches(text, /\b(?:content|value)=["']([^"']{8,4000})["'][^>]{0,1000}?\bname=["'][^"']{0,100}(?:csrf|xsrf|token|session)[^"']{0,100}["']/gi),
].filter(looksRandom);
