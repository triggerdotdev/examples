import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  formatRelayFinchSource,
  getRelayFinchDoc,
  relayFinchDocIds,
  relayFinchDocs,
} from "../src/relay-finch-knowledge.ts";

test("exposes the checked-in product docs under stable IDs and citations", () => {
  assert.deepEqual(relayFinchDocIds, ["getting-started", "signing", "retries"]);
  assert.deepEqual(relayFinchDocs.map((doc) => doc.id), relayFinchDocIds);

  for (const entry of relayFinchDocs) {
    const path = `docs/product/${entry.id}.md`;
    const contents = readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
    const title = contents.split("\n")[0]?.slice(2);

    assert.deepEqual(getRelayFinchDoc(entry.id), { id: entry.id, title, path, contents });
    assert.equal(formatRelayFinchSource(entry.id), `${title} (${path})`);
  }
});

test("rejects a source ID outside the documentation catalog", () => {
  for (const id of ["billing", "../README", "docs/product/retries.md", "toString"]) {
    assert.equal(getRelayFinchDoc(id), undefined);
    assert.equal(formatRelayFinchSource(id), undefined);
  }
});
