import assert from "node:assert/strict";
import test from "node:test";
import { generate } from "../lib/media.ts";

const key = "pr_test_" + "0".repeat(48);
const id = "gen_00000000-0000-0000-0000-000000000000";
const input = { type: "video", prompt: "A lake at dawn" } as const;
const quote = { type: "video", model: "example/model", cost_usd: 1, sandbox: true };
const balance = { available_usd: 2, frozen: false, sandbox: true };
const pending = { ...quote, status: "pending", id };
const done = { ...pending, status: "completed", output: "/media/sample.mp4" };

function fixture(...rows: unknown[]) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const request:typeof fetch = async (url, init) => {
    calls.push({url:String(url),init});
    const row = rows.shift();
    if (row instanceof Error) throw row;
    return Response.json(row);
  };
  return { calls, run: () => generate(input, {key,limit:2,request,pause:async()=>{}}) };
}
test("Auto pins the model and polls a single job", async () => {
  const {run,calls} = fixture(quote,quote,balance,pending,done);
  const result = await run();
  assert.equal(result.url,"https://pixelrouter.ai/media/sample.mp4");
  assert.equal(result.costUsd,0);
  const submit = calls[3].init!;
  assert.equal(JSON.parse(String(submit.body)).model,quote.model);
  assert.equal(JSON.parse(String(submit.body)).max_cost,1);
  assert.ok(new Headers(submit.headers).get("Idempotency-Key"));
  assert.equal(calls[4].url,"https://pixelrouter.ai/v1/generations/"+id);
});
test("rejects a higher price, mode mismatch or frozen balance before submission",async()=>{
  for (const rows of [[quote,{...quote,cost_usd:1.1}],[{...quote,sandbox:false}],[quote,quote,{...balance,frozen:true}]]) {
    const {run,calls}=fixture(...rows);
    await assert.rejects(run);
    assert.ok(!calls.some(c=>c.url.endsWith("/generations")));
  }
});
test("never repeats submission on timeout, failure or a changed receipt",async()=>{
  for(const final of [new Error("timeout"),{...pending,status:"failed"},{...done,id:id+"a"},{...done,output:"https://example.org/file"}]){
    const {run,calls}=fixture(quote,quote,balance,pending,final);
    await assert.rejects(run);
    assert.equal(calls.filter(c=>c.url.endsWith("/generations")).length,1);
  }
});
