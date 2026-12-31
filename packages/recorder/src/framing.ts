/** Native messaging: the length of a message in four bytes, then the message as JSON. Chrome uses the byte order of the machine. */

/** What Chrome itself allows in one message to a program. */
const largest = 64 * 1024 * 1024;

export function encodeMessage(message: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(message));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(body.length);
  return Buffer.concat([length, body]);
}

/** Never quotes the message, which holds recorded values. */
export function decodeMessage(body: Buffer): unknown {
  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    throw new Error("A message is not valid JSON");
  }
}

export async function* readMessages(input: AsyncIterable<Buffer>): AsyncGenerator<unknown> {
  let parts: Buffer[] = [];
  let held = 0;
  let wanted: number | null = null;
  const take = (count: number): Buffer => {
    const all = parts.length === 1 ? parts[0]! : Buffer.concat(parts);
    parts = all.length > count ? [all.subarray(count)] : [];
    held -= count;
    return all.subarray(0, count);
  };
  for await (const part of input) {
    parts.push(part);
    held += part.length;
    for (;;) {
      if (wanted === null) {
        if (held < 4) break;
        wanted = take(4).readUInt32LE();
        if (wanted > largest) throw new Error("A message is larger than Chrome allows");
      }
      if (held < wanted) break;
      const body = take(wanted);
      wanted = null;
      yield decodeMessage(body);
    }
  }
  if (held > 0 || wanted !== null) throw new Error("The connection ended inside a message");
}
