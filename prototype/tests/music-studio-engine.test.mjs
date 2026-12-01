import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const root = path.resolve(import.meta.dirname, "../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n");
const esbuild = createRequire(import.meta.url)("../../ai-company-app/node_modules/esbuild");

function load(extra = {}) {
  const module = { exports: {} };
  const source = read("prototype/functions/api/music-studio/_engine.ts").replace(/^import[\s\S]*?from\s+['"][^'"]+['"];[ \t]*$/gm, "");
  const { code } = esbuild.transformSync(source, { loader: "ts", format: "cjs" });
  vm.runInNewContext(code, { module, exports: module.exports, JSON, Date, crypto: globalThis.crypto, ...extra });
  return module.exports;
}

const ID = "11111111-2222-4333-8444-555555555555";

test("입력은 허용한 범위로 자르고, 원본이 필요한 일은 원본 없이 받지 않는다", () => {
  const { normalizeStart } = load();
  const ok = normalizeStart({ task: "text2music", options: { caption: "rock", durationSec: 9999, bpm: "128", evil: 1 } });
  assert.equal(ok.ok, true);
  assert.equal(ok.options.durationSec, 300);
  assert.equal(ok.options.bpm, 128);
  assert.equal("evil" in ok.options, false);
  assert.equal(normalizeStart({ task: "text2music" }).ok, false);
  assert.equal(normalizeStart({ task: "cover" }).ok, false);
  assert.equal(normalizeStart({ task: "repaint", sourceRunId: ID, options: { start: 9, end: 3 } }).ok, false);
  assert.equal(normalizeStart({ task: "nope" }).ok, false);
});

test("진행 중 작업이 있으면 GPU 작업을 또 띄우지 않고, 오래 끊긴 작업은 막지 않는다", async () => {
  let launched = 0;
  const { startRun } = load({ issueSessionToken: async () => ({ token: "t" }), runCloudRunJob: async () => { launched += 1; return "exec"; } });
  const run = (updated) => startRun(
    async (q, p) => (q.startsWith("SELECT") ? [{ id: ID, status: "running", updated_at: updated }] : q.startsWith("INSERT") ? [{ id: p[0], task: p[2] }] : []),
    {}, { userId: "u", origin: "o", task: "text2music", sourceRunId: "", options: {}, objectNameFor: (id) => id },
  );
  const busy = await run(new Date().toISOString());
  assert.equal(busy.status, 409);
  assert.equal(launched, 0);
  assert.equal((await run(new Date(Date.now() - 3600_000).toISOString())).ok, true);
  assert.equal(launched, 1);
});

test("끝난 작업의 늦은 보고는 받지 않는다", async () => {
  const { reportRun } = load();
  const result = await reportRun(async () => [{ id: ID, status: "done" }], "u", { runId: ID, status: "running" });
  assert.equal(result.status, 409);
});

test("읽기·쓰기 모두 마스터 확인을 거친다", () => {
  const source = read("prototype/functions/api/music-studio/run.ts");
  assert.match(source, /requireMaster\(env, auth\.userId\)/);
  assert.equal(source.match(/await open\(request, env\)/g).length, 2);
});
