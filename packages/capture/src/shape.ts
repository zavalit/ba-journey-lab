import type { Field, Shape } from "./model.ts";

/** A field name that is itself a value, such as an identifier or an address used as a key. */
const looksLikeData = (key: string): boolean =>
  key.length > 48 || /\d{4,}|@|\s|[0-9a-f]{8}-[0-9a-f]{4}/i.test(key);

export function merge(a: Shape, b: Shape): Shape {
  if (a.kind === "unknown") return b;
  if (b.kind === "unknown") return a;
  if (a.kind === "object" && b.kind === "object") {
    const fields: Record<string, Field> = {};
    for (const key of new Set([...Object.keys(a.fields), ...Object.keys(b.fields)])) {
      const x = a.fields[key];
      const y = b.fields[key];
      fields[key] =
        x && y
          ? { shape: merge(x.shape, y.shape), optional: x.optional || y.optional }
          : { shape: (x ?? y)!.shape, optional: true };
    }
    return { kind: "object", fields };
  }
  if (a.kind === "array" && b.kind === "array") return { kind: "array", items: merge(a.items, b.items) };
  if (a.kind === b.kind && a.kind !== "union") return a;
  const parts = [a, b].flatMap((s) => (s.kind === "union" ? s.of : [s]));
  const distinct: Shape[] = [];
  for (const part of parts) {
    const same = distinct.findIndex((d) => d.kind === part.kind);
    if (same === -1) distinct.push(part);
    else distinct[same] = merge(distinct[same]!, part);
  }
  return distinct.length === 1 ? distinct[0]! : { kind: "union", of: distinct };
}

/** Reduces a JSON value to field names and types. No value survives. */
export function shapeOf(value: unknown): Readonly<{ shape: Shape; reviewKeys: readonly string[] }> {
  const reviewKeys = new Set<string>();
  const visit = (v: unknown, path: string): Shape => {
    if (v === null) return { kind: "null" };
    if (Array.isArray(v))
      return { kind: "array", items: v.map((x) => visit(x, `${path}[]`)).reduce<Shape>(merge, { kind: "unknown" }) };
    switch (typeof v) {
      case "string":
      case "number":
      case "boolean":
        return { kind: typeof v as "string" | "number" | "boolean" };
      case "object": {
        const fields: Record<string, Field> = {};
        for (const [key, child] of Object.entries(v as object)) {
          const dynamic = looksLikeData(key);
          const name = dynamic ? "<dynamic>" : key;
          if (dynamic) reviewKeys.add(`${path}.${name}`);
          const shape = visit(child, `${path}.${name}`);
          const existing = fields[name];
          fields[name] = { shape: existing ? merge(existing.shape, shape) : shape, optional: false };
        }
        return { kind: "object", fields };
      }
      default:
        return { kind: "unknown" };
    }
  };
  const shape = visit(value, "$");
  return { shape, reviewKeys: [...reviewKeys] };
}

/** Differences between a value and a shape, as field paths. Used to hold fixtures to the observed contract. */
export function mismatches(value: unknown, shape: Shape, path = "$"): readonly string[] {
  if (shape.kind === "unknown") return [];
  if (shape.kind === "union")
    return shape.of.some((s) => mismatches(value, s, path).length === 0) ? [] : [`${path}: no alternative fits`];
  const actual = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  if (actual !== shape.kind) return [`${path}: expected ${shape.kind}, got ${actual}`];
  if (shape.kind === "array") return (value as unknown[]).flatMap((v, i) => mismatches(v, shape.items, `${path}[${i}]`));
  if (shape.kind !== "object") return [];
  const object = value as Record<string, unknown>;
  return [
    ...Object.keys(object).filter((k) => !(k in shape.fields)).map((k) => `${path}.${k}: not in the observed shape`),
    ...Object.entries(shape.fields).flatMap(([k, f]) =>
      k in object ? mismatches(object[k], f.shape, `${path}.${k}`) : f.optional ? [] : [`${path}.${k}: missing`],
    ),
  ];
}
