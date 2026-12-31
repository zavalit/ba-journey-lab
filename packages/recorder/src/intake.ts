import { protocol, ProtocolError, type Answer, type Environment, type Incoming, type Resource, type SeenStep } from "./protocol.ts";

export type Limits = Readonly<{ fileBytes: number; totalBytes: number }>;
export const defaultLimits: Limits = { fileBytes: 64 * 1024 * 1024, totalBytes: 512 * 1024 * 1024 };

export type Received = Readonly<{ resource: Resource; body: Buffer | null }>;
/** A recording as it arrived. It holds real values, so it stays in memory. */
export type Recording = Readonly<{
  page: string;
  environment: Environment;
  resources: readonly Received[];
  steps: readonly SeenStep[];
  /** What the page kept in the browser. */
  storage: readonly string[];
}>;

/** Takes in one recording, message by message, up to its end. */
export class Intake {
  readonly #limits: Limits;
  #greeted = false;
  #begin: Extract<Incoming, { type: "begin" }> | null = null;
  #resources: Received[] = [];
  #steps: SeenStep[] = [];
  #open: { resource: Resource; parts: Buffer[]; seq: number; bytes: number } | null = null;
  #total = 0;
  #ended = false;
  constructor(limits: Limits = defaultLimits) { this.#limits = limits; }

  receive(message: Exclude<Incoming, { type: "finish" | "save" }>): Answer | null {
    if (message.type === "hello") {
      if (message.protocol !== protocol) throw new ProtocolError(`The extension speaks version ${message.protocol}, this program version ${protocol}`);
      this.#greeted = true;
      return { type: "ready", protocol };
    }
    if (!this.#greeted) throw new ProtocolError("The first message must be hello");
    if (this.#ended) throw new ProtocolError(`${message.type} after the end`);
    if (message.type === "begin") {
      if (this.#begin) throw new ProtocolError("A second begin");
      this.#begin = message;
      return null;
    }
    if (!this.#begin) throw new ProtocolError(`${message.type} before begin`);
    switch (message.type) {
      case "step":
        this.#steps.push(message.step);
        return null;
      case "resource":
        if (this.#open) throw new ProtocolError("A resource inside another one");
        if (message.encoding === null) this.#resources.push({ resource: message, body: null });
        else this.#open = { resource: message, parts: [], seq: 0, bytes: 0 };
        return null;
      case "chunk":
        return this.#chunk(message);
    }
  }

  /** The whole recording. Nothing can be added afterwards. */
  end(storage: readonly string[]): Recording {
    if (!this.#begin || this.#ended) throw new ProtocolError("finish without a recording");
    if (this.#open) throw new ProtocolError("finish inside a resource");
    this.#ended = true;
    // Each frame reports its own steps, and one that has gone with its last step does so late.
    const steps = this.#steps.toSorted((a, b) => a.atMs - b.atMs);
    return { page: this.#begin.page, environment: this.#begin.environment, resources: this.#resources, steps, storage };
  }

  #chunk({ id, seq, data, last }: Extract<Incoming, { type: "chunk" }>): Answer {
    const open = this.#open;
    if (!open || open.resource.id !== id || open.seq !== seq) throw new ProtocolError("A chunk out of order");
    const part = Buffer.from(data, open.resource.encoding!);
    open.bytes += part.length;
    this.#total += part.length;
    if (open.bytes > this.#limits.fileBytes) throw new ProtocolError("A file is larger than the limit");
    if (this.#total > this.#limits.totalBytes) throw new ProtocolError("The recording is larger than the limit");
    open.parts.push(part);
    open.seq += 1;
    if (last) {
      this.#resources.push({ resource: open.resource, body: Buffer.concat(open.parts) });
      this.#open = null;
    }
    return { type: "ack", id, seq };
  }
}
