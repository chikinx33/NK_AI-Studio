import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n");
const esbuild = createRequire(import.meta.url)("../../ai-company-app/node_modules/esbuild");

// _engine.ts 를 가져오기(import) 없이 읽고, 바깥 함수는 시험마다 갈아 끼운다.
function load(extra = {}) {
  const module = { exports: {} };
  const source = read("prototype/functions/api/aerial360/_engine.ts").replace(/^import[\s\S]*?from\s+['"][^'"]+['"];[ \t]*$/gm, "");
  const { code } = esbuild.transformSync(source, { loader: "ts", format: "cjs" });
  vm.runInNewContext(code, {
    module, exports: module.exports, JSON, Date, Math, Number, String, Object, Array, crypto: globalThis.crypto, console,
    AERIAL360_FRAME_MODEL: "openai/gpt-image-2/edit",
    aerial360GpuUsd: (s) => s * 0.001,
    AERIAL360_GPU: { maxSec: 900 },
    creditsForUsd: (usd) => Math.ceil(usd * 130),
    ...extra,
  }, { filename: "_engine.ts" });
  return module.exports;
}

const ID = "11111111-2222-4333-8444-555555555555";
const pricing = () => import(pathToFileURL(path.join(root, "prototype/functions/api/_shared/aerial360-pricing.js")).href);

test("자리 맞추기 값은 약속 범위(화각 20~160, 내려다봄 -90~60)로 자른다", () => {
  const { normalizeOptions } = load();
  const o = normalizeOptions({ hfov: 999, pitch: -200, notes: "  골목  ", fixNadir: "yes", evil: 1 });
  assert.equal(o.hfov, 160);
  assert.equal(o.pitch, -90);
  assert.equal(o.notes, "골목");
  assert.equal(o.fixNadir, false);
  assert.equal("evil" in o, false);
  assert.deepEqual(JSON.parse(JSON.stringify(normalizeOptions({}))), { hfov: 70, pitch: -20, notes: "", fixNadir: false });
});

test("틀 프롬프트는 엔진의 ENGINE_PROMPT 그대로 쓰고, 장면 설명은 뒤에 붙인다", () => {
  const { ENGINE_PROMPT, framePrompt } = load();
  const pipeline = "F:/NKW/App/Aerial360/aerial360/pipeline.py";
  if (fs.existsSync(pipeline)) {
    // 엔진 저장소가 있는 PC 에서는 두 쪽 문장이 같은지 본다
    const py = fs.readFileSync(pipeline, "utf8").match(/ENGINE_PROMPT = \(([\s\S]*?)\)\r?\n/)[1];
    const joined = [...py.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]).join("");
    assert.equal(ENGINE_PROMPT, joined);
  }
  assert.equal(framePrompt(""), ENGINE_PROMPT);
  assert.equal(framePrompt("저녁 마을"), ENGINE_PROMPT + " Scene notes: 저녁 마을");
});

test("Atlas 가 크기를 거절한 경우에만 띠로 다시 보낸다", () => {
  const { isSizeRejection } = load();
  assert.equal(isSizeRejection("atlas_image_error:400:invalid size 2560x1280"), true);
  assert.equal(isSizeRejection("atlas_image_error:422:resolution not supported"), true);
  assert.equal(isSizeRejection("atlas_image_error:400:content policy violation"), false);
  assert.equal(isSizeRejection("atlas_image_error:402:size limit of balance"), false);
});

const draft = (frames) => ({ id: ID, user_id: "u", status: "draft", root: "users/u/aerial360/" + ID, options: { hfov: 70, pitch: -20 }, source_object: "s", canvas_object: "c", frames });

test("다 그린 틀이 있어야 작업을 띄우고, 다른 작업이 돌고 있으면 띄우지 않는다", async () => {
  let launched = 0;
  const timeouts = [];
  const lib = load({ issueSessionToken: async () => ({ token: "t" }), runCloudRunJob: async (env, job, a) => { launched += 1; timeouts.push(a.timeoutSec); return "exec"; } });
  const writes = [];
  const sqlWith = (activeRows) => async (q, p) => {
    if (!q.startsWith("SELECT")) writes.push([q, p]);
    if (q.startsWith("SELECT * FROM aerial360_runs WHERE user_id")) return activeRows;
    if (q.startsWith("INSERT INTO aerial360_runs")) return [{ ...draft(JSON.parse(p[6])), id: p[0], root: p[4], frame_object: p[7], draft_id: p[10], status: "queued" }];
    if (q.startsWith("UPDATE aerial360_runs SET execution")) return [{ ...draft([]), id: p[0], draft_id: ID, status: "queued", execution: p[1] }];
    return [];
  };
  const args = (row) => ({ userId: "u", origin: "o", row, frameId: "f1" });
  const notReady = await lib.startRun(sqlWith([]), {}, args(draft([{ id: "f1", status: "processing" }])));
  assert.equal(notReady.status, 409);
  const ready = draft([{ id: "f1", status: "done", object: "frame-1.png", band: null, notes: "" }]);
  const busy = await lib.startRun(sqlWith([{ id: "x", status: "running", updated_at: new Date().toISOString() }]), {}, args(ready));
  assert.equal(busy.status, 409);
  assert.equal(launched, 0);
  const ok = await lib.startRun(sqlWith([]), {}, args(ready));
  assert.equal(ok.ok, true);
  // 초안은 그대로 두고 완성본을 새 줄·새 폴더로 만든다(2026-12-14)
  assert.notEqual(ok.run.id, ID);
  assert.equal(ok.run.draftId, ID);
  assert.equal(ok.jobId, "aerial360:" + ok.run.id);
  const [insert, p] = writes[0];
  assert.match(insert, /^INSERT INTO aerial360_runs/);
  assert.equal(p[4], "users/u/aerial360/" + ok.run.id);
  assert.deepEqual(JSON.parse(p[6]).map((f) => f.id), ["f1"]);
  assert.ok(writes.every(([q, v]) => q.startsWith("INSERT") || v[0] !== ID), "초안 줄은 건드리지 않는다");
  assert.equal(launched, 1);
  assert.deepEqual(timeouts, [900]);   // 실행 제한 = 예약 상한(15분)
});

test("작업이 끝나면 보고한 GPU 시간으로 정산하고, 실패하면 돌려준다. 끝난 작업의 늦은 보고는 받지 않는다", async () => {
  const settled = [];
  const lib = load({
    settleCreditOperationActual: async (env, user, op, credits, usage) => { settled.push(["actual", op, credits, usage.gpuSeconds]); return { ok: true }; },
    settleCreditOperation: async (env, user, op, action) => { settled.push([action, op]); return { ok: true }; },
  });
  const running = { ...draft([]), status: "running" };
  const sql = (row) => async (q) => {
    if (q.startsWith("SELECT * FROM aerial360_runs WHERE id")) return [row];
    if (q.startsWith("UPDATE aerial360_runs SET status = $3")) return [row];
    if (q.startsWith("SELECT id FROM credit_operations")) return [{ id: "op1" }];
    return [];
  };
  assert.equal((await lib.reportRun(sql(running), {}, "u", { runId: ID, status: "done", output: { seconds: { total: 400 } } })).ok, true);
  assert.deepEqual(settled.pop(), ["actual", "op1", Math.ceil(400 * 0.001 * 130), 400]);
  assert.equal((await lib.reportRun(sql(running), {}, "u", { runId: ID, status: "error", error: "x" })).ok, true);
  assert.deepEqual(settled.pop(), ["release", "op1"]);
  const late = await lib.reportRun(sql({ ...running, status: "done" }), {}, "u", { runId: ID, status: "running" });
  assert.equal(late.status, 409);
});

test("올리기는 틀을 그리기 전 draft 에만, 캔버스는 PNG 만, 크기 제한을 넘으면 받지 않는다", async () => {
  const { saveUpload } = load({ signGcsObjectUrl: async () => ({ url: "https://x" }), fetch: async () => ({ ok: true }) });
  const sql = async () => [];
  const bytes = new ArrayBuffer(10);
  assert.equal((await saveUpload(sql, {}, draft([]), "canvas", "image/jpeg", bytes)).status, 415);
  assert.equal((await saveUpload(sql, {}, draft([]), "evil", "image/png", bytes)).status, 400);
  assert.equal((await saveUpload(sql, {}, { ...draft([]), status: "running" }, "source", "image/png", bytes)).status, 409);
  assert.equal((await saveUpload(sql, {}, draft([]), "source", "image/png", new ArrayBuffer(26 * 1024 * 1024))).status, 413);
  assert.equal((await saveUpload(sql, {}, draft([{ id: "f" }]), "canvas", "image/png", bytes)).status, 409);
  assert.equal((await saveUpload(sql, {}, draft([]), "source", "image/webp", bytes)).ok, true);
});

test("결과 파일은 다 만든 뒤에만, 틀은 다 그린 것만 내준다", () => {
  const { fileObject } = load();
  const row = { ...draft([{ id: "a", status: "done", object: "r/frame-1.png" }, { id: "b", status: "processing" }]), root: "r" };
  assert.equal(fileObject(row, "frame-1"), "r/frame-1.png");
  assert.equal(fileObject(row, "frame-2"), "");
  assert.equal(fileObject(row, "pano.png"), "");
  assert.equal(fileObject({ ...row, status: "done" }, "pano.png"), "r/pano.png");
  assert.equal(fileObject(row, "../secret"), "");
});

test("GPU 원가는 공식 단가 × 2등급 보정, 크레딧 예약은 최대치로 잡는다", async () => {
  const { aerial360GpuUsd, aerial360GpuBoundUsd, AERIAL360_GPU } = await pricing();
  const perSec = (0.0001867 + 8 * 0.000018 + 32 * 0.000002) * AERIAL360_GPU.tier2Factor;
  assert.ok(Math.abs(aerial360GpuUsd(395) - perSec * 415) < 1e-5);
  assert.equal(aerial360GpuUsd(99999), aerial360GpuBoundUsd());
  const rates = await import(pathToFileURL(path.join(root, "prototype/functions/api/_shared/credit-rates.js")).href);
  const frame = rates.quoteCredits("aerial360_frame", {}, {});
  const render = rates.quoteCredits("aerial360_render", {}, {});
  assert.equal(frame.credits, 39);
  assert.equal(render.credits, 67);   // 2026-12-12 엔케님: 예약 상한 15분
  assert.equal(AERIAL360_GPU.maxSec, 15 * 60);
  // 예약 상한과 실제 실행 제한이 어긋나면 덜 받거나 작업이 잘린다: 실행 때 같은 값을 넘긴다
  assert.match(read("prototype/functions/api/aerial360/_engine.ts"), /timeoutSec: AERIAL360_GPU\.maxSec/);
  assert.match(read("prototype/functions/api/agent/_motion-cloud.ts"), /timeout: `\$\{Math\.round\(args\.timeoutSec\)\}s`/);
  assert.equal(frame.basis.metered, true);
});

test("GPU 작업 번호는 Atlas 정기 정산이 Atlas 에 묻지 않는다", async () => {
  const { atlasPredictionIdOf } = await import(pathToFileURL(path.join(root, "prototype/functions/api/_shared/atlas-prediction.js")).href);
  assert.equal(atlasPredictionIdOf("aerial360:" + ID), "");
  assert.equal(atlasPredictionIdOf("aerial360-frame:abcdef123456"), "abcdef123456");
});

test("API 는 읽기·쓰기 모두 접근 확인을 거치고, 유료 단계는 크레딧 래퍼를 지난다", () => {
  const source = read("prototype/functions/api/aerial360/run.ts");
  assert.match(source, /const OPEN_TO_MEMBERS = true;/);   // 2026-12-11 회원 공개
  assert.match(read("prototype/script.js"), /aerialIcon\.classList\.toggle\('hidden', !loggedIn\)/);
  assert.match(source, /OPEN_TO_MEMBERS && !requireMaster\(env, auth\.userId\) && !\(await usesMasterResources\(env, auth\.userId\)\)/);
  assert.match(source, /feature: "aerial360_frame", deferAccepted: true, metered: true/);
  assert.match(source, /feature: "aerial360_render", deferAccepted: true/);
  const app = read("prototype/app.html");
  assert.match(app, /id="aerial360-icon"/);
  assert.match(read("prototype/core.js"), /top_aerial360_label: '360 Background'/);
  assert.match(read("prototype/core.js"), /top_aerial360_label: '360 배경'/);
});

test("시각은 어느 브라우저나 읽는 ISO 로 내준다", () => {
  const { toDto } = load();
  const dto = toDto({ ...draft([]), created_at: "2026-12-11 14:19:57.690704+00", started_at: null });
  assert.equal(dto.createdAt, "2026-12-11T14:19:57.690Z");
  assert.equal(dto.startedAt, null);
});

test("360 보기 도구는 PC판과 같다: 기본 뷰(0·Home 키)·그리드(16:9·9:16·1:1)·스냅샷, 한/영 문구", () => {
  const app = read("prototype/js/aerial360/app.js");
  for (const id of ["#home", "#grid", "#snap", "#frame", "#ratios"]) assert.ok(app.includes(`id="${id.slice(1)}"`), id);
  assert.ok(!app.includes('id="front"'), "옛 정면 버튼은 기본 뷰로 합쳤다");
  assert.match(app, /L\('기본 뷰', 'Default view'\)/);
  assert.match(app, /L\('그리드', 'Grid'\)/);
  assert.match(app, /L\('스냅샷', 'Snapshot'\)/);
  assert.match(app, /'16:9': \[1920, 1080\], '9:16': \[1080, 1920\], '1:1': \[1440, 1440\]/);
  assert.match(app, /e\.key === 'Home' \|\| e\.key === '0'/);
  assert.match(app, /PC판\(F:\\NKW\\App\\Aerial360\\web\)도 함께 고친다/);
});

test("보관함: 초안과 완성본을 따로 내주고, 한 쪽이 넘치면 더 있다고 알린다", async () => {
  const { listRuns, LIST_PAGE, saveUpload, fileObject } = load({ signGcsObjectUrl: async () => ({ url: "https://x" }), fetch: async () => ({ ok: true }) });
  const asked = [];
  const sql = async (q, p) => { asked.push([q, p]); return Array.from({ length: LIST_PAGE + 1 }, () => draft([{ id: "a", status: "done", object: "o" }])); };
  const drafts = await listRuns(sql, {}, "u", "draft", 24);
  assert.equal(drafts.runs.length, LIST_PAGE);
  assert.equal(drafts.more, true);
  assert.match(asked[0][0], /user_id = \$1 AND deleted_at IS NULL AND status = 'draft'/);
  assert.deepEqual([...asked[0][1]], ["u", 24]);
  await listRuns(async (q, p) => { asked.push([q, p]); return []; }, {}, "u", "made", -5);
  assert.match(asked[1][0], /status NOT IN \('draft','cancelled'\)/);
  assert.equal(asked[1][1][1], 0);
  // 초안 썸네일은 틀을 그린 뒤에도 올릴 수 있다(JPG 만)
  const row = draft([{ id: "a", status: "done", object: "o" }]);
  assert.equal((await saveUpload(async () => [], {}, row, "thumb", "image/jpeg", new ArrayBuffer(9))).ok, true);
  assert.equal((await saveUpload(async () => [], {}, row, "thumb", "image/png", new ArrayBuffer(9))).status, 415);
  assert.equal(fileObject({ ...row, thumb_object: "t.jpg" }, "thumb"), "t.jpg");
  const app = read("prototype/js/aerial360/app.js");
  for (const id of ["openDrafts", "openMade", "lib", "libOpen", "libMore", "toDraft"]) assert.ok(app.includes(`id="${id}"`), id);
  assert.match(app, /L\('초안', 'Drafts'\)/);
  assert.match(app, /L\('완성본', 'Finished'\)/);
});
