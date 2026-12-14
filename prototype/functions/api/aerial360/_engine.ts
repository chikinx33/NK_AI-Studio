// Aerial360(그림 한 장 → 360도 파노라마) 실행 기록과 작업. 약속 문서: Aerial360 저장소 docs/NK연동.md.
//
// 흐름: 브라우저가 원본·캔버스를 올린다(draft) → 사이트가 Atlas GPT 로 360도 틀을 그린다(틀은 여러 장, 사용자가 고른다)
//   → 고른 틀로 Cloud Run 작업 nk-aerial360(L4) 을 띄운다(queued) → 작업이 입력을 받아 보고하며 8K 파노라마를 서명 주소로 올린다(done).
// 보관(2026-12-14 엔케님): 초안(draft)과 완성본은 서로 다른 줄이다. 만들기는 초안을 바꾸지 않고 완성본 줄을 새로 만든다(draft_id 로 이어짐).
// 크레딧: 틀 한 장마다 aerial360_frame(Atlas 견적), 작업 한 번에 aerial360_render(작업이 보고한 GPU 시간). credit-rates.js·aerial360-pricing.js.
import { issueSessionToken } from "../_shared/auth.js";
import { ensureSchemaOnce } from "../_shared/schema-marks.js";
import { getGoogleAccessToken, resolveGcsEnv, signGcsObjectUrl } from "../_shared/gcs.js";
import { runCloudRunJob } from "../agent/_motion-cloud";
import { atlasCalculateUsd, recordCost, recordUnpriced } from "../_shared/usage-cost.ts";
import { atlasOutputs, atlasPredictionId, submitAtlasGeneration } from "../_shared/atlas-cloud";
import { settleCreditOperation, settleCreditOperationActual, settleDeferredCreditFromResponse } from "../_shared/credits";
import { creditsForUsd } from "../_shared/video-pricing.ts";
import { AERIAL360_FRAME_MODEL, AERIAL360_GPU, aerial360GpuUsd } from "../_shared/aerial360-pricing.js";

type SqlFn = (sql: string, params?: any[]) => Promise<any[]>;

export const AERIAL_JOB = "projects/arboreal-lane-477616-d4/locations/asia-southeast1/jobs/nk-aerial360";
// 작업 제한 15분(AERIAL360_GPU.maxSec) + GPU 자리를 기다리는 시간
const TOKEN_TTL_SEC = 90 * 60;
// 작업은 30초마다 살아 있다고 알린다. GPU 자리를 기다리는 동안은 보고가 없다.
const STALE_MS = 15 * 60 * 1000;
// 틀은 GPT 가 가끔 평범한 풍경화로 그려서 다시 그리게 한다. 한 실행에서 너무 많이는 못 그리게 막는다.
export const MAX_FRAMES = 6;
const PHASES = ["start", "load", "process", "save"];
export const RENDER_JOB_PREFIX = "aerial360:";
export const FRAME_JOB_PREFIX = "aerial360-frame:";
// Atlas 가 2:1 을 받지 않으면 가운데 띠(위 96줄~1184줄)를 2560×1088 로 보낸다(docs/NK연동.md).
export const FRAME_SIZE = "2560x1280";
export const BAND_SIZE = "2560x1088";
export const FRAME_BAND = Object.freeze({ top: 96, height: 1088, fullHeight: 1280 });
export const UPLOAD_LIMITS: Record<string, number> = { source: 25 * 1024 * 1024, canvas: 16 * 1024 * 1024, band: 16 * 1024 * 1024, thumb: 1024 * 1024 };
const IMAGE_TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
// 결과 파일(작업이 서명 PUT 주소로 올린다).
export const OUTPUTS: Record<string, string> = { "pano.png": "image/png", "pano.jpg": "image/jpeg", "pano_small.jpg": "image/jpeg" };

// Aerial360 저장소 aerial360/pipeline.py 의 ENGINE_PROMPT 그대로(바꾸면 엔진 쪽과 함께 바꾼다).
export const ENGINE_PROMPT =
  "The attached image is a 2:1 equirectangular (360-degree) panorama canvas. In its center there is an " +
  "already-placed picture, correctly projected into equirectangular space. Everything that is flat neutral gray " +
  "is empty. Fill ALL the gray area to complete a seamless 360-degree equirectangular panorama with an exact 2:1 " +
  "aspect ratio (largest 2:1 size available). Keep the placed picture where it is with the same size, content, " +
  "colors and art style; continue its horizon, sky, terrain and objects outward so its borders become invisible; " +
  "invent the rest of the surroundings (left, right, behind the viewer) as a believable continuation of the same " +
  "world in the same style and lighting. Top rows = zenith sky, bottom rows = ground directly under the viewer. " +
  "True equirectangular geometry: level horizon, content stretched horizontally toward the top and bottom edges, " +
  "left and right edges join seamlessly. Light sources only where the placed picture has them. No gray left, " +
  "no text, no frame.";

export function framePrompt(notes: string) {
  const n = String(notes || "").trim();
  return ENGINE_PROMPT + (n ? " Scene notes: " + n : "");
}

async function runAerialDdl(sql: SqlFn) {
  await sql(`CREATE TABLE IF NOT EXISTS aerial360_runs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id text NOT NULL,
    name text NOT NULL DEFAULT '',
    options jsonb NOT NULL DEFAULT '{}'::jsonb,
    root text NOT NULL,
    source_object text,
    canvas_object text,
    band_object text,
    frames jsonb NOT NULL DEFAULT '[]'::jsonb,
    frame_object text,
    frame_band jsonb,
    status text NOT NULL DEFAULT 'draft',
    phase text NOT NULL DEFAULT 'start',
    step integer NOT NULL DEFAULT 0,
    total integer NOT NULL DEFAULT 7,
    label text NOT NULL DEFAULT '',
    error text,
    output jsonb NOT NULL DEFAULT '{}'::jsonb,
    execution text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    finished_at timestamptz,
    deleted_at timestamptz
  )`);
  await sql("ALTER TABLE aerial360_runs ADD COLUMN IF NOT EXISTS draft_id uuid, ADD COLUMN IF NOT EXISTS thumb_object text");
  // 예전에는 만들기를 누르면 초안 줄이 그대로 완성본이 됐다. 그때 만든 것도 초안을 되살린다(id 를 정해 두어 두 번 돌아도 하나만 생긴다).
  await sql(`WITH made AS (
      SELECT * FROM aerial360_runs WHERE status <> 'draft' AND draft_id IS NULL AND deleted_at IS NULL AND jsonb_array_length(frames) > 0
    ), copied AS (
      INSERT INTO aerial360_runs (id, user_id, name, options, root, source_object, canvas_object, band_object, frames, status, created_at)
      SELECT md5('draft:' || id::text)::uuid, user_id, name, options, root, source_object, canvas_object, band_object, frames, 'draft', created_at FROM made
      ON CONFLICT (id) DO NOTHING
    )
    UPDATE aerial360_runs r SET draft_id = md5('draft:' || r.id::text)::uuid FROM made WHERE r.id = made.id`);
  await sql("CREATE INDEX IF NOT EXISTS idx_aerial360_runs_user ON aerial360_runs(user_id, created_at DESC)");
}

export function ensureAerialSchema(sql: SqlFn) {
  return ensureSchemaOnce(sql, "aerial360_runs_v2", runAerialDdl);
}

export const isUuid = (value: unknown) => /^[0-9a-f-]{36}$/i.test(String(value || ""));
const ACTIVE = ["queued", "running"];
export const isActive = (row: any) => ACTIVE.includes(String(row?.status));
export const isFinished = (row: any) => ["done", "error", "cancelled"].includes(String(row?.status));

export function isStale(row: any, now = Date.now()) {
  return isActive(row) && now - Date.parse(String(row?.updated_at || "")) > STALE_MS;
}

const num = (value: unknown, min: number, max: number, fallback: number) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** 자리 맞추기 값(약속 범위: hfov 20~160, pitch -90~60)과 장면 설명. */
export function normalizeOptions(raw: any) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    hfov: Math.round(num(src.hfov, 20, 160, 70) * 10) / 10,
    pitch: Math.round(num(src.pitch, -90, 60, -20) * 10) / 10,
    notes: String(src.notes || "").trim().slice(0, 600),
    fixNadir: src.fixNadir === true,
  };
}

function framesOf(row: any): any[] {
  const v = typeof row?.frames === "string" ? JSON.parse(row.frames) : row?.frames;
  return Array.isArray(v) ? v : [];
}

// DB 시각("2026-12-11 14:19:57.69+00")을 어느 브라우저나 읽는 ISO 로(사파리는 옛 형식을 못 읽는다).
const iso = (v: unknown) => {
  if (!v) return null;
  const t = Date.parse(String(v).replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00"));
  return Number.isFinite(t) ? new Date(t).toISOString() : String(v);
};

export function toDto(row: any) {
  const stale = isStale(row);
  return {
    id: String(row.id),
    name: String(row.name || ""),
    status: stale ? "error" : String(row.status),
    phase: String(row.phase || ""),
    step: Number(row.step) || 0,
    total: Number(row.total) || 7,
    label: String(row.label || ""),
    error: stale ? "aerial360_stale" : String(row.error || ""),
    options: row.options && typeof row.options === "object" ? row.options : {},
    draftId: row.draft_id ? String(row.draft_id) : "",
    hasThumb: !!row.thumb_object,
    hasSource: !!row.source_object,
    hasCanvas: !!row.canvas_object,
    frames: framesOf(row).map((f) => ({ id: String(f.id), status: String(f.status), band: f.band || null, notes: String(f.notes || ""), error: String(f.error || ""), chosen: !!row.frame_object && row.frame_object === f.object })),
    output: row.output && typeof row.output === "object" ? row.output : {},
    createdAt: iso(row.created_at),
    startedAt: iso(row.started_at),
    finishedAt: iso(row.finished_at),
  };
}

export async function getRun(sql: SqlFn, userId: string, id: string) {
  if (!isUuid(id)) return null;
  const rows = await sql("SELECT * FROM aerial360_runs WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL LIMIT 1", [id, userId]);
  return rows[0] || null;
}

export const LIST_PAGE = 24;
/** 내 보관함. draft = 틀까지 그린 초안, made = 만들기를 누른 완성본(멈춘 것은 뺀다). */
export async function listRuns(sql: SqlFn, env: any, userId: string, kind: string, offset: number) {
  const where = kind === "draft"
    ? `status = 'draft' AND (frames @> '[{"status":"done"}]'::jsonb OR frames @> '[{"status":"processing"}]'::jsonb)`
    : "status NOT IN ('draft','cancelled')";
  const found = await sql(
    `SELECT * FROM aerial360_runs WHERE user_id = $1 AND deleted_at IS NULL AND ${where} ORDER BY created_at DESC, id LIMIT ${LIST_PAGE + 1} OFFSET $2`,
    [userId, Math.max(0, Math.trunc(Number(offset)) || 0)],
  );
  const rows = found.slice(0, LIST_PAGE);
  if (kind === "draft") {
    // 창을 닫은 사이 다 그려진 틀을 여기서도 거둔다(Atlas 결과 주소는 오래가지 않는다). 한 번에 셋까지.
    let checked = 0;
    for (let i = 0; i < rows.length && checked < 3; i += 1) {
      if (!framesOf(rows[i]).some((f) => f.status === "processing")) continue;
      rows[i] = await refreshFrames(sql, env, rows[i]);
      checked += 1;
    }
  } else await closeStale(sql, env, rows);
  return { runs: rows.map(toDto), more: found.length > LIST_PAGE };
}

export async function createRun(sql: SqlFn, args: { userId: string; rootFor: (id: string) => string; name: string; options: any }) {
  const id = crypto.randomUUID();
  const rows = await sql(
    "INSERT INTO aerial360_runs (id, user_id, name, options, root) VALUES ($1, $2, $3, $4::jsonb, $5) RETURNING *",
    [id, args.userId, String(args.name || "").trim().slice(0, 80), JSON.stringify(normalizeOptions(args.options)), args.rootFor(id)],
  );
  return rows[0];
}

/** 브라우저가 보낸 원본·캔버스·띠를 사용자 폴더에 저장한다(틀을 그리기 전에만). */
export async function saveUpload(sql: SqlFn, env: any, row: any, kind: string, contentType: string, bytes: ArrayBuffer) {
  if (!(kind in UPLOAD_LIMITS)) return { ok: false as const, status: 400, error: "aerial360_bad_upload_kind" };
  if (row.status !== "draft") return { ok: false as const, status: 409, error: "aerial360_not_draft" };
  const type = String(contentType || "").split(";")[0].trim().toLowerCase();
  const ext = IMAGE_TYPES[type];
  if (!ext || (kind === "thumb" ? type !== "image/jpeg" : kind !== "source" && type !== "image/png")) return { ok: false as const, status: 415, error: "aerial360_bad_image_type" };
  if (!bytes.byteLength) return { ok: false as const, status: 400, error: "aerial360_empty_upload" };
  if (bytes.byteLength > UPLOAD_LIMITS[kind]) return { ok: false as const, status: 413, error: "aerial360_upload_too_large" };
  if ((kind === "canvas" || kind === "band") && framesOf(row).length) return { ok: false as const, status: 409, error: "aerial360_frames_exist" };
  const object = `${row.root}/${kind}.${ext}`;
  await putObject(env, object, type, bytes);
  const column = `${kind}_object`;   // kind 는 위에서 UPLOAD_LIMITS 로 걸렀다
  await sql(`UPDATE aerial360_runs SET ${column} = $3, updated_at = now() WHERE id = $1 AND user_id = $2`, [row.id, row.user_id, object]);
  return { ok: true as const, object };
}

async function putObject(env: any, object: string, contentType: string, bytes: ArrayBuffer | Uint8Array) {
  const signed = await signGcsObjectUrl(env, object, { method: "PUT", contentType, expiresInSec: 600 });
  const res = await fetch(signed.url, { method: "PUT", headers: { "Content-Type": contentType }, body: bytes });
  if (!res.ok) throw new Error(`aerial360_storage_put_${res.status}`);
}

// Atlas 가 크기 값을 거절했는지(요청 형식 오류). 그때만 띠로 다시 보낸다. 다른 실패(안전 검사·잔액)는 그대로 알린다.
export function isSizeRejection(message: string) {
  const m = String(message || "");
  return /atlas_image_error:(400|422):/.test(m) && /size|resolution|dimension|aspect/i.test(m);
}

/**
 * 360도 틀 한 장을 Atlas 에 제출한다(기다리지 않는다 — Cloudflare 100초 제한). 결과는 상태 조회 때 refreshFrames 가 받는다.
 * 먼저 2:1(2560×1280)로 보내고, 크기를 거절하면 띠(2560×1088)로 보낸다.
 */
export async function submitFrame(sql: SqlFn, env: any, row: any, notesRaw: unknown) {
  if (row.status !== "draft") return { ok: false as const, status: 409, error: "aerial360_not_draft" };
  if (!row.source_object || !row.canvas_object) return { ok: false as const, status: 409, error: "aerial360_upload_missing" };
  const frames = framesOf(row);
  if (frames.some((f) => f.status === "processing")) return { ok: false as const, status: 409, error: "aerial360_frame_busy" };
  if (frames.length >= MAX_FRAMES) return { ok: false as const, status: 409, error: "aerial360_too_many_frames" };
  const apiKey = String(env?.ATLASCLOUD_API_KEY || "").trim();
  if (!apiKey) return { ok: false as const, status: 500, error: "Missing ATLASCLOUD_API_KEY" };
  const notes = String(notesRaw ?? row.options?.notes ?? "").trim().slice(0, 600);
  const prompt = framePrompt(notes);
  const attempt = async (object: string, size: string) => {
    const body: Record<string, unknown> = {
      model: AERIAL360_FRAME_MODEL,
      prompt,
      images: [(await signGcsObjectUrl(env, object, { expiresInSec: 3600 })).url],
      size,
      quality: "high",
      output_format: "png",
    };
    const quotedUsd = await atlasCalculateUsd(apiKey, body);
    const result = await submitAtlasGeneration(apiKey, "image", body);
    return { result, quotedUsd };
  };
  let band: any = null;
  let sent: { result: any; quotedUsd: number | null };
  try {
    sent = await attempt(String(row.canvas_object), FRAME_SIZE);
  } catch (error: any) {
    const message = String(error?.message || error);
    if (!isSizeRejection(message) || !row.band_object) return { ok: false as const, status: 500, error: message.slice(0, 500) };
    // 2:1 을 받지 않는다 → 띠로 다시(작업에 frameBand 를 알린다)
    console.log("[aerial360] atlas_size_rejected_2to1", message.slice(0, 300));
    band = { ...FRAME_BAND };
    try {
      sent = await attempt(String(row.band_object), BAND_SIZE);
    } catch (error2: any) {
      return { ok: false as const, status: 500, error: String(error2?.message || error2).slice(0, 500) };
    }
  }
  const predictionId = atlasPredictionId(sent.result);
  if (!predictionId) return { ok: false as const, status: 500, error: "atlas_image_no_prediction_id" };
  if (sent.quotedUsd === null) recordUnpriced(env, "atlas_image", { model: AERIAL360_FRAME_MODEL, reason: "calculate_unavailable" });
  else recordCost(env, "atlas_image", sent.quotedUsd, { model: AERIAL360_FRAME_MODEL, size: band ? BAND_SIZE : FRAME_SIZE });
  const frame = { id: predictionId, status: "processing", band, notes, object: "", error: "", at: new Date().toISOString() };
  // 동기 모드처럼 바로 결과가 온 경우도 상태 조회가 같은 길로 받는다.
  const rows = await sql(
    "UPDATE aerial360_runs SET frames = frames || $3::jsonb, updated_at = now() WHERE id = $1 AND user_id = $2 RETURNING *",
    [row.id, row.user_id, JSON.stringify([frame])],
  );
  return { ok: true as const, run: rows[0] || row, jobId: FRAME_JOB_PREFIX + predictionId, frame };
}

async function fetchAtlasPrediction(apiKey: string, predictionId: string) {
  const res = await fetch(`https://api.atlascloud.ai/api/v1/model/prediction/${encodeURIComponent(predictionId)}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(15_000),
  });
  const json: any = await res.json().catch(() => ({}));
  return json;
}

/** 그리는 중인 틀을 Atlas 에 한 번 묻는다. 끝났으면 사용자 폴더로 옮기고 크레딧을 확정(실패면 환불)한다. */
export async function refreshFrames(sql: SqlFn, env: any, row: any) {
  const frames = framesOf(row);
  const pending = frames.filter((f) => f.status === "processing");
  if (!pending.length) return row;
  const apiKey = String(env?.ATLASCLOUD_API_KEY || "").trim();
  if (!apiKey) return row;
  let changed = false;
  for (const frame of pending) {
    try {
      const json = await fetchAtlasPrediction(apiKey, String(frame.id));
      const data = json?.data && typeof json.data === "object" ? json.data : json;
      const status = String(data?.status || "").toLowerCase();
      const outputs = atlasOutputs(json);
      if (["completed", "succeeded", "success"].includes(status) && outputs[0]) {
        const index = frames.indexOf(frame) + 1;
        const res = await fetch(outputs[0], { signal: AbortSignal.timeout(60_000) });
        if (!res.ok) throw new Error(`atlas_output_fetch_${res.status}`);
        const type = String(res.headers.get("content-type") || "image/png").split(";")[0].trim();
        const ext = IMAGE_TYPES[type] || "png";
        const object = `${row.root}/frame-${index}.${ext}`;
        await putObject(env, object, IMAGE_TYPES[type] ? type : "image/png", await res.arrayBuffer());
        Object.assign(frame, { status: "done", object });
        changed = true;
        await settleDeferredCreditFromResponse(env, row.user_id, FRAME_JOB_PREFIX + frame.id, new Response(JSON.stringify({ status: "completed" })));
      } else if (["failed", "error", "cancelled", "canceled", "expired", "rejected", "timeout"].includes(status)) {
        Object.assign(frame, { status: "error", error: String(data?.error || data?.message || status).slice(0, 500) });
        changed = true;
        await settleDeferredCreditFromResponse(env, row.user_id, FRAME_JOB_PREFIX + frame.id, new Response(JSON.stringify({ status: "failed" })));
      } else if (Date.now() - Date.parse(String(frame.at || "")) > 20 * 60 * 1000) {
        // 20분이 지나도 안 끝난 틀은 버린다(크레딧은 정기 정산이 Atlas 결과로 맞춘다).
        Object.assign(frame, { status: "error", error: "atlas_frame_timeout" });
        changed = true;
      }
    } catch (error: any) {
      console.log("[aerial360] frame_check_failed", String(frame.id), String(error?.message || error).slice(0, 200));
    }
  }
  if (!changed) return row;
  const rows = await sql(
    "UPDATE aerial360_runs SET frames = $3::jsonb, updated_at = now() WHERE id = $1 AND user_id = $2 RETURNING *",
    [row.id, row.user_id, JSON.stringify(frames)],
  );
  return rows[0] || row;
}

/** 오래 보고가 없는 작업을 실패로 닫고 GPU 예약을 돌려준다. */
export async function closeStale(sql: SqlFn, env: any, rows: any[]) {
  for (const row of rows) {
    if (!isStale(row)) continue;
    await sql("UPDATE aerial360_runs SET status = 'error', error = 'aerial360_stale', finished_at = now(), updated_at = now() WHERE id = $1 AND status IN ('queued','running')", [row.id]);
    await settleRender(sql, env, row, "release", 0);
  }
}

/** 고른 틀로 완성본을 만든다. 초안은 그대로 두고 새 줄을 만들어 GPU 작업을 띄운다. 한 사람당 한 번에 하나. */
export async function startRun(sql: SqlFn, env: any, args: { userId: string; origin: string; row: any; frameId: string; fixNadir?: boolean }) {
  const row = args.row;
  if (row.status !== "draft") return { ok: false as const, status: 409, error: "aerial360_not_draft" };
  const frame = framesOf(row).find((f) => String(f.id) === String(args.frameId));
  if (!frame || frame.status !== "done" || !frame.object) return { ok: false as const, status: 409, error: "aerial360_frame_not_ready" };
  const active = await sql("SELECT * FROM aerial360_runs WHERE user_id = $1 AND status IN ('queued','running') ORDER BY created_at DESC LIMIT 3", [args.userId]);
  await closeStale(sql, env, active);
  const busy = active.find((r: any) => !isStale(r));
  if (busy) return { ok: false as const, status: 409, error: "aerial360_busy", run: toDto(busy) };
  const options = { ...(row.options || {}), notes: String(frame.notes || ""), fixNadir: args.fixNadir === true };
  const id = crypto.randomUUID();
  const rows = await sql(
    `INSERT INTO aerial360_runs (id, user_id, name, options, root, source_object, frames, frame_object, frame_band, thumb_object, draft_id, status)
     SELECT $1::uuid, $2::text, $3::text, $4::jsonb, $5::text, $6::text, $7::jsonb, $8::text, $9::jsonb, $10::text, $11::uuid, 'queued'
     WHERE NOT EXISTS (SELECT 1 FROM aerial360_runs WHERE user_id = $2::text AND status IN ('queued','running')) RETURNING *`,
    [id, args.userId, String(row.name || ""), JSON.stringify(options), String(row.root).replace(/[^/]+$/, id), row.source_object, JSON.stringify([frame]),
      frame.object, frame.band ? JSON.stringify(frame.band) : null, row.thumb_object || null, row.id],
  );
  if (!rows[0]) return { ok: false as const, status: 409, error: "aerial360_busy" };
  try {
    const { token } = await issueSessionToken(args.userId, env, TOKEN_TTL_SEC, { persistent: false });
    const execution = await runCloudRunJob(env, AERIAL_JOB, { runId: id, token, origin: args.origin, timeoutSec: AERIAL360_GPU.maxSec });
    const updated = await sql("UPDATE aerial360_runs SET execution = $2 WHERE id = $1 RETURNING *", [id, execution]);
    return { ok: true as const, run: toDto(updated[0] || rows[0]), jobId: RENDER_JOB_PREFIX + id };
  } catch (error: any) {
    const message = String(error?.message || error || "aerial360_job_start_failed");
    // 시작도 못 한 완성본은 보관함에 남기지 않는다(초안은 그대로 있어 바로 다시 누를 수 있다).
    await sql("UPDATE aerial360_runs SET status = 'error', error = $2, finished_at = now(), updated_at = now(), deleted_at = now() WHERE id = $1", [id, message.slice(0, 2000)]);
    // 작업 번호를 돌려주지 않으면 크레딧 래퍼가 예약을 환불한다.
    return { ok: false as const, status: 500, error: message };
  }
}

/** GPU 예약 정산: 끝나면 보고한 시간으로, 실패·멈춤 없이 끊기면 환불. 마스터는 예약이 없어 아무 일도 없다. */
export async function settleRender(sql: SqlFn, env: any, row: any, action: "actual" | "release", seconds: number) {
  try {
    const ops = await sql(
      "SELECT id FROM credit_operations WHERE user_id = $1 AND provider_job_id = $2 AND status = 'reserved' ORDER BY created_at DESC LIMIT 1",
      [row.user_id, RENDER_JOB_PREFIX + row.id],
    );
    const opId = ops[0]?.id ? String(ops[0].id) : "";
    if (!opId) return null;
    if (action === "release") return await settleCreditOperation(env, row.user_id, opId, "release", RENDER_JOB_PREFIX + row.id);
    const usd = aerial360GpuUsd(seconds);
    return await settleCreditOperationActual(env, row.user_id, opId, creditsForUsd(usd), { gpuSeconds: seconds, providerUsd: usd }, RENDER_JOB_PREFIX + row.id);
  } catch (error: any) {
    // credit_operations 가 아직 없는 DB(크레딧을 한 번도 쓰지 않은 환경)도 작업 기록은 이어간다.
    console.log("[aerial360] settle_failed", String(row.id), String(error?.message || error).slice(0, 200));
    return null;
  }
}

/** 작업의 진행 보고. 끝난 작업은 더 바꾸지 않는다(404·409 를 받으면 작업이 보고를 멈춘다). */
export async function reportRun(sql: SqlFn, env: any, userId: string, body: any) {
  const run = await getRun(sql, userId, String(body?.runId || ""));
  if (!run) return { ok: false as const, status: 404, error: "not_found" };
  if (isFinished(run) || run.status === "draft") return { ok: false as const, status: 409, error: "aerial360_finished" };
  const status = body?.status === "done" || body?.status === "error" ? body.status : "running";
  const phase = PHASES.includes(body?.phase) ? body.phase : run.phase;
  const step = Number.isFinite(Number(body?.step)) ? Math.max(0, Math.min(20, Math.trunc(Number(body.step)))) : Number(run.step) || 0;
  const total = Number.isFinite(Number(body?.total)) && Number(body.total) > 0 ? Math.min(20, Math.trunc(Number(body.total))) : Number(run.total) || 7;
  const label = body?.label !== undefined ? String(body.label).slice(0, 80) : String(run.label || "");
  const output = body?.output && typeof body.output === "object" ? JSON.stringify(body.output).slice(0, 4000) : JSON.stringify(run.output || {});
  const rows = await sql(
    `UPDATE aerial360_runs SET status = $3, phase = $4, step = $5, total = $6, label = $7, error = $8, output = $9::jsonb,
       started_at = COALESCE(started_at, now()),
       finished_at = CASE WHEN $3 IN ('done','error') THEN now() ELSE NULL END, updated_at = now()
     WHERE id = $1 AND user_id = $2 AND status IN ('queued','running') RETURNING *`,
    [run.id, userId, status, phase, step, total, label, body?.error ? String(body.error).slice(0, 2000) : null, output],
  );
  if (!rows[0]) return { ok: false as const, status: 409, error: "aerial360_finished" };
  if (status === "done") await settleRender(sql, env, run, "actual", Number(body?.output?.seconds?.total) || 0);
  if (status === "error") await settleRender(sql, env, run, "release", 0);
  return { ok: true as const };
}

/** 사용자가 멈춘다. 클라우드 작업도 멈추고, 이미 GPU 가 돈 시간만큼만 받는다. */
export async function cancelRun(sql: SqlFn, env: any, row: any) {
  if (!isActive(row)) return { ok: false as const, status: 409, error: "aerial360_not_running" };
  const rows = await sql(
    "UPDATE aerial360_runs SET status = 'cancelled', error = 'cancelled', finished_at = now(), updated_at = now() WHERE id = $1 AND user_id = $2 AND status IN ('queued','running') RETURNING *",
    [row.id, row.user_id],
  );
  if (!rows[0]) return { ok: false as const, status: 409, error: "aerial360_not_running" };
  if (row.execution) await cancelExecution(env, String(row.execution)).catch((e) => console.log("[aerial360] cancel_execution_failed", String(e?.message || e).slice(0, 200)));
  const ran = row.started_at ? Math.max(0, (Date.now() - Date.parse(String(row.started_at))) / 1000) : 0;
  await settleRender(sql, env, row, ran > 0 ? "actual" : "release", ran);
  return { ok: true as const, run: toDto(rows[0]) };
}

async function cancelExecution(env: any, execution: string) {
  if (!/^projects\/[^/]+\/locations\/[^/]+\/jobs\/[^/]+\/executions\/[^/]+$/.test(execution)) return;
  const gcs = resolveGcsEnv(env);
  const accessToken = await getGoogleAccessToken({ clientEmail: gcs.clientEmail, privateKeyPem: gcs.privateKeyRaw, scope: "https://www.googleapis.com/auth/cloud-platform" });
  const res = await fetch(`https://run.googleapis.com/v2/${execution}:cancel`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: "{}",
  });
  if (!res.ok) throw new Error(`cancel_http_${res.status}`);
}

/** 작업이 읽는 입력(docs/NK연동.md 「입력 받기」). */
export async function jobInput(env: any, row: any) {
  const sign = (object: string) => signGcsObjectUrl(env, object, { expiresInSec: 2 * 3600 }).then((s: any) => s.url);
  const uploads: Record<string, string> = {};
  for (const [name, type] of Object.entries(OUTPUTS)) {
    uploads[name] = (await signGcsObjectUrl(env, `${row.root}/${name}`, { method: "PUT", contentType: type, expiresInSec: 2 * 3600 })).url;
  }
  const o = row.options || {};
  return {
    sourceUrl: await sign(String(row.source_object)),
    frameUrl: await sign(String(row.frame_object)),
    frameBand: row.frame_band || null,
    options: { hfov: Number(o.hfov), pitch: Number(o.pitch), notes: String(o.notes || ""), fixNadir: o.fixNadir === true },
    uploads,
  };
}

/** 브라우저가 볼 파일 이름 → 저장 경로. 화면은 사이트를 거쳐 받는다(WebGL 텍스처는 같은 출처여야 한다). */
export function fileObject(row: any, name: string): string {
  const n = String(name || "");
  if (n === "source") return String(row.source_object || "");
  if (n === "canvas") return String(row.canvas_object || "");
  if (n === "thumb") return String(row.thumb_object || "");
  const m = n.match(/^frame-(\d{1,2})$/);
  if (m) {
    const f = framesOf(row)[Number(m[1]) - 1];
    return f && f.status === "done" ? String(f.object || "") : "";
  }
  if (n in OUTPUTS) return row.status === "done" ? `${row.root}/${n}` : "";
  return "";
}
