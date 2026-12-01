// 뮤직 엔진(ACE-Step 1.5, Cloud Run Jobs nk-music-engine) 작업 한 건의 기록과 실행.
// 사이트가 행을 만들고 작업을 띄우면, 작업이 위임 토큰으로 입력을 읽고 곡을 저장한 뒤 보고한다.
import { issueSessionToken } from "../_shared/auth.js";
import { ensureSchemaOnce } from "../_shared/schema-marks.js";
import { runCloudRunJob } from "../agent/_motion-cloud";

type SqlFn = (sql: string, params?: any[]) => Promise<any[]>;

export const MUSIC_JOB = "projects/arboreal-lane-477616-d4/locations/asia-southeast1/jobs/nk-music-engine";
// 작업 제한 20분 + GPU 를 기다리는 시간
const TOKEN_TTL_SEC = 60 * 60;
// 작업은 30초마다 살아 있다고 알린다. GPU 자리를 기다리는 동안은 보고가 없다.
const STALE_MS = 15 * 60 * 1000;
const PHASES = ["start", "load", "generate", "save"];
const SOURCE_TASKS = ["cover", "repaint", "extract", "lego", "complete"];
const TASKS = ["text2music", ...SOURCE_TASKS];

async function runMusicStudioDdl(sql: SqlFn) {
  await sql(`CREATE TABLE IF NOT EXISTS music_studio_runs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id text NOT NULL,
    task text NOT NULL,
    options jsonb NOT NULL DEFAULT '{}'::jsonb,
    source_object text,
    object_name text NOT NULL DEFAULT '',
    status text NOT NULL DEFAULT 'queued',
    phase text NOT NULL DEFAULT 'start',
    error text,
    output jsonb NOT NULL DEFAULT '{}'::jsonb,
    execution text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz
  )`);
  await sql("CREATE INDEX IF NOT EXISTS idx_music_studio_runs_user ON music_studio_runs(user_id, created_at DESC)");
}

export function ensureMusicStudioSchema(sql: SqlFn) {
  return ensureSchemaOnce(sql, "music_studio_runs_v1", runMusicStudioDdl);
}

const isUuid = (value: unknown) => /^[0-9a-f-]{36}$/i.test(String(value || ""));
export const isFinished = (row: any) => row?.status === "done" || row?.status === "error";

export function isStale(row: any, now = Date.now()) {
  return !isFinished(row) && now - Date.parse(String(row?.updated_at || "")) > STALE_MS;
}

export async function getRun(sql: SqlFn, userId: string, id: string) {
  if (!isUuid(id)) return null;
  const rows = await sql("SELECT * FROM music_studio_runs WHERE id = $1 AND user_id = $2 LIMIT 1", [id, userId]);
  return rows[0] || null;
}

export function toDto(row: any) {
  const stale = isStale(row);
  return {
    id: String(row.id),
    task: String(row.task),
    status: stale ? "error" : String(row.status),
    phase: String(row.phase),
    error: stale ? "music_engine_stale" : String(row.error || ""),
    output: row.output && typeof row.output === "object" ? row.output : {},
    options: row.options && typeof row.options === "object" ? row.options : {},
    createdAt: row.created_at,
    finishedAt: row.finished_at || null,
  };
}

const num = (value: unknown, min: number, max: number) => {
  if (value === undefined || value === null || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : undefined;
};

export function normalizeStart(body: any): { ok: true; task: string; sourceRunId: string; options: Record<string, unknown> } | { ok: false; error: string } {
  const task = String(body?.task || "");
  if (!TASKS.includes(task)) return { ok: false, error: "task가 올바르지 않습니다." };
  const sourceRunId = isUuid(body?.sourceRunId) ? String(body.sourceRunId) : "";
  if (SOURCE_TASKS.includes(task) && !sourceRunId) return { ok: false, error: "sourceRunId가 필요합니다." };
  const raw = body?.options || {};
  const options: Record<string, unknown> = {
    caption: String(raw.caption || "").slice(0, 512),
    lyrics: String(raw.lyrics || "").slice(0, 4096),
    language: /^[a-z]{2,3}$/.test(String(raw.language || "")) ? raw.language : "ko",
    instrumental: raw.instrumental === true,
    model: raw.model === "base" ? "base" : "turbo",
    key: raw.key ? String(raw.key).slice(0, 20) : undefined,
    instruction: raw.instruction ? String(raw.instruction).slice(0, 300) : undefined,
    bpm: num(raw.bpm, 30, 300),
    durationSec: num(raw.durationSec, 10, 300),
    coverStrength: num(raw.coverStrength, 0, 1),
    start: num(raw.start, 0, 600),
    end: num(raw.end, 0, 600),
    seed: num(raw.seed, 0, 2 ** 31 - 1),
  };
  if (task === "text2music" && !options.caption && !options.lyrics) return { ok: false, error: "곡 설명이나 가사가 필요합니다." };
  if (task === "repaint") {
    if (options.start === undefined || options.end === undefined || (options.end as number) <= (options.start as number)) {
      return { ok: false, error: "고칠 구간이 올바르지 않습니다." };
    }
  }
  return { ok: true, task, sourceRunId, options };
}

export async function startRun(sql: SqlFn, env: any, args: {
  userId: string; origin: string; task: string; sourceRunId: string; options: Record<string, unknown>; objectNameFor: (id: string) => string;
}) {
  const active = await sql("SELECT * FROM music_studio_runs WHERE user_id = $1 AND status IN ('queued','running') ORDER BY created_at DESC LIMIT 3", [args.userId]);
  for (const row of active) {
    // 한 번에 하나(GPU 값이 겹쳐 나가지 않게)
    if (!isStale(row)) return { ok: false as const, status: 409, error: "music_engine_busy", run: toDto(row) };
    await sql("UPDATE music_studio_runs SET status = 'error', error = 'music_engine_stale', finished_at = now(), updated_at = now() WHERE id = $1", [row.id]);
  }
  let sourceObject: string | null = null;
  if (args.sourceRunId) {
    const source = await getRun(sql, args.userId, args.sourceRunId);
    if (!source || source.status !== "done") return { ok: false as const, status: 404, error: "원본 곡을 찾을 수 없습니다." };
    sourceObject = String(source.object_name);
  }
  const id = crypto.randomUUID();
  const rows = await sql(
    "INSERT INTO music_studio_runs (id, user_id, task, options, source_object, object_name) VALUES ($1, $2, $3, $4::jsonb, $5, $6) RETURNING *",
    [id, args.userId, args.task, JSON.stringify(args.options), sourceObject, args.objectNameFor(id)],
  );
  try {
    const { token } = await issueSessionToken(args.userId, env, TOKEN_TTL_SEC, { persistent: false });
    const execution = await runCloudRunJob(env, MUSIC_JOB, { runId: id, token, origin: args.origin });
    await sql("UPDATE music_studio_runs SET execution = $2 WHERE id = $1", [id, execution]);
    return { ok: true as const, run: toDto(rows[0]) };
  } catch (error: any) {
    const message = String(error?.message || error || "뮤직 엔진을 시작하지 못했습니다.");
    await sql("UPDATE music_studio_runs SET status = 'error', error = $2, finished_at = now(), updated_at = now() WHERE id = $1", [id, message]);
    return { ok: false as const, status: 500, error: message };
  }
}

// 작업의 진행 보고. 끝난 작업은 더 바꾸지 않는다.
export async function reportRun(sql: SqlFn, userId: string, body: any) {
  const run = await getRun(sql, userId, String(body?.runId || ""));
  if (!run) return { ok: false as const, status: 404, error: "not_found" };
  if (isFinished(run)) return { ok: false as const, status: 409, error: "music_engine_finished" };
  const status = body?.status === "done" || body?.status === "error" ? body.status : "running";
  const phase = PHASES.includes(body?.phase) ? body.phase : run.phase;
  const output = body?.output && typeof body.output === "object" ? JSON.stringify(body.output).slice(0, 4000) : "{}";
  await sql(
    `UPDATE music_studio_runs SET status = $3, phase = $4, error = $5, output = $6::jsonb,
       finished_at = CASE WHEN $3 IN ('done','error') THEN now() ELSE NULL END, updated_at = now()
     WHERE id = $1 AND user_id = $2 AND status IN ('queued','running')`,
    [run.id, userId, status, phase, body?.error ? String(body.error).slice(0, 2000) : null, output],
  );
  return { ok: true as const };
}
