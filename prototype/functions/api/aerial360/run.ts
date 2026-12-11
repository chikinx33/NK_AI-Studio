// /api/aerial360/run — 그림 한 장 → 360도 파노라마(Aerial360). 약속 문서: Aerial360 저장소 docs/NK연동.md.
// 2026-12-11 엔케님 가격 승인(「56C로 공개」)으로 회원에게 열었다. 회원은 크레딧을 쓰고, 마스터·자원 공유 계정은 빼고 쓴다.
//
// GET                       → 내 목록(만든 것)
// GET ?id=…                 → 실행 하나(그리는 중인 틀은 이때 Atlas 에 묻는다)
// GET ?id=…&job=1           → 작업이 자기 입력과 저장 주소를 읽는다
// GET ?id=…&file=…          → 원본·틀·결과 파일(같은 출처로 내려 WebGL 이 쓴다)
// POST ?id=…&upload=source|canvas|band (본문 = 그림 파일) → 틀을 그리기 전 올리기
// POST { action: "create", name, options }       → 새 실행(draft)
// POST { action: "frame", runId, notes }         → 360도 틀 한 장 그리기(크레딧 aerial360_frame)
// POST { action: "start", runId, frameId, fixNadir } → 고른 틀로 GPU 작업(크레딧 aerial360_render)
// POST { action: "report", runId, … }            → 클라우드 작업의 보고
// POST { action: "cancel", runId }               → 멈추기(돈 GPU 시간만 받는다)
import { authorizeRequest } from "../_shared/auth.js";
import { requireMaster, usesMasterResources } from "../_shared/admin-users";
import { resolveGcsEnv, signGcsObjectUrl } from "../_shared/gcs.js";
import { buildUserRoot, sanitizeUserId } from "../_shared/storage";
import { withCreditCharge } from "../_shared/credits";
import { corsHeaders, getSql, send } from "../sound/_shared";
import {
  cancelRun, closeStale, createRun, ensureAerialSchema, fileObject, getRun, isUuid, jobInput, refreshFrames, reportRun,
  saveUpload, startRun, submitFrame, toDto,
} from "./_engine";

type PagesFunction = (ctx: { request: Request; env: any }) => Promise<Response>;

// 회원 공개(2026-12-11 엔케님 승인). false 면 다시 마스터·자원 공유 계정 전용이 된다.
const OPEN_TO_MEMBERS = true;

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: corsHeaders(request.headers.get("Origin")) });

async function open(request: Request, env: any) {
  const auth = await authorizeRequest(request, env);
  if (!auth.ok) return { error: auth.error, status: auth.status };
  // 공개 전: 마스터와 마스터 자원을 같이 쓰는 엔케님 본인의 다른 계정(raviok 등)만
  if (!OPEN_TO_MEMBERS && !requireMaster(env, auth.userId) && !(await usesMasterResources(env, auth.userId))) return { error: "aerial360_master_only", status: 403 };
  const sql = getSql(env);
  if (!sql) return { error: "DB를 사용할 수 없습니다.", status: 503 };
  await ensureAerialSchema(sql);
  return { sql, userId: sanitizeUserId(auth.userId) };
}

export const onRequestGet: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get("Origin");
  try {
    const ctx = await open(request, env);
    if (!("sql" in ctx) || !ctx.sql) return send({ error: ctx.error }, ctx.status, origin);
    const url = new URL(request.url);
    const id = String(url.searchParams.get("id") || "");
    if (!id) {
      const rows = await ctx.sql(
        "SELECT * FROM aerial360_runs WHERE user_id = $1 AND deleted_at IS NULL AND status <> 'draft' ORDER BY created_at DESC LIMIT 40",
        [ctx.userId],
      );
      await closeStale(ctx.sql, env, rows);
      return send({ runs: rows.map(toDto) }, 200, origin);
    }
    let row = await getRun(ctx.sql, ctx.userId, id);
    if (!row) return send({ error: "not_found" }, 404, origin);
    if (url.searchParams.get("job") === "1") {
      if (row.status !== "queued" && row.status !== "running") return send({ error: "aerial360_finished" }, 409, origin);
      return send(await jobInput(env, row), 200, origin);
    }
    const file = url.searchParams.get("file");
    if (file) {
      const object = fileObject(row, file);
      if (!object) return send({ error: "not_found" }, 404, origin);
      const res = await fetch((await signGcsObjectUrl(env, object, { expiresInSec: 600 })).url);
      if (!res.ok) return send({ error: "not_found" }, res.status === 404 ? 404 : 500, origin);
      const headers = new Headers(corsHeaders(origin));
      headers.set("Content-Type", res.headers.get("content-type") || "application/octet-stream");
      const length = res.headers.get("content-length");
      if (length) headers.set("Content-Length", length);
      headers.set("Cache-Control", "private, max-age=3600");
      return new Response(res.body, { status: 200, headers });
    }
    row = await refreshFrames(ctx.sql, env, row);
    await closeStale(ctx.sql, env, [row]);
    return send({ run: toDto(row) }, 200, origin);
  } catch (error: any) {
    return send({ error: String(error?.message || error || "실행 기록을 읽지 못했습니다.") }, 500, origin);
  }
};

export const onRequestPost: PagesFunction = async (context) => {
  const { request, env } = context;
  const origin = request.headers.get("Origin");
  const url = new URL(request.url);
  const upload = url.searchParams.get("upload");
  try {
    if (upload) {
      const ctx = await open(request, env);
      if (!("sql" in ctx) || !ctx.sql) return send({ error: ctx.error }, ctx.status, origin);
      const row = await getRun(ctx.sql, ctx.userId, String(url.searchParams.get("id") || ""));
      if (!row) return send({ error: "not_found" }, 404, origin);
      const result = await saveUpload(ctx.sql, env, row, upload, String(request.headers.get("Content-Type") || ""), await request.arrayBuffer());
      return result.ok ? send({ ok: true }, 200, origin) : send({ error: result.error }, result.status, origin);
    }
    const body: any = await request.clone().json().catch(() => ({}));
    const action = String(body?.action || "");
    // 유료 단계는 크레딧 래퍼가 예약하고, 돌려준 jobId(공급자 작업 번호)로 나중에 정산한다.
    if (action === "frame") {
      return withCreditCharge(context, { feature: "aerial360_frame", deferAccepted: true, metered: true }, async (c) => {
        const ctx = await open(c.request, c.env);
        if (!("sql" in ctx) || !ctx.sql) return send({ error: ctx.error }, ctx.status, origin);
        const row = await getRun(ctx.sql, ctx.userId, String(body.runId || ""));
        if (!row) return send({ error: "not_found" }, 404, origin);
        const result = await submitFrame(ctx.sql, c.env, row, body.notes);
        if (!result.ok) return send({ error: result.error }, result.status, origin);
        return send({ ok: true, run: toDto(result.run), jobId: result.jobId }, 200, origin);
      });
    }
    if (action === "start") {
      return withCreditCharge(context, { feature: "aerial360_render", deferAccepted: true }, async (c) => {
        const ctx = await open(c.request, c.env);
        if (!("sql" in ctx) || !ctx.sql) return send({ error: ctx.error }, ctx.status, origin);
        const row = await getRun(ctx.sql, ctx.userId, String(body.runId || ""));
        if (!row) return send({ error: "not_found" }, 404, origin);
        const result = await startRun(ctx.sql, c.env, { userId: ctx.userId, origin: url.origin, row, frameId: String(body.frameId || ""), fixNadir: body.fixNadir === true });
        if (!result.ok) return send({ error: result.error, ...("run" in result ? { run: result.run } : {}) }, result.status, origin);
        return send({ ok: true, run: result.run, jobId: result.jobId }, 200, origin);
      });
    }
    const ctx = await open(request, env);
    if (!("sql" in ctx) || !ctx.sql) return send({ error: ctx.error }, ctx.status, origin);
    if (action === "report") {
      const result = await reportRun(ctx.sql, env, ctx.userId, body);
      return result.ok ? send({ ok: true }, 200, origin) : send({ error: result.error }, result.status, origin);
    }
    if (action === "create") {
      const userRoot = buildUserRoot(resolveGcsEnv(env).basePrefix, ctx.userId);
      const row = await createRun(ctx.sql, { userId: ctx.userId, rootFor: (id) => `${userRoot}/aerial360/${id}`, name: body.name, options: body.options });
      return send({ ok: true, run: toDto(row) }, 200, origin);
    }
    if (!isUuid(body?.runId)) return send({ error: "runId가 필요합니다." }, 400, origin);
    const row = await getRun(ctx.sql, ctx.userId, String(body.runId));
    if (!row) return send({ error: "not_found" }, 404, origin);
    if (action === "cancel") {
      const result = await cancelRun(ctx.sql, env, row);
      return result.ok ? send({ ok: true, run: result.run }, 200, origin) : send({ error: result.error }, result.status, origin);
    }
    return send({ error: "action이 필요합니다." }, 400, origin);
  } catch (error: any) {
    return send({ error: String(error?.message || error || "요청을 처리하지 못했습니다.") }, 500, origin);
  }
};
