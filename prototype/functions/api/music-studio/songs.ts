// /api/music-studio/songs — 작곡 화면의 곡 저장(마스터 계정 전용)
// GET → 곡 목록 / GET ?id=… → 곡 하나
// POST { id?, version?, title, data } → 저장. 다른 곳에서 먼저 저장했으면 409
// POST { action: "delete", id } → 목록에서 뺀다(행은 남는다)
import { authorizeRequest } from "../_shared/auth.js";
import { requireMaster } from "../_shared/admin-users";
import { ensureSchemaOnce } from "../_shared/schema-marks.js";
import { sanitizeUserId } from "../_shared/storage";
import { corsHeaders, getSql, send } from "../sound/_shared";

type PagesFunction = (ctx: { request: Request; env: any }) => Promise<Response>;

const MAX_BYTES = 4_000_000;
const isUuid = (value: unknown) => /^[0-9a-f-]{36}$/i.test(String(value || ""));

async function runMusicSongsDdl(sql: any) {
  await sql(`CREATE TABLE IF NOT EXISTS music_studio_songs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id text NOT NULL,
    title text NOT NULL DEFAULT '',
    data jsonb NOT NULL,
    version integer NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz
  )`);
  await sql("CREATE INDEX IF NOT EXISTS idx_music_studio_songs_user ON music_studio_songs(user_id, updated_at DESC)");
}

export function normalizeSong(body: any) {
  const data = body?.data;
  if (!data || typeof data !== "object" || Array.isArray(data) || data.v !== 1) return { ok: false as const, error: "data가 필요합니다." };
  const json = JSON.stringify(data);
  if (json.length > MAX_BYTES) return { ok: false as const, error: "music_song_too_big" };
  const id = body?.id == null || body.id === "" ? "" : String(body.id);
  if (id && !isUuid(id)) return { ok: false as const, error: "id가 올바르지 않습니다." };
  const version = Number(body?.version);
  if (id && !(Number.isInteger(version) && version > 0)) return { ok: false as const, error: "version이 필요합니다." };
  return { ok: true as const, id, version, title: String(body?.title || "").trim().slice(0, 80), json };
}

async function open(request: Request, env: any) {
  const auth = await authorizeRequest(request, env);
  if (!auth.ok) return { error: auth.error, status: auth.status };
  if (!requireMaster(env, auth.userId)) return { error: "music_studio_master_only", status: 403 };
  const sql = getSql(env);
  if (!sql) return { error: "DB를 사용할 수 없습니다.", status: 503 };
  await ensureSchemaOnce(sql, "music_studio_songs_v1", runMusicSongsDdl);
  return { sql, userId: sanitizeUserId(auth.userId) };
}

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: corsHeaders(request.headers.get("Origin")) });

export const onRequestGet: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get("Origin");
  try {
    const ctx = await open(request, env);
    if (!("sql" in ctx) || !ctx.sql) return send({ error: ctx.error }, ctx.status, origin);
    const id = new URL(request.url).searchParams.get("id");
    if (!id) {
      const rows = await ctx.sql(
        "SELECT id, title, version, updated_at FROM music_studio_songs WHERE user_id = $1 AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 200",
        [ctx.userId],
      );
      return send({ songs: rows.map((r: any) => ({ id: r.id, title: r.title, version: r.version, updatedAt: r.updated_at })) }, 200, origin);
    }
    const rows = isUuid(id)
      ? await ctx.sql("SELECT id, title, version, data, updated_at FROM music_studio_songs WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL", [id, ctx.userId])
      : [];
    if (!rows[0]) return send({ error: "not_found" }, 404, origin);
    const r = rows[0];
    const data = typeof r.data === "string" ? JSON.parse(r.data) : r.data;
    return send({ song: { id: r.id, title: r.title, version: r.version, data, updatedAt: r.updated_at } }, 200, origin);
  } catch (error: any) {
    return send({ error: String(error?.message || error || "곡을 읽지 못했습니다.") }, 500, origin);
  }
};

export const onRequestPost: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get("Origin");
  try {
    const ctx = await open(request, env);
    if (!("sql" in ctx) || !ctx.sql) return send({ error: ctx.error }, ctx.status, origin);
    const body: any = await request.json().catch(() => ({}));
    if (body?.action === "delete") {
      if (!isUuid(body.id)) return send({ error: "id가 올바르지 않습니다." }, 400, origin);
      const rows = await ctx.sql(
        "UPDATE music_studio_songs SET deleted_at = now() WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL RETURNING id",
        [body.id, ctx.userId],
      );
      return rows[0] ? send({ ok: true }, 200, origin) : send({ error: "not_found" }, 404, origin);
    }
    const song = normalizeSong(body);
    if (!song.ok) return send({ error: song.error }, 400, origin);
    if (!song.id) {
      const rows = await ctx.sql(
        "INSERT INTO music_studio_songs (user_id, title, data) VALUES ($1, $2, $3::jsonb) RETURNING id, version, updated_at",
        [ctx.userId, song.title, song.json],
      );
      return send({ ok: true, id: rows[0].id, version: rows[0].version, updatedAt: rows[0].updated_at }, 200, origin);
    }
    const rows = await ctx.sql(
      `UPDATE music_studio_songs SET title = $3, data = $4::jsonb, version = version + 1, updated_at = now()
       WHERE id = $1 AND user_id = $2 AND version = $5 AND deleted_at IS NULL RETURNING id, version, updated_at`,
      [song.id, ctx.userId, song.title, song.json, song.version],
    );
    if (rows[0]) return send({ ok: true, id: rows[0].id, version: rows[0].version, updatedAt: rows[0].updated_at }, 200, origin);
    const current = await ctx.sql("SELECT version FROM music_studio_songs WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL", [song.id, ctx.userId]);
    return current[0] ? send({ error: "music_song_conflict", version: current[0].version }, 409, origin) : send({ error: "not_found" }, 404, origin);
  } catch (error: any) {
    return send({ error: String(error?.message || error || "곡을 저장하지 못했습니다.") }, 500, origin);
  }
};
