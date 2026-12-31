import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test, type TestContext } from "node:test";
import { verifyCsv } from "../src/check.ts";

const text = "month,total_cents\n2026-11,813\n";
const receipt = {
  runId: "run_" + "1".repeat(32),
  versionId: "ver_" + "2".repeat(32),
  workspaceId: "ws_" + "3".repeat(32),
  projectId: "prj_" + "4".repeat(32),
  bytes: Buffer.byteLength(text),
  sha256: createHash("sha256").update(text).digest("hex"),
};
const file = {
  id: "art_" + "5".repeat(32), name: "export.csv", contentType: "text/csv",
  digest: receipt.sha256, size: receipt.bytes, expiresAt: "2099-01-01T00:00:00Z",
};

function fixture(t: TestContext) {
  const me = {
    workspaceId: receipt.workspaceId, projectId: receipt.projectId,
    environment: "development", scopes: ["read"],
  };
  const run = {
    id: receipt.runId, versionId: receipt.versionId, job: "csv-export",
    status: "succeeded", finishedAt: "2026-11-30T00:00:00Z", output: { artifactId: file.id },
    artifacts: [{ ...file, id: "art_" + "6".repeat(32) }, { ...file }],
  };
  const calls: string[] = [];
  const result = { me, run, body: text, calls };
  const read: typeof fetch = async (url, init) => {
    const request = new Request(url, init);
    const { origin, pathname } = new URL(request.url);
    calls.push(request.method + " " + pathname);
    assert.equal(origin, "https://primitivesystems.dev");
    assert.equal(request.method, "GET");
    if (pathname === "/v1/me") return Response.json(me);
    if (pathname === "/v1/runs/" + receipt.runId) return Response.json(run);
    if (pathname === "/v1/artifacts/" + file.id + "/download") return new Response(result.body);
    assert.fail("Unexpected request");
  };
  t.mock.method(globalThis, "fetch", read);
  return result;
}

test("waits through a retry, reads only the selected file and can replay the receipt", async (t) => {
  const { run, calls } = fixture(t);
  run.status = "retry_wait";
  const verify = () => verifyCsv(receipt, "fixture", async () => {
    calls.push("wait");
    run.status = "succeeded";
  });
  const expected = { status: "verified", bytes: receipt.bytes };
  assert.deepEqual(await verify(), expected);
  assert.deepEqual(await verify(), expected);
  const lookup = ["GET /v1/me", "GET /v1/runs/" + receipt.runId];
  const done = [...lookup, "GET /v1/artifacts/" + file.id + "/download"];
  assert.deepEqual(calls, [...lookup, "wait", ...done, ...done]);
});

test("a changed project stops the task on resume", async (t) => {
  const { run, me, calls } = fixture(t);
  run.status = "running";
  await assert.rejects(verifyCsv(receipt, "fixture", async () => {
    me.projectId = "prj_" + "a".repeat(32);
    run.status = "succeeded";
  }), /original development project/);
  assert.deepEqual(calls, ["GET /v1/me", "GET /v1/runs/" + receipt.runId, "GET /v1/me"]);
});

test("a pending run stops after five checks", async (t) => {
  const { run, calls } = fixture(t);
  run.status = "queued";
  await assert.rejects(verifyCsv(receipt, "fixture", async () => calls.push("wait")), /still pending/);
  assert.equal(calls.filter((call) => call === "wait").length, 4);
  assert.equal(calls.length, 14);
});

test("rejects changed access or metadata before downloading and catches wrong bytes", async (t) => {
  const fx = fixture(t);
  const check = () => verifyCsv(receipt, "fixture", async () => assert.fail("Unexpected wait"));
  fx.me.scopes.push("run");
  await assert.rejects(check(), /read-only/);
  assert.deepEqual(fx.calls, ["GET /v1/me"]);
  fx.me.scopes.pop();
  fx.run.artifacts.push(file);
  await assert.rejects(check(), /selected file/);
  fx.run.artifacts.pop();
  await assert.rejects(verifyCsv({ ...receipt, bytes: 1 }, "fixture", async () => {}), /selected file/);
  assert.equal(fx.calls.some((call) => call.endsWith("/download")), false);
  fx.body = text.replace("813", "814");
  await assert.rejects(check(), /Could not read or verify/);
  assert.equal(fx.calls.at(-1), "GET /v1/artifacts/" + file.id + "/download");
});
