// /api/music-studio/run — 뮤직 엔진 작업(마스터 계정 전용)
// POST { action: "start", task, options, sourceRunId? } → 작업 시작
// POST { action: "report", runId, status, phase, error?, output? } → 클라우드 작업의 보고
// GET ?id=… → 상태(+ 완성곡 주소) / &job=1 → 작업이 자기 입력과 저장 주소를 읽는다
import { authorizeRequest } from "../_shared/auth.js";
import { requireMaster } from "../_shared/admin-users";
import { resolveGcsEnv, signGcsObjectUrl } from "../_shared/gcs.js";
import { buildUserRoot, sanitizeUserId } from "../_shared/storage";
import { buildSoundObjectName, corsHeaders, getSql, send } from "../sound/_shared";
import { ensureMusicStudioSchema, getRun, isFinished, normalizeStart, reportRun, startRun, toDto } from "./_engine";

type PagesFunction = (ctx: { request: Request; env: any }) => Promise<Response>;

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: corsHeaders(request.headers.get("Origin")) });

async function open(request: Request, env: any) {
  const auth = await authorizeRequest(request, env);
  if (!auth.ok) return { error: auth.error, status: auth.status };
  if (!requireMaster(env, auth.userId)) return { error: "music_studio_master_only", status: 403 };
  const sql = getSql(env);
  if (!sql) return { error: "DB를 사용할 수 없습니다.", status: 503 };
  await ensureMusicStudioSchema(sql);
  return { sql, userId: sanitizeUserId(auth.userId) };
}

export const onRequestGet: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get("Origin");
  try {
    const ctx = await open(request, env);
    if (!("sql" in ctx) || !ctx.sql) return send({ error: ctx.error }, ctx.status, origin);
    const url = new URL(request.url);
    const row = await getRun(ctx.sql, ctx.userId, String(url.searchParams.get("id") || ""));
    if (!row) return send({ error: "not_found" }, 404, origin);
    const object = String(row.object_name);
    if (url.searchParams.get("job") === "1") {
      if (isFinished(row)) return send({ error: "music_engine_finished" }, 409, origin);
      return send({
        task: row.task,
        options: row.options || {},
        sourceUrl: row.source_object ? (await signGcsObjectUrl(env, String(row.source_object))).url : "",
        uploadUrl: (await signGcsObjectUrl(env, object, { method: "PUT", contentType: "audio/wav", expiresInSec: 3600 })).url,
      }, 200, origin);
    }
    const run = toDto(row);
    const audioUrl = run.status === "done" ? (await signGcsObjectUrl(env, object)).url : "";
    return send({ run: { ...run, audioUrl } }, 200, origin);
  } catch (error: any) {
    return send({ error: String(error?.message || error || "작업 상태를 읽지 못했습니다.") }, 500, origin);
  }
};

export const onRequestPost: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get("Origin");
  try {
    const ctx = await open(request, env);
    if (!("sql" in ctx) || !ctx.sql) return send({ error: ctx.error }, ctx.status, origin);
    const body: any = await request.json().catch(() => ({}));
    if (body?.action === "report") {
      const result = await reportRun(ctx.sql, ctx.userId, body);
      return result.ok ? send({ ok: true }, 200, origin) : send({ error: result.error }, result.status, origin);
    }
    if (body?.action !== "start") return send({ error: "action이 필요합니다." }, 400, origin);
    const start = normalizeStart(body);
    if (!start.ok) return send({ error: start.error }, 400, origin);
    const userRoot = buildUserRoot(resolveGcsEnv(env).basePrefix, ctx.userId);
    const result = await startRun(ctx.sql, env, {
      userId: ctx.userId,
      origin: new URL(request.url).origin,
      task: start.task,
      sourceRunId: start.sourceRunId,
      options: start.options,
      objectNameFor: (id) => buildSoundObjectName(userRoot, "music", "music-studio", id, "wav"),
    });
    if (!result.ok) return send({ error: result.error, ...("run" in result ? { run: result.run } : {}) }, result.status, origin);
    return send({ ok: true, run: result.run }, 200, origin);
  } catch (error: any) {
    return send({ error: String(error?.message || error || "작업을 시작하지 못했습니다.") }, 500, origin);
  }
};
