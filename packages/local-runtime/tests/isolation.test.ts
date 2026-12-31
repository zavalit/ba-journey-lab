import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { assertIsolated, IsolationError, runIsolated } from "../src/isolation.ts";

const probe = fileURLToPath(new URL("./guard-probe.ts", import.meta.url));
const profile = (rules: string): string => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "ba-lab-")), "loose.sb");
  writeFileSync(file, `(version 1)\n(allow default)\n${rules}\n`);
  return file;
};
const darwin = { skip: process.platform !== "darwin" && "macOS only" };

test("the launcher's own profile passes the guard", darwin, async () => assert.equal(await runIsolated(probe), 0));
test("a profile that allows everything is refused", darwin, () =>
  // The probe refuses from inside, and the listener outside also reports the contact.
  assert.rejects(runIsolated(probe, [], { profile: profile("") }), /reached the guard listener/));
test("a profile that only leaves name resolution open is refused", darwin, async () =>
  assert.equal(await runIsolated(probe, [], { profile: profile('(deny network-outbound)(allow network-outbound (literal "/private/var/run/mDNSResponder"))') }), 3));
const portProbe = fileURLToPath(new URL("./port-probe.ts", import.meta.url));
test("an open port reaches this machine, and no other port does", darwin, async () => assert.equal(await runIsolated(portProbe, [], { openPort: true }), 0));
test("without an open port, none is available", darwin, async () => assert.equal(await runIsolated(portProbe), 3));
test("nothing starts outside the launcher", () => assert.rejects(assertIsolated(), IsolationError));
