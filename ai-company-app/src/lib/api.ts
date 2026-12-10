import { dispatchUiAction } from "./uiActions";
import { readStorage, readUserStorage, writeUserStorage } from "./safeStorage";
import type { AgentVideoContribution, AgentVideoSpec } from "../remotion/spec";
import type { SkillArtifact, SkillJob, SkillJobInput } from "./skillJobs";

export interface StatusInfo {
  forbidden?: boolean; // AI 회사 이용 권한 없음(403)
  /** 서버가 잰 소요 시간(ms). 느린 부팅의 원인(파일 저장소 vs DB)을 화면에서 바로 볼 수 있게 한다. */
  timing?: { totalMs: number; authMs: number; permMs: number; claudeMs: number; dbMs: number };
  company: string;
  llmMode: "auto" | "cloud" | "local";
  workMode: "on" | "off";
  autonomous: boolean;
  resolvedBackend: "local" | "cloud";
  reason: string;
  localModel: string; // 전역 로컬 모델 설정 ("auto" 또는 모델명)
  ollama: {
    up: boolean;
    models: string[];
    chatModels: string[]; // 채팅 가능 모델(임베딩 전용 제외) — 선택 버튼용
    loaded: string[];
    autoModel: string | null; // auto 모드가 고를 모델
  };
  cloud: { configured: boolean };
  ceoModel: string;
  agentCount: number;
}

export interface CreateAgentVideoInput {
  prompt: string;
  durationSec: number;
  aspectRatio: "16:9" | "9:16" | "1:1";
  audience: string;
  tone: string;
  style: string;
  // 연출 트랙(motion-kit/KIT.md 4절) — 서버 agent-video.ts 가 auto|pop|editorial 로 정리해 저장
  motionStyle?: "auto" | "pop" | "editorial";
  skillCategoryId?: string;
  skillId?: string;
  invocationMode?: "agent" | "manual";
}

export interface CreateAgentVideoResult {
  spec: AgentVideoSpec;
  contributions: AgentVideoContribution[];
  work: CompanyWorkItem | null;
}

export interface CompanyWorkItem {
  id: string;
  user_id: string;
  conversation_id: string;
  title: string;
  work_type: string;
  status: "working" | "completed" | "error";
  request_text: string;
  result_summary: string;
  metadata: {
    input?: CreateAgentVideoInput;
    spec?: AgentVideoSpec;
    contributions?: AgentVideoContribution[];
    skill?: { categoryId: string; skillId: string; invocationMode: "agent" | "manual"; skillJobId?: string | null };
    [key: string]: unknown;
  };
  created_at: string;
  completed_at?: string | null;
  updated_at: string;
}

async function readSkillJobResponse(res: Response, fallbackMessage: string): Promise<any> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || fallbackMessage);
  return data;
}

export async function createCompanySkillJob(
  skillId: string,
  input: SkillJobInput,
  // wait: 요청을 열어 둔 채 서버가 끝까지 실행한다. 응답 뒤 백그라운드(waitUntil)는 약 30초에 끊겨
  // 1~2분 걸리는 업무(인포그래픽 기획 회의)는 '실행 중'으로 굳는다(2026-10-21 운영에서 확인).
  // defer: 만들기만 하고 실행은 다른 실행기(인포그래픽 클라우드 렌더러)가 맡는다.
  options: { wait?: boolean; defer?: boolean } = {},
): Promise<{ job: SkillJob; created: boolean }> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (input.idempotencyKey) headers["Idempotency-Key"] = input.idempotencyKey;
  const query = options.defer ? "?defer=1" : options.wait ? "?wait=1" : "";
  const res = await fetch(`/api/agent/skills/${encodeURIComponent(skillId)}/jobs${query}`, {
    method: "POST",
    headers,
    body: JSON.stringify(input),
  });
  const data = await readSkillJobResponse(res, "회사 Skill 업무를 시작하지 못했어요.");
  return { job: data.job as SkillJob, created: data.created !== false };
}

export async function getCompanySkillJob(jobId: string): Promise<SkillJob> {
  const res = await fetch(`/api/agent/skill-jobs/${encodeURIComponent(jobId)}`);
  const data = await readSkillJobResponse(res, "회사 Skill 업무 상태를 불러오지 못했어요.");
  return data.job as SkillJob;
}

export async function waitForCompanySkillJob(
  jobId: string,
  options: { intervalMs?: number; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<SkillJob> {
  const intervalMs = Math.max(500, options.intervalMs || 1_500);
  const timeoutMs = Math.max(intervalMs, options.timeoutMs || 10 * 60 * 1_000);
  const startedAt = Date.now();
  while (true) {
    if (options.signal?.aborted) throw new DOMException("SkillJob polling aborted", "AbortError");
    const job = await getCompanySkillJob(jobId);
    if (["completed", "failed", "cancelled"].includes(job.status) || job.approvalState?.status === "pending") return job;
    if (Date.now() - startedAt >= timeoutMs) throw new Error("회사 Skill 업무가 제한 시간 안에 완료되지 않았어요.");
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        window.clearTimeout(timer);
        reject(new DOMException("SkillJob polling aborted", "AbortError"));
      };
      const timer = window.setTimeout(() => {
        options.signal?.removeEventListener("abort", onAbort);
        resolve();
      }, intervalMs);
      options.signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
}

export async function cancelCompanySkillJob(jobId: string): Promise<SkillJob> {
  const res = await fetch(`/api/agent/skill-jobs/${encodeURIComponent(jobId)}/cancel`, { method: "POST" });
  const data = await readSkillJobResponse(res, "회사 Skill 업무를 취소하지 못했어요.");
  return data.job as SkillJob;
}

export async function retryCompanySkillJob(jobId: string): Promise<SkillJob> {
  const res = await fetch(`/api/agent/skill-jobs/${encodeURIComponent(jobId)}/retry`, { method: "POST" });
  const data = await readSkillJobResponse(res, "회사 Skill 업무를 다시 시작하지 못했어요.");
  return data.job as SkillJob;
}

export async function approveCompanySkillJob(
  jobId: string,
  decision: "approved" | "rejected",
  detail: { action?: string; scope?: Record<string, unknown> } = {},
): Promise<SkillJob> {
  const res = await fetch(`/api/agent/skill-jobs/${encodeURIComponent(jobId)}/approve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ decision, ...detail }),
  });
  const data = await readSkillJobResponse(res, "회사 Skill 업무 승인을 처리하지 못했어요.");
  return data.job as SkillJob;
}

export async function listCompanySkillJobArtifacts(jobId: string): Promise<SkillArtifact[]> {
  const res = await fetch(`/api/agent/skill-jobs/${encodeURIComponent(jobId)}/artifacts`);
  const data = await readSkillJobResponse(res, "회사 Skill 산출물을 불러오지 못했어요.");
  return Array.isArray(data.artifacts) ? data.artifacts as SkillArtifact[] : [];
}

export async function registerCompanySkillJobArtifacts(
  jobId: string,
  artifacts: Array<{
    kind: SkillArtifact["kind"];
    fileName: string;
    objectPath: string;
    mimeType: string;
    sizeBytes: number;
    checksum: string;
    version?: number;
    metadata?: Record<string, unknown>;
  }>,
): Promise<SkillArtifact[]> {
  const res = await fetch(`/api/agent/skill-jobs/${encodeURIComponent(jobId)}/artifacts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ artifacts }),
  });
  const data = await readSkillJobResponse(res, "회사 Skill 산출물을 등록하지 못했어요.");
  return Array.isArray(data.artifacts) ? data.artifacts as SkillArtifact[] : [];
}

// 계정별 스튜디오 브랜드와 AI 기업 로고·문구. 사이드바 로고(companyIconDataUrl)는 런처 로그인 카드 로고(iconDataUrl)와 따로 저장한다.
// 로고가 없으면 기본 로고를 쓴다.
export interface StudioBrand { title: string; iconDataUrl: string; companyIconDataUrl: string; companyTagline: string }

function toStudioBrand(data: any): StudioBrand {
  return {
    title: String(data?.data?.title || ""),
    iconDataUrl: String(data?.data?.iconDataUrl || ""),
    companyIconDataUrl: String(data?.data?.companyIconDataUrl || ""),
    companyTagline: String(data?.data?.companyTagline || ""),
  };
}

export async function getStudioBrand(): Promise<StudioBrand> {
  const res = await fetch("/api/userdata/brand");
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "브랜드 정보를 불러오지 못했어요.");
  return toStudioBrand(data);
}

export async function saveCompanyIcon(companyIconDataUrl: string): Promise<StudioBrand> {
  const res = await fetch("/api/userdata/brand", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ companyIconDataUrl }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || data?.error || "로고를 저장하지 못했어요.");
  return toStudioBrand(data);
}

export async function saveCompanyTagline(companyTagline: string): Promise<StudioBrand> {
  const res = await fetch("/api/userdata/brand", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ companyTagline }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || data?.error || "문구를 저장하지 못했어요.");
  return toStudioBrand(data);
}

export async function listCompanyWorkItems(): Promise<CompanyWorkItem[]> {
  const res = await fetch("/api/agent/work-items");
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "회사 업무 목록을 불러오지 못했어요.");
  return Array.isArray(data?.items) ? data.items : [];
}

export async function getCompanyWorkItem(id: string): Promise<CompanyWorkItem> {
  const res = await fetch(`/api/agent/work-items?id=${encodeURIComponent(id)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "회사 업무를 불러오지 못했어요.");
  const item = Array.isArray(data?.items) ? data.items[0] : null;
  if (!item) throw new Error("회사 업무 결과를 찾지 못했어요.");
  return item as CompanyWorkItem;
}

export async function deleteCompanyWorkItems(ids: string[]): Promise<number> {
  const res = await fetch("/api/agent/work-items", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "회사 업무를 삭제하지 못했어요.");
  return Number(data?.deletedCount || 0);
}

export async function renameCompanyWorkItem(id: string, title: string): Promise<CompanyWorkItem> {
  const res = await fetch("/api/agent/work-items", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, title }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "회사 업무 이름을 변경하지 못했어요.");
  return data.item as CompanyWorkItem;
}

export async function setCompanyWorkItemStatus(id: string, status: CompanyWorkItem["status"]): Promise<CompanyWorkItem> {
  const res = await fetch("/api/agent/work-items", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, status }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "회사 업무 상태를 변경하지 못했어요.");
  return data.item as CompanyWorkItem;
}

export interface CompanyWorkFolder {
  date_key: string;
  title: string;
  updated_at: string;
}

export async function listCompanyWorkFolders(): Promise<CompanyWorkFolder[]> {
  const res = await fetch("/api/agent/work-folders");
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "회사 업무 폴더를 불러오지 못했어요.");
  return Array.isArray(data?.folders) ? data.folders : [];
}

export async function renameCompanyWorkFolder(dateKey: string, title: string): Promise<CompanyWorkFolder> {
  const res = await fetch("/api/agent/work-folders", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ dateKey, title }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "회사 업무 폴더 이름을 변경하지 못했어요.");
  return data.folder as CompanyWorkFolder;
}

export async function deleteCompanyWorkFolderMeta(dateKey: string): Promise<void> {
  const res = await fetch("/api/agent/work-folders", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ dateKey }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "회사 업무 폴더 정보를 삭제하지 못했어요.");
}

export interface CompanyFileEntry {
  document?: Pick<CompanyDocument, "title" | "category" | "status" | "pinned" | "editor" | "revision"> & { commentCount: number };
  kind: "folder" | "file" | "work-folder" | "work";
  name: string;
  path: string;
  parentPath: string;
  contentType?: string;
  size?: number;
  createdAt?: string;
  updatedAt?: string;
  source?: "work";
  dateKey?: string;
  itemCount?: number;
  workId?: string;
  workType?: string;
  status?: CompanyWorkItem["status"];
  summary?: string;
}

export interface DocumentSnapshot {
  title: string; content: string; category: string; status: "작성 중" | "검토 중" | "확정";
  pinned: boolean; revision: number; updatedAt: string; editor: string;
}
export interface CompanyDocument extends DocumentSnapshot {
  kind: "nk-document"; createdAt: string; history: DocumentSnapshot[];
  comments: Array<{ id: string; text: string; author: string; createdAt: string }>;
}
export function isCompanyDocument(entry: CompanyFileEntry) {
  return entry.kind === "file" && (!!entry.document || entry.path.toLowerCase().endsWith(".nkdoc.json") || entry.contentType?.startsWith("application/vnd.nk.document+json"));
}
export async function companyDocumentAction(action: "document_read" | "document_save" | "document_comment" | "document_restore", path: string, input: Record<string, unknown> = {}): Promise<{ path: string; generation: string; document: CompanyDocument }> {
  const res = await fetch("/api/agent/company-files", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...input, action, path }),
  });
  return readCompanyFileResponse(res, "문서 작업에 실패했습니다.");
}

async function readCompanyFileResponse(res: Response, fallback: string): Promise<any> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || fallback);
  return data;
}

export async function listCompanyFiles(path = ""): Promise<{ path: string; parentPath: string; entries: CompanyFileEntry[]; timing?: { totalMs: number; gcsMs: number; dbMs: number } }> {
  const query = new URLSearchParams();
  if (path) query.set("path", path);
  const res = await fetch(`/api/agent/company-files${query.size ? `?${query}` : ""}`);
  const data = await readCompanyFileResponse(res, "회사 파일을 불러오지 못했어요.");
  return { path: String(data.path || ""), parentPath: String(data.parentPath || ""), entries: Array.isArray(data.entries) ? data.entries : [] };
}

export async function uploadCompanyFile(path: string, file: Blob): Promise<CompanyFileEntry> {
  const res = await fetch(`/api/agent/company-files?path=${encodeURIComponent(path)}`, {
    method: "POST",
    headers: { "Content-Type": file.type || "application/octet-stream" },
    body: file,
  });
  const data = await readCompanyFileResponse(res, "파일을 업로드하지 못했어요.");
  return data.entry as CompanyFileEntry;
}

export async function createCompanyFolder(path: string): Promise<CompanyFileEntry> {
  const res = await fetch("/api/agent/company-files", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "mkdir", path }),
  });
  const data = await readCompanyFileResponse(res, "폴더를 만들지 못했어요.");
  return data.entry as CompanyFileEntry;
}

export async function copyCompanyFile(source: string, destination: string): Promise<void> {
  const res = await fetch("/api/agent/company-files", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "copy", source, destination }),
  });
  await readCompanyFileResponse(res, "파일 또는 폴더를 복사하지 못했어요.");
}

/** 날짜 폴더를 일반 폴더(''=루트) 안으로 옮긴다. 업무 기록의 날짜는 그대로다. */
export async function moveCompanyWorkFolder(dateKey: string, parentPath: string): Promise<void> {
  const res = await fetch("/api/agent/company-files", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "move_work_folder", dateKey, parentPath }),
  });
  await readCompanyFileResponse(res, "날짜 폴더를 옮기지 못했어요.");
}

/**
 * 업무 카드(@work/날짜/업무ID)의 산출물을 폴더에 실제 파일로 넣는다.
 * "copy" 는 카드를 그대로 두고, "move"(끌어 놓기)는 다 옮긴 카드를 날짜 폴더 위쪽 목록에서 뺀다(movedWorkIds).
 */
export async function saveWorkItemsToFolder(items: string[], folder: string, mode: "copy" | "move" = "copy"): Promise<{ count: number; skipped: Array<{ title: string; reason: string }>; movedWorkIds: string[] }> {
  const res = await fetch("/api/agent/company-files", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "save_work_items", items, folder, mode }),
  });
  const data = await readCompanyFileResponse(res, "업무 산출물을 폴더에 넣지 못했어요.");
  return {
    count: Number(data.count || 0),
    skipped: Array.isArray(data.skipped) ? data.skipped : [],
    movedWorkIds: Array.isArray(data.movedWorkIds) ? data.movedWorkIds.map(String) : [],
  };
}

export async function moveCompanyFile(source: string, destination: string): Promise<void> {
  const res = await fetch("/api/agent/company-files", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "move", source, destination }),
  });
  await readCompanyFileResponse(res, "파일 또는 폴더를 이동하지 못했어요.");
}

export async function deleteCompanyFiles(paths: string[]): Promise<number> {
  const res = await fetch("/api/agent/company-files", {
    method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ paths }),
  });
  const data = await readCompanyFileResponse(res, "파일 또는 폴더를 삭제하지 못했어요.");
  return Number(data.deletedCount || 0);
}

export async function downloadCompanyFile(entry: CompanyFileEntry): Promise<Blob> {
  const res = await fetch(`/api/agent/company-files?path=${encodeURIComponent(entry.path)}&download=1`);
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.error || "파일을 다운로드하지 못했어요.");
  }
  return res.blob();
}

export function getCompanyFilePreviewUrl(entry: CompanyFileEntry): string {
  // <img src> 로 열리므로 토큰을 쿼리에 싣는다(전역 fetch 패치는 태그 로딩에 적용되지 않는다).
  return withMediaToken(`/api/agent/company-files?path=${encodeURIComponent(entry.path)}&preview=1`);
}

export async function readCompanyTextFile(entry: CompanyFileEntry): Promise<{ content: string; contentType: string }> {
  let content = "";
  let offset = 0;
  let contentType = entry.contentType || "text/plain";
  for (let page = 0; page < 80; page += 1) {
    const query = new URLSearchParams({ path: entry.path, read: "1", offset: String(offset), limit: "16000" });
    const res = await fetch(`/api/agent/company-files?${query}`);
    const data = await readCompanyFileResponse(res, "문서 내용을 읽지 못했어요.");
    const chunk = String(data.content || "");
    content += chunk;
    contentType = String(data.contentType || contentType);
    const nextOffset = Number(data.nextOffset || offset + chunk.length);
    if (!data.hasMore || nextOffset <= offset) return { content, contentType };
    offset = nextOffset;
  }
  throw new Error("문서가 너무 길어 미리보기를 완료하지 못했습니다.");
}

export async function createAgentVideo(input: CreateAgentVideoInput): Promise<CreateAgentVideoResult> {
  const res = await fetch("/api/agent/agent-video", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "Agent Video 기획에 실패했어요.");
  return data as CreateAgentVideoResult;
}

/** 이 PC 렌더러(server.js, 14000번) 주소. localhost 화면은 개발 프록시를 타고, nkstudio.org 화면은 이 PC를 직접 부른다. */
export function localRendererUrl(path: string): string {
  if (!path || /^https?:/i.test(path)) return path;
  const host = typeof location !== "undefined" ? location.hostname : "";
  return host === "localhost" || host === "127.0.0.1" ? path : `http://localhost:14000${path}`;
}

export interface LocalAgentVideoRenderStatus {
  available?: boolean;
  // 모션 영상 단계: 자산 옮기기 → 감독(장면 코드 작성) → 렌더
  phase?: "assets" | "director" | "review" | "render";
  chars?: number;
  jobId?: string;
  status: "idle" | "queued" | "rendering" | "done" | "error";
  progress?: number;
  downloadUrl?: string;
  error?: string;
}

export async function startLocalAgentVideoRender(spec: AgentVideoSpec): Promise<LocalAgentVideoRenderStatus> {
  const res = await fetch(localRendererUrl("/local-agent-video/render"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ spec }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "로컬 Remotion 렌더러를 시작하지 못했어요.");
  return data as LocalAgentVideoRenderStatus;
}

export async function getLocalAgentVideoRenderStatus(jobId: string): Promise<LocalAgentVideoRenderStatus> {
  const res = await fetch(localRendererUrl(`/local-agent-video/status?jobId=${encodeURIComponent(jobId)}`));
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "렌더 상태를 확인하지 못했어요.");
  return data as LocalAgentVideoRenderStatus;
}

export type AgentVideoStorageItemType = "video" | "image" | "audio" | "manifest" | "file";

export interface AgentVideoStorageItem {
  objectName: string;
  fileName: string;
  dateFolder: string;
  workId: string;
  contentType: string;
  type: AgentVideoStorageItemType;
  size: number;
  createdAt: string;
  updatedAt: string;
  signedUrl?: string;
}

export async function listAgentVideoStorage(filter: { date?: string; workId?: string } = {}): Promise<{ prefix: string; storageUri: string; items: AgentVideoStorageItem[] }> {
  const query = new URLSearchParams();
  if (filter.date) query.set("date", filter.date);
  if (filter.workId) query.set("workId", filter.workId);
  query.set("sign", "0");
  const res = await fetch(`/api/agent/agent-video-storage?${query.toString()}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "Agent Video 저장소를 불러오지 못했어요.");
  return {
    prefix: String(data?.prefix || ""),
    storageUri: String(data?.storageUri || ""),
    items: Array.isArray(data?.items) ? data.items : [],
  };
}

export async function uploadAgentVideoStorageFile(file: Blob, filename: string, workId: string): Promise<AgentVideoStorageItem> {
  const query = new URLSearchParams({ filename, workId });
  const res = await fetch(`/api/agent/agent-video-storage?${query.toString()}`, {
    method: "POST",
    headers: { "Content-Type": file.type || "application/octet-stream" },
    body: file,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "Agent Video 소스를 저장하지 못했어요.");
  return data.item as AgentVideoStorageItem;
}

export async function downloadAgentVideoStorageFile(item: AgentVideoStorageItem): Promise<Blob> {
  const query = new URLSearchParams({ objectName: item.objectName });
  const res = await fetch(`/api/agent/agent-video-storage?${query.toString()}`);
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.error || "저장소 파일을 다운로드하지 못했어요.");
  }
  return res.blob();
}

export async function deleteAgentVideoStorageFiles(objectNames: string[]): Promise<{ deletedCount: number }> {
  const res = await fetch("/api/agent/agent-video-storage", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ objectNames }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 207) throw new Error(data?.error || "저장소 파일을 삭제하지 못했어요.");
  if (Array.isArray(data?.failed) && data.failed.length) throw new Error(`${data.failed.length}개 파일을 삭제하지 못했어요.`);
  return { deletedCount: Number(data?.deletedCount || 0) };
}

export interface AgentInfo {
  id: string;
  emoji: string;
  name: string;
  role: string;
  hasTools: boolean;
  tools: string[];
}

export async function getStatus(): Promise<StatusInfo> {
  const r = await fetch("/api/agent/status");
  if (r.status === 403) return { forbidden: true } as unknown as StatusInfo; // AI 회사 권한 없음
  // 5xx/빈 본문이면 예외로 올려 호출자가 재시도·실패 표시를 하게 한다(전엔 조용히 삼켜 "대기 중…" 이 영원히 남았다).
  if (!r.ok) throw new Error(`status_${r.status}`);
  return r.json();
}

// 생존 신호 (브라우저가 열려 있는 동안 주기적으로 호출)
export async function ping(): Promise<void> {
  try {
    await fetch("/api/ping");
  } catch {
    /* 서버 종료/미기동 — 무시 */
  }
}

// 서버 종료 ('종료' 버튼)
export async function shutdownServer(): Promise<void> {
  try {
    await fetch("/api/shutdown", { method: "POST" });
  } catch {
    /* 종료되면서 연결이 끊길 수 있음 — 무시 */
  }
}

export async function getCompany() {
  return (await fetch("/api/company")).json();
}

/**
 * 직원 목록. ★반드시 배열을 돌려준다.
 *
 * 실측(2026-08-13): 세션이 끊겨 401 이 오자 { error: … } 객체가 그대로 상태에 들어갔고,
 * 사이드바의 agents.find(...) 가 "find is not a function" 으로 터지면서 화면 전체가
 * 렌더되지 않았다(로딩 문구에서 멈춤). 응답을 믿지 말고 형태를 확인한다.
 */
export async function getAgents(): Promise<AgentInfo[]> {
  const res = await fetch("/api/agent/agents");
  if (res.status === 401 || res.status === 403) throw new Error("unauthorized");
  if (!res.ok) throw new Error(`agents_failed_${res.status}`);
  const data = await res.json().catch(() => null);
  const list = Array.isArray(data) ? data : Array.isArray((data as any)?.agents) ? (data as any).agents : null;
  if (!list) throw new Error("agents_bad_payload");
  return list as AgentInfo[];
}

export interface AgentVoicePreset {
  key: string;
  label: string;
  provider: "gemini";
  geminiVoiceName: string;
  voiceId: "kr_female_narration" | "kr_male_narration";
  pitch: number;
  speakingRate: number;
  prompt: string;
}

export const AGENT_VOICE_PRESETS: AgentVoicePreset[] = [
  { key: "voice-01", label: "Gemini TTS · Achird (남)", provider: "gemini", geminiVoiceName: "Achird", voiceId: "kr_male_narration", pitch: 0, speakingRate: 1, prompt: "Say the following in a natural Korean voice." },
  { key: "voice-02", label: "Gemini TTS · Algenib (남)", provider: "gemini", geminiVoiceName: "Algenib", voiceId: "kr_male_narration", pitch: 0, speakingRate: 1, prompt: "Say the following in a natural Korean voice." },
  { key: "voice-03", label: "Gemini TTS · Algieba (남)", provider: "gemini", geminiVoiceName: "Algieba", voiceId: "kr_male_narration", pitch: 0, speakingRate: 1, prompt: "Say the following in a natural Korean voice." },
  { key: "voice-04", label: "Gemini TTS · Alnilam (남)", provider: "gemini", geminiVoiceName: "Alnilam", voiceId: "kr_male_narration", pitch: 0, speakingRate: 1, prompt: "Say the following in a natural Korean voice." },
  { key: "voice-05", label: "Gemini TTS · Enceladus (남)", provider: "gemini", geminiVoiceName: "Enceladus", voiceId: "kr_male_narration", pitch: 0, speakingRate: 1, prompt: "Say the following in a natural Korean voice." },
  { key: "voice-06", label: "Gemini TTS · Fenrir (남)", provider: "gemini", geminiVoiceName: "Fenrir", voiceId: "kr_male_narration", pitch: 0, speakingRate: 1, prompt: "Say the following in a natural Korean voice." },
  { key: "voice-07", label: "Gemini TTS · Orus (남)", provider: "gemini", geminiVoiceName: "Orus", voiceId: "kr_male_narration", pitch: 0, speakingRate: 1, prompt: "Say the following in a natural Korean voice." },
  { key: "voice-08", label: "Gemini TTS · Sadachbia (남)", provider: "gemini", geminiVoiceName: "Sadachbia", voiceId: "kr_male_narration", pitch: 0, speakingRate: 1, prompt: "Say the following in a natural Korean voice." },
  { key: "voice-09", label: "Gemini TTS · Achernar (여)", provider: "gemini", geminiVoiceName: "Achernar", voiceId: "kr_female_narration", pitch: 0, speakingRate: 1, prompt: "Say the following in a natural Korean voice." },
  { key: "voice-10", label: "Gemini TTS · Aoede (여)", provider: "gemini", geminiVoiceName: "Aoede", voiceId: "kr_female_narration", pitch: 0, speakingRate: 1, prompt: "Say the following in a natural Korean voice." },
  { key: "voice-11", label: "Gemini TTS · Autonoe (여)", provider: "gemini", geminiVoiceName: "Autonoe", voiceId: "kr_female_narration", pitch: 0, speakingRate: 1, prompt: "Say the following in a natural Korean voice." },
  { key: "voice-12", label: "Gemini TTS · Callirrhoe (여)", provider: "gemini", geminiVoiceName: "Callirrhoe", voiceId: "kr_female_narration", pitch: 0, speakingRate: 1, prompt: "Say the following in a natural Korean voice." },
  { key: "voice-13", label: "Gemini TTS · Gacrux (여)", provider: "gemini", geminiVoiceName: "Gacrux", voiceId: "kr_female_narration", pitch: 0, speakingRate: 1, prompt: "Say the following in a natural Korean voice." },
  { key: "voice-14", label: "Gemini TTS · Kore (여)", provider: "gemini", geminiVoiceName: "Kore", voiceId: "kr_female_narration", pitch: 0, speakingRate: 1, prompt: "Say the following in a natural Korean voice." },
  { key: "voice-15", label: "Gemini TTS · Vindemiatrix (여)", provider: "gemini", geminiVoiceName: "Vindemiatrix", voiceId: "kr_female_narration", pitch: 0, speakingRate: 1, prompt: "Say the following in a natural Korean voice." },
  { key: "voice-16", label: "Gemini TTS · Zephyr (여)", provider: "gemini", geminiVoiceName: "Zephyr", voiceId: "kr_female_narration", pitch: 0, speakingRate: 1, prompt: "Say the following in a natural Korean voice." },
];

export const DEFAULT_AGENT_VOICE: Record<string, string> = {
  core: "voice-07",
  edge: "voice-04",
  radar: "voice-01",
  maki: "voice-10",
  plot: "voice-12",
  ink: "voice-15",
  pixel: "voice-16",
  beat: "voice-14",
  engi: "voice-05",
  reach: "voice-11",
  sync: "voice-03",
};

export const AGENT_VOICE_TEST_LINES = [
  "좋습니다. 지금부터 핵심만 차분히 정리해 드릴게요.",
  "잠깐만요, 이 부분은 숫자보다 맥락을 먼저 봐야 합니다.",
  "아이디어는 좋아요. 이제 실행 순서를 세 단계로 나눠볼게요.",
  "이 문장은 조금 딱딱하니까, 사람 말처럼 부드럽게 풀어보겠습니다.",
  "자료를 확인해 보니, 지금 가장 중요한 신호는 방향성입니다.",
  "오늘 할 일은 많지만, 우선순위를 잡으면 충분히 끝낼 수 있어요.",
  "브랜드 톤은 유지하면서도, 첫 문장은 더 강하게 가보죠.",
  "사용자님, 이건 급하게 고치기보다 원인을 먼저 보는 게 맞습니다.",
  "좋아요. 화면 구성은 단순하게, 행동 버튼은 더 분명하게 잡겠습니다.",
  "이 장면은 소리의 여백이 중요해요. 말보다 분위기가 먼저 와야 합니다.",
  "마감 전에 필요한 건 완벽함보다 테스트 가능한 상태입니다.",
  "지금 흐름이면, 홍보 문구는 짧고 기억하기 쉬운 쪽이 낫습니다.",
  "회의록은 제가 정리해 둘게요. 결정 사항만 따로 표시하겠습니다.",
  "잠시만 기다려 주세요. 가능한 선택지를 비교해서 가져오겠습니다.",
  "이 표현은 좋지만, 마지막 한 줄에서 감정이 더 살아나면 좋겠어요.",
  "문제는 기능 자체보다 사용자가 어디서 멈추는지에 있습니다.",
  "이제 충분히 괜찮습니다. 다음 단계로 넘겨도 되는 상태예요.",
  "조금 더 선명하게 말하면, 지금 필요한 건 확장보다 정리입니다.",
  "콘텐츠의 첫 3초는 설명이 아니라 호기심으로 열어야 합니다.",
  "알겠습니다. 제가 조용히 이어받아서 마무리해 보겠습니다.",
];

const LEGACY_AGENT_VOICE_STORAGE_KEY = "agentVoiceSelections";
const LEGACY_AGENT_VOICE_SPEED_STORAGE_KEY = "agentVoiceSpeeds";
export const AGENT_VOICE_SPEEDS = [0.5, 1, 1.2, 1.5] as const;
export type AgentVoiceSpeed = typeof AGENT_VOICE_SPEEDS[number];

type AgentVoiceSettings = {
  selections: Record<string, string>;
  speeds: Record<string, AgentVoiceSpeed>;
};

const agentVoiceSettings: AgentVoiceSettings = { selections: {}, speeds: {} };
let agentVoiceSettingsLoaded = false;
let agentVoiceSettingsLoading: Promise<void> | null = null;

function sanitizeVoiceSelections(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const allowed = new Set(AGENT_VOICE_PRESETS.map((v) => v.key));
  const out: Record<string, string> = {};
  for (const [id, key] of Object.entries(raw as Record<string, unknown>)) {
    const value = String(key || "");
    if (allowed.has(value)) out[id] = value;
  }
  return out;
}

function sanitizeVoiceSpeeds(raw: unknown): Record<string, AgentVoiceSpeed> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, AgentVoiceSpeed> = {};
  for (const [id, speed] of Object.entries(raw as Record<string, unknown>)) {
    const value = Number(speed);
    if (AGENT_VOICE_SPEEDS.includes(value as AgentVoiceSpeed)) out[id] = value as AgentVoiceSpeed;
  }
  return out;
}

function readLegacyAgentVoiceSettings(): AgentVoiceSettings {
  try {
    return {
      selections: sanitizeVoiceSelections(JSON.parse(localStorage.getItem(LEGACY_AGENT_VOICE_STORAGE_KEY) || "{}")),
      speeds: sanitizeVoiceSpeeds(JSON.parse(localStorage.getItem(LEGACY_AGENT_VOICE_SPEED_STORAGE_KEY) || "{}")),
    };
  } catch {
    return { selections: {}, speeds: {} };
  }
}

function clearLegacyAgentVoiceSettings() {
  try {
    localStorage.removeItem(LEGACY_AGENT_VOICE_STORAGE_KEY);
    localStorage.removeItem(LEGACY_AGENT_VOICE_SPEED_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

function applyAgentVoiceSettings(settings: Partial<AgentVoiceSettings>) {
  agentVoiceSettings.selections = sanitizeVoiceSelections(settings.selections || {});
  agentVoiceSettings.speeds = sanitizeVoiceSpeeds(settings.speeds || {});
}

function hasVoiceSettings(settings: AgentVoiceSettings) {
  return Object.keys(settings.selections).length > 0 || Object.keys(settings.speeds).length > 0;
}

export async function loadAgentVoiceSettings(force = false) {
  if (!force && agentVoiceSettingsLoaded) return;
  if (!force && agentVoiceSettingsLoading) return agentVoiceSettingsLoading;
  agentVoiceSettingsLoading = (async () => {
    const settings = await getSettings();
    const serverSettings = {
      selections: sanitizeVoiceSelections(settings?.agentVoice?.selections || {}),
      speeds: sanitizeVoiceSpeeds(settings?.agentVoice?.speeds || {}),
    };
    // 예전 전역 localStorage 음성 설정은 어느 계정 것인지 알 수 없어 서버로 옮기지 않고 지운다
    // (옮기면 같은 브라우저의 다른 계정 설정에 섞인다).
    applyAgentVoiceSettings(serverSettings);
    if (hasVoiceSettings(readLegacyAgentVoiceSettings())) clearLegacyAgentVoiceSettings();
    agentVoiceSettingsLoaded = true;
  })().finally(() => {
    agentVoiceSettingsLoading = null;
  });
  return agentVoiceSettingsLoading;
}

async function saveAgentVoiceSettings() {
  const res = await fetch("/api/agent/settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      kind: "agentVoice",
      voiceSelections: agentVoiceSettings.selections,
      voiceSpeeds: agentVoiceSettings.speeds,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.error) throw new Error(data?.error || "agent_voice_save_failed");
  return data;
}

export function getAgentVoiceKey(agentId?: string): string {
  const id = String(agentId || "");
  const saved = agentVoiceSettings.selections[id];
  if (saved && AGENT_VOICE_PRESETS.some((v) => v.key === saved)) return saved;
  return DEFAULT_AGENT_VOICE[id] || "voice-01";
}

export async function setAgentVoiceKey(agentId: string, voiceKey: string) {
  if (!AGENT_VOICE_PRESETS.some((v) => v.key === voiceKey)) return;
  agentVoiceSettings.selections[agentId] = voiceKey;
  await saveAgentVoiceSettings();
}

export function getAgentVoiceSpeed(agentId?: string): AgentVoiceSpeed {
  const id = String(agentId || "");
  const saved = Number(agentVoiceSettings.speeds[id]);
  if (AGENT_VOICE_SPEEDS.includes(saved as AgentVoiceSpeed)) return saved as AgentVoiceSpeed;
  return 1;
}

export async function setAgentVoiceSpeed(agentId: string, speed: AgentVoiceSpeed) {
  if (!AGENT_VOICE_SPEEDS.includes(speed)) return;
  agentVoiceSettings.speeds[agentId] = speed;
  await saveAgentVoiceSettings();
}

export function nextAgentVoiceSpeed(current: number): AgentVoiceSpeed {
  const idx = AGENT_VOICE_SPEEDS.findIndex((s) => s === current);
  return AGENT_VOICE_SPEEDS[(idx + 1) % AGENT_VOICE_SPEEDS.length];
}

export function applyAudioPlaybackRate(audio: HTMLAudioElement, speed: number) {
  const rate = AGENT_VOICE_SPEEDS.includes(speed as AgentVoiceSpeed) ? speed : 1;
  audio.playbackRate = rate;
  (audio as any).preservesPitch = true;
  (audio as any).mozPreservesPitch = true;
  (audio as any).webkitPreservesPitch = true;
}

export function getAgentVoicePreset(agentId?: string, voiceKey?: string): AgentVoicePreset {
  const key = voiceKey || getAgentVoiceKey(agentId);
  return AGENT_VOICE_PRESETS.find((v) => v.key === key) || AGENT_VOICE_PRESETS[0];
}

// 무료 브라우저 TTS(speechSynthesis) 직원별 음성 선택.
// 브라우저 음성은 기기마다 voiceURI가 달라서 서버가 아닌 localStorage(기기·계정 단위)에 저장한다.
const BROWSER_VOICE_LS_KEY = "agentBrowserVoices";

function readBrowserVoiceMap(): Record<string, string> {
  try {
    const raw = JSON.parse(readUserStorage(BROWSER_VOICE_LS_KEY) || "{}");
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw)) if (typeof v === "string") out[k] = v;
      return out;
    }
  } catch { /* ignore */ }
  return {};
}

export function getAgentBrowserVoiceURI(agentId?: string): string {
  return readBrowserVoiceMap()[String(agentId || "")] || "";
}

export function setAgentBrowserVoiceURI(agentId: string, voiceURI: string) {
  const map = readBrowserVoiceMap();
  if (voiceURI) map[agentId] = voiceURI;
  else delete map[agentId];
  writeUserStorage(BROWSER_VOICE_LS_KEY, JSON.stringify(map));
}

// 무료 브라우저 TTS용 파라미터.
// - voiceURI: 직원이 고른 브라우저 음성(없으면 lang으로 자동 선택)
// - pitch: 시스템 한국어 음성이 하나뿐인 경우가 많아, 성별·프리셋별로 pitch를 달리해
//   에이전트마다 목소리를 구분한다. (male 낮게 / female 높게 + 프리셋별 미세 편차)
export function getAgentBrowserVoiceParams(agentId?: string, voiceKey?: string): { lang: string; pitch: number; voiceURI: string } {
  const preset = getAgentVoicePreset(agentId, voiceKey);
  const female = preset.voiceId === "kr_female_narration";
  const group = AGENT_VOICE_PRESETS.filter((v) => v.voiceId === preset.voiceId);
  const idx = Math.max(0, group.findIndex((v) => v.key === preset.key));
  const span = Math.max(1, group.length - 1);
  // 그룹 내 위치를 0~1로, 성별 기준 pitch 대역에 매핑.
  const t = idx / span;
  const base = female ? 1.05 : 0.8;
  const range = female ? 0.4 : 0.35; // female 1.05~1.45, male 0.8~1.15
  const pitch = Math.min(2, Math.max(0.4, base + t * range));
  return { lang: "ko-KR", pitch: Number(pitch.toFixed(2)), voiceURI: getAgentBrowserVoiceURI(agentId) };
}

// 자체 호스팅 서버 TTS(MeloTTS)용 파라미터.
// KR 화자가 1종이라, 속도 + 반음(semitones) 피치로 직원을 구분한다.
// (male 낮게 −, female 높게 +, 프리셋 그룹 내 위치로 편차)
export function getAgentServerVoiceParams(agentId?: string, voiceKey?: string): { speed: number; semitones: number } {
  const preset = getAgentVoicePreset(agentId, voiceKey);
  const female = preset.voiceId === "kr_female_narration";
  const group = AGENT_VOICE_PRESETS.filter((v) => v.voiceId === preset.voiceId);
  const idx = Math.max(0, group.findIndex((v) => v.key === preset.key));
  const span = Math.max(1, group.length - 1);
  const t = idx / span;
  // female: +1 ~ +5 반음, male: −1 ~ −5 반음
  const semitones = female ? 1 + t * 4 : -(1 + t * 4);
  return { speed: getAgentVoiceSpeed(agentId), semitones: Number(semitones.toFixed(1)) };
}

// 자체 호스팅 MeloTTS 서버로 음성 생성(무료·과금 없음). /api/tts/melo → Cloud Run.
/** fetch 시간 상한 — AbortSignal.timeout 미지원 브라우저도 커버 */
export function timeoutSignal(ms: number): AbortSignal {
  const anySignal = AbortSignal as any;
  if (typeof anySignal?.timeout === "function") return anySignal.timeout(ms) as AbortSignal;
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}

export async function synthesizeAgentSpeechServer(input: {
  agentId?: string;
  text: string;
}): Promise<{ voiceUrl: string; format?: string }> {
  const script = String(input.text || "").trim();
  if (!script) throw new Error("script is required");
  await loadAgentVoiceSettings();
  const { speed, semitones } = getAgentServerVoiceParams(input.agentId);
  // 상한 필수: 응답이 멈추면 발언 낭독이 끝나지 않아 이후 메시지가 화면에 안 나타난다.
  // (Cloud Run 콜드스타트 20~40초를 감안해 60초)
  const res = await fetch("/api/tts/melo", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ script, speed, semitones }),
    signal: timeoutSignal(60000),
  });
  const raw = await res.text().catch(() => "");
  let data: any = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch { data = { raw }; }
  if (!res.ok || data?.error || !data?.voiceUrl) {
    const hint = data?.hint || data?.error || data?.raw;
    throw new Error(hint || `melo_tts_failed_${res.status}`);
  }
  return { voiceUrl: data.voiceUrl, format: data.format };
}

export async function synthesizeAgentSpeech(input: {
  agentId?: string;
  text: string;
  voiceKey?: string;
}): Promise<{ voiceUrl: string; format?: string; objectName?: string }> {
  const script = String(input.text || "").trim();
  if (!script) throw new Error("script is required");
  await loadAgentVoiceSettings();
  const sceneId = `chat_${String(input.agentId || "agent").replace(/[^a-z0-9_-]/gi, "_")}_${Date.now()}`;
  const voice = getAgentVoicePreset(input.agentId, input.voiceKey);
  const res = await fetch("/api/tts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      projectId: "ai-company-chat",
      sceneId,
      script,
      voiceId: voice.voiceId,
      speakingRate: voice.speakingRate,
      pitch: voice.pitch,
      prompt: voice.prompt,
      geminiVoiceName: voice.geminiVoiceName,
      strictCloudGeminiTts: true,
      ephemeral: true, // 채팅 음성은 GCS에 저장하지 않고 즉시 반환(재생 후 소멸)
    }),
    signal: timeoutSignal(45000), // 상한 필수 — 위 melo 주석과 같은 이유
  });
  const raw = await res.text().catch(() => "");
  let data: any = {};
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    data = { raw };
  }
  if (!res.ok || data?.error || !data?.voiceUrl) {
    const hint = data?.hint || data?.detail?.error?.message || data?.detail?.message || data?.error || data?.raw;
    const cloudError = data?.cloud_error ? `상세: ${data.cloud_error}` : "";
    const category = data?.category ? `분류: ${data.category}` : "";
    const detail = [hint, category, cloudError].filter(Boolean).join("\n");
    throw new Error(detail || `tts_failed_${res.status}`);
  }
  return { voiceUrl: data.voiceUrl, format: data.format, objectName: data.objectName };
}

// 직원 상세(페르소나) + 개인 지식·규칙 관리
export interface AgentBrain {
  meta: AgentInfo;
  prompt: string;
  memory: string;
  goal: string;
  tools: string[];
}
export async function getAgentDetail(id: string): Promise<AgentBrain> {
  return (await fetch(`/api/agent/detail?id=${encodeURIComponent(id)}`)).json();
}
export async function getAgentKnowledge(id: string): Promise<KnowledgeItem[]> {
  return (await fetch(`/api/agent/knowledge?id=${encodeURIComponent(id)}`)).json();
}
export async function addAgentKnowledge(id: string, text: string, type: KnowledgeType) {
  return (
    await fetch(`/api/agent/knowledge`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, text, type }),
    })
  ).json();
}
export async function deleteAgentKnowledge(id: string, text: string) {
  return (
    await fetch(`/api/agent/knowledge`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, text }),
    })
  ).json();
}
export async function saveAgentPersona(id: string, prompt: string) {
  return (
    await fetch(`/api/agent/persona`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, prompt }),
    })
  ).json();
}

export async function getHistory(): Promise<HistoryTurn[]> {
  return (await fetch("/api/history")).json();
}

// 대화(스레드)
export interface Conversation {
  id: string;
  title: string;
  projectId?: string;
  createdAt: string;
  updatedAt: string;
}
export async function getConversations(): Promise<Conversation[]> {
  // 날짜별 대화 목록(메시지가 쌓인 날) — 캘린더 점·리스트용.
  // 인증·서버 오류 시 배열이 아닌 {error} 가 올 수 있어 항상 배열로 정규화(렌더 .map 크래시 방지).
  const d = await (await fetch("/api/agent/conversations")).json();
  return Array.isArray(d) ? d : [];
}
export async function createConversation(title?: string, projectId?: string): Promise<Conversation> {
  return (
    await fetch("/api/conversations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, projectId }),
    })
  ).json();
}
export async function renameConversation(id: string, title: string): Promise<{ ok: boolean; title?: string }> {
  // 대화(날짜) 커스텀 제목 저장. 빈 title이면 서버가 기본 날짜 제목으로 복귀시킨다.
  return (
    await fetch(`/api/agent/conversation-title`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversationId: id, title }),
    })
  ).json();
}
export async function getConversationMessages(id: string): Promise<HistoryTurn[]> {
  const d = await (await fetch(`/api/agent/messages?conversationId=${encodeURIComponent(id)}`)).json();
  return ((d && d.items) || []).map((m: any) => ({
    role: m.role, agentId: m.agent_id || undefined, name: m.name || undefined, text: m.text,
    files: Array.isArray(m.files) ? m.files : undefined,
    ts: m.created_at ? (Date.parse(m.created_at) || undefined) : undefined,
    backgroundSeq: Number(m.background_seq) || 0,
  }));
}
export async function ensureDateConversation(date: string): Promise<Conversation> {
  // NK: 대화 id = 날짜 그대로. 서버 생성 불필요(메시지 첫 저장 시 생김).
  return { id: date, title: date, createdAt: "", updatedAt: "" };
}

export async function getSettings() {
  // app_settings(user_id별) 기반. 구독↔API 인증 모드를 설정에서 전환.
  return (await fetch("/api/agent/settings")).json();
}

export async function setMode(llmMode: string) {
  return (
    await fetch("/api/agent/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "mode", llmMode }),
    })
  ).json();
}

export interface LogStats { dates: number; oldest: string | null; newest: string | null }
export async function getLogStats(): Promise<LogStats> {
  const response = await fetch("/api/agent/settings?kind=logStats");
  if (!response.ok) throw new Error("대화 로그 통계를 불러오지 못했습니다.");
  return response.json();
}
export async function setLogRetention(days: number) {
  const response = await fetch("/api/agent/settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "logRetention", days }),
  });
  if (!response.ok) throw new Error("대화 로그 보존 설정을 저장하지 못했습니다.");
  return response.json();
}
export async function cleanupLogs() {
  const response = await fetch("/api/agent/settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "cleanupLogs" }),
  });
  if (!response.ok) throw new Error("대화 로그를 정리하지 못했습니다.");
  return response.json();
}

export interface IntegrationField {
  key: string;
  type: "text" | "password" | "number" | "select";
  label: string;
  hint?: string;
  required: boolean;
  options?: (string | number | { value: string | number; label: string })[];
  widget?: "toggle";
  secret: boolean;
  hasValue: boolean;
  value?: string | number;
  placeholder?: string;
}
export interface ToolIntegration {
  agentId: string;
  agentName: string;
  emoji: string;
  tool: string;
  fields: IntegrationField[];
  configured: boolean;
  oauth?: "google"; // 사용자별 OAuth 연동(싱크 gmail·calendar) — env 공용키가 아님
  connectedAs?: string; // 연결된 구글 계정(연동됨일 때만)
  // 사용자별 키 등록(BYOK, 예: 엣지 Polar) — 공용 env 키가 아니라 여기서 직접 입력·저장한다.
  // 서버는 값을 절대 되돌려주지 않으므로 비밀 필드는 hasValue(저장됨 여부)로만 표시된다.
  byok?: boolean;
}
export async function getIntegrations(): Promise<ToolIntegration[]> {
  return (await fetch("/api/agent/integrations")).json();
}
export async function saveIntegration(agentId: string, tool: string, values: Record<string, string>) {
  return (
    await fetch("/api/agent/integrations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agentId, tool, values }),
    })
  ).json();
}

// 스킬 연동 준비도 (비밀값 미포함 — 상태/누락 키 이름만)
export type SkillStatus = "ready" | "needs_config" | "no_tool";
export interface SkillReadiness {
  agentId: string;
  agentName: string;
  skill: string;
  file: string;
  requiredTools: string[];
  status: SkillStatus;
  missing: { tool: string; keys: string[] }[];
}
export async function getSkillReadiness(): Promise<SkillReadiness[]> {
  const integrations = await getIntegrations();
  return integrations.map((integration) => {
    const missingKeys = integration.fields
      .filter((field) => field.required && !field.hasValue && (field.value === undefined || field.value === ""))
      .map((field) => field.key);
    return {
      agentId: integration.agentId,
      agentName: integration.agentName,
      skill: integration.tool,
      file: `integration:${integration.tool}`,
      requiredTools: [integration.tool],
      status: integration.configured ? "ready" : "needs_config",
      missing: missingKeys.length ? [{ tool: integration.tool, keys: missingKeys }] : [],
    };
  });
}

// ── 헤르메스 스킬(절차적 기억) — 에이전트가 축적한 재사용 절차 ──
// createdAt: 이 스킬을 배운 날. 지식 항목과 같은 목록에 놓이므로 같은 정보를 줘야 한다.
export interface AgentSkill { name: string; category: string; description: string; pinned?: boolean; createdAt?: string; }
export interface AgentSkillDetail extends AgentSkill {
  content: string; tags: string; useCount: number; updatedAt: string;
}
export async function getSkills(): Promise<{ active: AgentSkill[]; archived: AgentSkill[] }> {
  return (await fetch("/api/agent/skills")).json();
}
export async function getSkillDetail(name: string): Promise<{ skill: AgentSkillDetail | null }> {
  return (await fetch(`/api/agent/skills?name=${encodeURIComponent(name)}`)).json();
}
export async function skillAction(action: "delete" | "pin" | "unpin" | "restore", name: string) {
  return (
    await fetch("/api/agent/skills", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, name }),
    })
  ).json();
}

// 연동 "연결 테스트" — NK 키 설정 여부 확인
export async function testIntegration(agentId: string, tool: string): Promise<{ ok: boolean; message: string }> {
  return (
    await fetch("/api/agent/integration-test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agentId, tool }),
    })
  ).json();
}

export async function setLocalModel(_localModel: string) {
  return { ok: true }; // NK: 로컬 모델 미사용(클라우드 고정)
}

export async function setApiKey(_apiKey: string) {
  return { ok: true }; // NK: 키는 스튜디오 공용 env 관리
}

export type ClaudeAuthMode = "subscription" | "api_key";
export interface ClaudeAuthStatus {
  mode: ClaudeAuthMode;
  source?: "user" | "master";
  userConfigured?: boolean;
  configured: boolean;
  oauthSet: boolean;
  apiKeySet: boolean;
  /** 구독 토큰이 막혀도 API 키로 이어받을 수 있는 상태인가. */
  fallbackReady?: boolean;
}

// ── 에이전트별 두뇌(제공사·모델) ────────────────────────────────────────────
export type ModelProvider = "anthropic" | "atlas" | "openai";
export interface ModelChoice {
  provider: ModelProvider;
  model: string;
}
export interface ModelCatalogEntry {
  label: string;
  keyLabel: string;
  /** 목록에 없는 모델 ID 를 직접 입력할 수 있는가(OpenAI 직접 호출용). */
  allowCustom: boolean;
  models: { id: string; label: string; tier?: "top" | "recommended" }[];
}
export type ModelCatalog = Record<ModelProvider, ModelCatalogEntry>;

/** 에이전트별 모델 선택 저장. 보낸 맵이 통째로 현재 설정이 된다(빈 값 = 기본값 복귀). */
export async function setAgentModels(selections: Record<string, ModelChoice>) {
  return (
    await fetch("/api/agent/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "agentModel", selections }),
    })
  ).json();
}
// 인증 모드 설정 (+ 선택적으로 토큰/키 동시 저장). app_settings(user_id별)에 영속.
export async function setClaudeAuth(payload: {
  authMode: ClaudeAuthMode;
  oauthToken?: string;
  apiKey?: string;
}) {
  return (
    await fetch("/api/agent/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload }),
    })
  ).json();
}

// 인증 진단 — 현재 키 종류 + 라이브 테스트 결과(비밀값 미노출)
export interface AuthDiag {
  mode: ClaudeAuthMode;
  source: string;
  oauthSet: boolean;
  apiKeySet: boolean;
  apiKeyKind: string;
  oauthKind: string;
  gateway: boolean;
  test: { ok: boolean; status: number; detail: string; requestId?: string; cfRay?: string } | null;
  /** 자격증명 없이 경로만 확인한 결과. 구독·API키가 똑같이 막힐 때 원인을 가른다. */
  reach?: {
    label: "direct" | "gateway";
    status: number;
    ms: number;
    colo?: string;
    reached: boolean;
    bodyHead?: string;
  }[];
}
export async function authDiag(): Promise<{ ok: boolean; diag?: AuthDiag; error?: string }> {
  return (
    await fetch("/api/agent/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "diag" }),
    })
  ).json();
}

export async function setAutonomous(enabled: boolean) {
  // 토글 상태 저장(영속). 실제 자율 스텝 실행은 autonomousStep 폴링이 담당.
  return (
    await fetch("/api/agent/autonomous", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    })
  ).json();
}

// 자율 근무 한 스텝 진행(출근+자율일 때만 서버가 실제 진행). 프런트가 주기 폴링으로 호출.
export async function autonomousStep(conversationId: string) {
  return (
    await fetch("/api/agent/autonomous-step", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversationId }),
    })
  ).json();
}

export async function autonomousStepNow() {
  return { ok: false, message: "자율 근무 자동 실행은 NK 클라우드에서 준비 중이에요." };
}

export async function setWork(workMode: "on" | "off") {
  return (
    await fetch("/api/agent/work", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workMode }),
    })
  ).json();
}

export interface KnowledgeItem {
  text: string;
  source: string;
  type?: KnowledgeType;
  createdAt?: string;
}

export async function getKnowledge(): Promise<KnowledgeItem[]> {
  return (await fetch("/api/agent/company-knowledge")).json();
}

export type KnowledgeType = "원칙" | "사실" | "결정";
export interface GraphNode { id: number; text: string; origin: string; type: KnowledgeType; degree: number; }
export interface GraphEdge { source: number; target: number; weight: number; }
export async function getKnowledgeGraph(): Promise<{ nodes: GraphNode[]; edges: GraphEdge[] }> {
  return (await fetch("/api/agent/knowledge-graph")).json();
}

export async function addKnowledge(text: string, type?: KnowledgeType) {
  return (
    await fetch("/api/agent/company-knowledge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(type ? { text, type } : { text }),
    })
  ).json();
}

export async function updateKnowledge(oldText: string, newText: string) {
  return (
    await fetch("/api/agent/company-knowledge", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ oldText, newText }),
    })
  ).json();
}

export async function deleteKnowledge(text: string) {
  return (
    await fetch("/api/agent/company-knowledge", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    })
  ).json();
}

// 회사 지식 AI 정리 — 정리안(병합·삭제·수정)을 받아 사람이 고른 것만 적용한다.
export type KnowledgeTidyKind = "merge" | "delete" | "edit";
export interface KnowledgeTidyOp {
  op: KnowledgeTidyKind;
  ids: string[];
  before: { id: string; n: number; type: string; text: string }[];
  text?: string;
  type?: string;
  reason: string;
}
export interface KnowledgeCounts { total: number; knowledgeOnly: number; breakdown: { rules: number; facts: number; decisions: number; skills: number } }
export interface KnowledgeTidyApplyResult {
  applied: { merge: number; delete: number; edit: number };
  skipped: { index: number; reason: string }[];
  before: KnowledgeCounts;
  after: KnowledgeCounts;
}

async function postKnowledgeAction(body: Record<string, unknown>) {
  const res = await fetch("/api/agent/company-knowledge", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({} as any));
  if (!res.ok || data?.error) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

export async function planKnowledgeTidy(): Promise<{ ops: KnowledgeTidyOp[]; itemCount: number; truncated: boolean }> {
  const data = await postKnowledgeAction({ action: "tidy_plan" });
  return { ops: Array.isArray(data.ops) ? data.ops : [], itemCount: Number(data.itemCount || 0), truncated: !!data.truncated };
}

export async function applyKnowledgeTidy(ops: KnowledgeTidyOp[]): Promise<KnowledgeTidyApplyResult> {
  return postKnowledgeAction({
    action: "tidy_apply",
    ops: ops.map(({ op, ids, text, type }) => ({ op, ids, text, type })),
  });
}

// 진행 중 프로젝트 보드 (홈)
export type StageStatus = "todo" | "doing" | "done";
export interface ProjectStage { title: string; status: StageStatus }
export interface Project {
  id: string;
  name: string;
  summary?: string;
  status: "active" | "paused" | "done";
  goal?: string;
  stages: ProjectStage[];
  nextAction?: string;
  updatedAt: string;
  collapsed: boolean;
  order: number;
}
export async function getProjects(): Promise<Project[]> {
  // 인증·서버 오류 시 {error} 가 올 수 있어 항상 배열로 정규화(렌더 .map/.filter 크래시 방지).
  const d = await (await fetch("/api/agent/projects")).json();
  return Array.isArray(d) ? d : [];
}
export async function setProjectStage(projectId: string, index: number, status: StageStatus) {
  return (
    await fetch("/api/agent/project-stage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId, index, status }),
    })
  ).json();
}
export async function setProjectCollapsed(projectId: string, collapsed: boolean) {
  const response = await fetch("/api/agent/project-layout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "collapse", projectId, collapsed }),
  });
  if (!response.ok) throw new Error("project_collapse_failed");
  return response.json();
}
export async function reorderProjectCards(projectIds: string[]) {
  const response = await fetch("/api/agent/project-layout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "reorder", projectIds }),
  });
  if (!response.ok) throw new Error("project_reorder_failed");
  return response.json();
}

// 서식 문서(form_fill) 산출물 — 서버가 만든 파일과 계산 결과를 그대로 받는다.
// ★금액은 전부 서버(_form-calc.ts)가 계산한 값이다. 화면에서 다시 계산하지 않는다.
export interface FormFile {
  format: string;      // docx · xlsx · pdf
  path: string;        // 회사 파일 경로(업무/<날짜>/…)
  name: string;
  contentType: string;
  size: number;
}
export interface FormMissingField {
  index?: number;
  field: string;
  reason?: string;
}
export interface FormOutput {
  kind: "form";
  status: "ready" | "needs_input" | "error";
  /** status==="error" 일 때 실패 이유 원문(채팅에 나온 것과 같은 문구). */
  error?: string;
  formId: string;
  formName: string;
  docNo?: string;
  data?: any;                 // quote/v1 (totals 포함)
  missing?: FormMissingField[];
  files?: FormFile[];
  availableFormats?: string[]; // 이 서식으로 만들 수 있는 포맷
  warnings?: string[];         // 일부 포맷만 실패했을 때의 안내(예: PDF 변환 실패)
  notice?: string;             // 서버가 무언가를 보정했을 때의 고지(예: formId 오타 보정)
  workId?: string;
  promptEcho?: string;
}

// 결과(산출물) 리스트
export interface ResultItem {
  id: string;
  agentId: string;
  agentName: string;
  file: string;
  url: string;
  kind: "image" | "video" | "audio" | "ppt" | "pdf" | "form";
  docData?: { title?: string; subtitle?: string; slides?: any[]; sections?: any[] };
  /** 서식 문서(form_fill) 산출물 — 표·합계 미리보기와 포맷별 다운로드에 쓴다. */
  formData?: FormOutput;
  prompt?: string;
  provider?: string;
  note?: string;
  reviewStatus: "pending" | "approved" | "revise" | "discarded";
  createdAt: number;
  /** 검수 승인 시 등록된 '회사 업무' 위치 — 업무 파일에서 이 날짜 폴더를 열면 산출물이 있다. */
  workDateKey?: string;
  workItemId?: string;
}
// NK: 검수 결과 = 잡(agent_jobs) 중 산출물 있는 것. /api/agent/jobs 를 ResultItem 으로 변환.
const NK_AGENT_NAMES: Record<string, string> = {
  core: "코어", edge: "엣지", radar: "레이더", maki: "마키", plot: "플롯", ink: "잉크",
  pixel: "픽셀", beat: "비트", engi: "엔지", reach: "리치", sync: "싱크",
};
export async function getResults(limit = 30): Promise<{ items: ResultItem[]; total: number }> {
  const d = await (await fetch(`/api/agent/jobs?limit=${limit}`)).json();
  const all = ((d && d.items) || []).filter((j: any) => {
    if (j.status === "cancelled") return false;
    // 실패한 서식 작업도 보여준다 — 이유를 보고 다시 시도할 수 있어야 한다(§6.5 C).
    if (!j.output) return j.type === "form_fill" && j.status === "error";
    const o = j.output;
    // objectName 만 있고 서명 URL 이 만료된 산출물도 보고에 남아야 한다(그 경우 프록시로 연다).
    return o.objectName || o.signedUrl || o.videoUrl || o.audioUrl || o.dataUrl || o.kind === "ppt" || o.kind === "pdf" || o.kind === "form";
  });
  const items: ResultItem[] = all.map((j: any) => {
    const out = j.output || {};
    const isDoc = out.kind === "ppt" || out.kind === "pdf";
    const failedForm = !j.output && j.type === "form_fill";
    const isForm = out.kind === "form" || failedForm;
    return {
      id: j.id, agentId: j.agent_id, agentName: NK_AGENT_NAMES[j.agent_id] || j.agent_id,
      file: j.type,
      // 서명 URL 은 1시간이면 죽는다. 저장 위치가 있으면 같은 오리진 프록시를 먼저 쓴다
      // (예전엔 만료된 서명 URL 을 그대로 써서 시간이 지나면 보고의 그림이 전부 깨졌다).
      url: mediaUrlFromOutput(out),
      kind: (out.kind === "form" ? "form" : out.kind === "ppt" ? "ppt" : out.kind === "pdf" ? "pdf" : out.audioUrl ? "audio" : out.videoUrl ? "video" : "image") as ResultItem["kind"],
      docData: isDoc ? { title: out.title, subtitle: out.subtitle, slides: out.slides, sections: out.sections } : undefined,
      formData: isForm
        ? (failedForm
            // 실패는 output 이 없다 — 화면이 쓸 수 있는 최소 형태로 만들어 준다.
            ? ({ kind: "form", status: "error", formId: "", formName: "서식 문서",
                 error: String(j.error || ""), promptEcho: (j.input && j.input.prompt) || "" } as any)
            : (out as FormOutput))
        : undefined,
      prompt: (j.input && j.input.prompt) || out.promptEcho || "", provider: out.provider || out.model || "",
      note: j.review_note || "", reviewStatus: j.review_status || "pending",
      createdAt: Date.parse(j.created_at) || 0,
      workDateKey: out.workDateKey || "",
      workItemId: out.workItemId || "",
    };
  });
  return { items, total: items.length };
}
export interface AgentMessage {
  role: "agent";
  agentId?: string;
  name?: string;
  emoji?: string;
  text: string;
  files?: ChatFileReference[];
}

export interface ChatFileReference {
  source: "company-file" | "generated";
  name: string;
  contentType: string;
  path?: string;
  size?: number;
  jobId?: string;
  kind?: string;
  autoOpen?: boolean;
}

/**
 * 채팅에서 '지목한 항목'. 보고의 최근 처리·업무 폴더 항목에서 말풍선/채팅을 누르면 입력창에 칩으로 붙고,
 * 보낼 때 서버로 함께 간다. 서버는 그 잡·업무를 읽어 사용자 메시지에 산출물 카드와
 * "[참조 산출물: … jobId=…]" 줄을 붙여, 직원이 "이걸로 영상 만들어줘" 를 알아듣게 한다.
 */
export interface ChatReference {
  kind: "job" | "work" | "folder" | "file";
  jobId?: string;
  workId?: string;
  title: string;
  mediaKind?: string;
  url?: string;
  objectName?: string;
  dateKey?: string;
  /** 폴더·파일 지목(업무 파일): 폴더는 그 안 항목 목록을, 파일은 경로·형식·저장 이름을 직원에게 알려준다. */
  path?: string;
}

/** 지목한 항목을 사용자 말풍선에 그릴 파일 카드로(서버가 붙여 주는 것과 같은 모양). */
export function referenceFileCard(ref: ChatReference): ChatFileReference | null {
  if (!ref.jobId) return null;
  const mk = String(ref.mediaKind || "image");
  const contentType = mk === "video" ? "video/mp4" : mk === "audio" ? "audio/mpeg" : mk === "pdf" ? "application/pdf" : mk === "ppt" ? "application/vnd.openxmlformats-officedocument.presentationml.presentation" : "image/png";
  return { source: "generated", jobId: ref.jobId, name: ref.title.slice(0, 80), contentType, kind: mk };
}

export async function getAgentJob(id: string): Promise<any> {
  const res = await fetch(`/api/agent/job?id=${encodeURIComponent(id)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.job) throw new Error(data?.error || "생성 파일 정보를 불러오지 못했어요.");
  return data.job;
}
/** 산출물을 여는 주소 — 저장 위치(프록시) 우선, 없으면 그때 받은 URL. */
/** GCS 서명/공개 URL 에서 저장 경로(버킷 제외)를 되찾는다. 못 찾으면 "". */
export function objectNameFromStorageUrl(raw: string): string {
  try {
    const u = new URL(String(raw || ""));
    if (u.hostname === "storage.googleapis.com") {
      const p = u.pathname.replace(/^\/+/, "");
      const i = p.indexOf("/");
      return i > 0 ? decodeURIComponent(p.slice(i + 1)) : "";
    }
    if (/^.+\.storage\.googleapis\.com$/.test(u.hostname)) return decodeURIComponent(u.pathname.replace(/^\/+/, ""));
  } catch { /* URL 아님 */ }
  return "";
}

/** 산출물의 저장 경로. objectName 이 없으면(옛 영상 잡) 서명 URL 에서 되찾는다. */
export function outputObjectName(output: any): string {
  const direct = String(output?.objectName || output?.projectObjectName || "").replace(/^gs:\/\/[^/]+\//, "");
  return direct || objectNameFromStorageUrl(String(output?.videoUrl || output?.audioUrl || output?.signedUrl || ""));
}

export function mediaUrlFromOutput(output: any): string {
  const objectName = outputObjectName(output);
  if (objectName) return withMediaToken(`/api/media/proxy?objectName=${encodeURIComponent(objectName)}`);
  return String(output?.signedUrl || output?.imageUrl || output?.videoUrl || output?.audioUrl || output?.dataUrl || "");
}

export async function reviewResult(
  id: string,
  action: "approve" | "revise" | "discard",
  note?: string
): Promise<{ ok: boolean; reviewStatus?: string; message?: AgentMessage }> {
  const d = await (
    await fetch("/api/agent/review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id,
        decision: action === "approve" ? "approved" : action === "discard" ? "discarded" : "revise",
        note,
      }),
    })
  ).json();
  if (!d.ok) throw new Error(d.error || "검수 처리에 실패했어요.");
  // 담당 직원의 답(승인 완료·재생성 시작 안내)을 채팅에 띄우도록 메시지를 함께 돌려준다.
  const raw = d.message;
  const message: AgentMessage | undefined = raw
    ? {
        role: "agent",
        agentId: raw.agent_id || raw.agentId,
        name: raw.name,
        emoji: AGENT_EMOJI[raw.agent_id || raw.agentId] || raw.emoji,
        text: raw.text,
        files: Array.isArray(raw.files) ? raw.files : undefined,
      }
    : undefined;
  return { ok: true, reviewStatus: d.job?.review_status, message };
}

export async function cancelResult(id: string): Promise<{ ok: boolean; message?: AgentMessage }> {
  const d = await (
    await fetch("/api/agent/cancel-job", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    })
  ).json();
  // 서버 DB 행은 agent_id(snake_case) — 클라이언트 AgentMessage는 agentId(camelCase)로 매핑
  const raw = d.message;
  const message: AgentMessage | undefined = raw
    ? {
        role: "agent",
        agentId: raw.agent_id || raw.agentId,
        name: raw.name,
        emoji: AGENT_EMOJI[raw.agent_id || raw.agentId] || raw.emoji,
        text: raw.text,
        files: Array.isArray(raw.files) ? raw.files : undefined,
      }
    : undefined;
  return { ok: !!d.ok, message };
}

/**
 * 산출물이 정리된 '업무 파일' 폴더로 이동. 클라우드 앱이라 로컬 폴더 개념은 없고,
 * 검수 승인 시 등록된 업무의 날짜 폴더가 그 산출물의 실제 위치다.
 * (예전에는 무조건 실패만 반환해서 버튼을 눌러도 아무 일도 일어나지 않았다.)
 */
export function openResultFolder(item: { workDateKey?: string }): { ok: boolean; message: string } {
  const dateKey = String(item?.workDateKey || "").trim();
  if (!dateKey) {
    return { ok: false, message: "아직 업무 파일에 정리되지 않았어요. ‘검토 승인’하면 그날 폴더에 등록돼요." };
  }
  dispatchUiAction({ action: "company_files.view", dateKey });
  return { ok: true, message: "" };
}

// 서버 → 클라이언트 폴링: 백그라운드 보고 메시지 + 작업중 에이전트
export interface LiveEvents {
  seq: number;
  messages: { seq: number; turn: HistoryTurn }[];
  working: string[];
}

export async function getEvents(since: number, conversationId = "main"): Promise<LiveEvents> {
  // queued 는 실행 직전의 짧은 과도 상태다. 오래된 queued 를 업무 중으로 표시하면
  // waitUntil 유실 한 건이 아바타를 영구 점등하므로 서버 정리와 별도로 5분 상한을 둔다.
  const isActiveAgentJob = (job: any): boolean => {
    if (job?.status === "working") return true;
    if (job?.status !== "queued") return false;
    const createdAt = Date.parse(String(job?.created_at || ""));
    return Number.isFinite(createdAt) && Date.now() - createdAt < 5 * 60 * 1000;
  };
  try {
    const d = await (await fetch("/api/agent/jobs?limit=20")).json();
    const jobs: any[] = d?.items ?? [];
    const working = [
      ...new Set(
        jobs
          .filter(isActiveAgentJob)
          .map((j) => j.agent_id)
          .filter(Boolean)
      ),
    ];
    if (since < 0) return { seq: since, messages: [], working };
    const response = await fetch(`/api/agent/events?conversationId=${encodeURIComponent(conversationId)}&since=${since}`);
    if (!response.ok) return { seq: since, messages: [], working };
    const events = await response.json();
    return { seq: Number(events.seq) || since, working, messages: (events.items || []).map((m: any) => ({
      seq: Number(m.background_seq), turn: { role: m.role, agentId: m.agent_id || undefined, name: m.name || undefined,
        text: m.text, files: Array.isArray(m.files) ? m.files : [], ts: Date.parse(m.created_at) || undefined },
    })) };
  } catch {
    return { seq: since, messages: [], working: [] };
  }
}

// 산출물(이미지·영상·문서 등)이 달린 잡인지 — 이런 잡은 '보고'(Results)에서 검토하므로 '승인'에선 제외.
function hasDeliverableOutput(j: any): boolean {
  const o = j?.output;
  if (!o) return false;
  return !!(o.signedUrl || o.videoUrl || o.audioUrl || o.dataUrl || o.kind === "ppt" || o.kind === "pdf" || o.kind === "form");
}
// 승인 카드에 보여줄 작업 요약 만들기 — 잡 종류(type)+입력(input)으로 사람이 읽을 한 줄.
const APPROVAL_TOOL_LABEL: Record<string, string> = {
  gmail_send: "메일 발송", calendar_create: "구글 캘린더 일정 추가", calendar_delete: "구글 캘린더 일정 삭제", gmail_trash: "Gmail 메일 휴지통 이동", publish: "SNS 발행",
  daum_mail_purge: "다음 메일 영구 삭제",
  image: "이미지 생성", video: "영상 생성", sound: "효과음 생성", music: "BGM 생성",
  scenario: "시나리오 생성", ppt: "PPT 생성", pdf: "PDF 문서 생성", form_list: "서식 목록 조회", form_fill: "서식 문서 작성",
};
// 외부에 영향을 주는(되돌리기 어려운) 도구 — 카드에 'external' 배지로 강조.
const APPROVAL_EXTERNAL_TOOLS = new Set(["gmail_send", "calendar_create", "calendar_delete", "gmail_trash", "publish", "daum_mail_purge"]);
function fmtWhen(s?: string): string {
  if (!s) return "";
  const m = /(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(s));
  return m ? `${m[2]}/${m[3]} ${m[4]}:${m[5]}` : String(s);
}
function summarizeApprovalJob(j: any) {
  const input = j.input || {};
  const label = APPROVAL_TOOL_LABEL[j.type] || j.type || "작업";
  let title: string;
  let reason: string | undefined = input.description ? String(input.description).slice(0, 120) : undefined;
  if (j.type === "gmail_send") {
    // 메일은 받는사람·제목을 카드에 명시(오발송 방지) + 본문 일부를 reason으로.
    title = `${label}: ${input.subject || "(제목 없음)"} → ${input.to || "?"}`;
    reason = input.body ? String(input.body).slice(0, 160) : undefined;
  } else if (j.type === "daum_mail_purge") {
    // 되살릴 수 없는 삭제 — 몇 통인지와 지울 메일 제목을 카드에 그대로 보인다.
    title = `${label}: ${input.folder || "휴지통"} ${input.count ?? (Array.isArray(input.uids) ? input.uids.length : "?")}통${input.all ? " (전체)" : ""}`;
    reason = input.planSummary ? String(input.planSummary).replace(/\*\*/g, "").split("\n").slice(2).join(" · ").slice(0, 200) : undefined;
  } else {
    const detail = input.summary || input.title || input.prompt || input.topic || input.caption || input.query || "";
    const when = fmtWhen(input.start);
    title = `${label}${detail ? `: ${String(detail).slice(0, 60)}` : ""}${when ? ` (${when})` : ""}`;
  }
  return {
    id: j.id,
    agentId: j.agent_id,
    agentName: NK_AGENT_NAMES[j.agent_id] || j.agent_id,
    title,
    tool: j.type,
    command: j.type,
    kind: APPROVAL_EXTERNAL_TOOLS.has(j.type) ? "external" : undefined,
    reason,
  };
}
export async function getApprovals(): Promise<{ pending: any[]; history: any[] }> {
  // agent_jobs에서 review_pending 잡을 승인 대기 목록으로 반환.
  // 역할 분리: 산출물이 있는 잡은 '보고'에서 검토 → 여기선 제외해 중복 표시를 막는다.
  // 따라서 '승인'에는 산출물 없이 실행 허가만 필요한 잡(외부/로컬 명령 등)만 남는다.
  try {
    const d = await (await fetch("/api/agent/jobs?limit=20")).json();
    const jobs: any[] = d?.items ?? [];
    const pending = jobs
      .filter((j) => j.status === "review_pending" && j.review_status === "pending" && !hasDeliverableOutput(j))
      .map(summarizeApprovalJob);
    return { pending, history: [] };
  } catch {
    return { pending: [], history: [] };
  }
}

// 승인 = 검수 게이트 통과(확정) + 게이트 도구면 실제 실행. 실패 시 throw(원인을 화면에 드러냄).
export async function approveItem(id: string) {
  const res = await fetch(`/api/agent/review`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, decision: "approved" }),
  });
  const data = await res.json().catch(() => ({} as any));
  if (!res.ok || data?.error) throw new Error(data?.error || `승인 실패 (HTTP ${res.status})`);
  return data;
}

/**
 * 승인한 발행을 채널마다 따로(동시에) 올린다. 한 요청에서 다 올리면 100초를 넘어 524 로 끊겼다.
 * 응답을 못 받은 채널(시간 초과 등)은 '확인 필요' 실패로 기록해, 마지막 채널이 끝나면 서버가 한 번 마무리한다.
 * 마무리 메시지(done)가 온 응답의 message 를 돌려준다.
 */
export async function runPublishSteps(jobId: string, steps: { index: number; platform: string }[]): Promise<any | null> {
  // 같은 브라우저의 다른 창에 열린 SNS 세팅 배포 화면(brand-studio.js 'nk-agent-publish')이
  // 새로고침 없이 스피너·배포 완료를 갱신하도록 시작·채널 완료·마무리를 알린다.
  const announce = (msg: Record<string, unknown>) => {
    try { const ch = new BroadcastChannel("nk-agent-publish"); ch.postMessage({ jobId, ...msg }); ch.close(); } catch { /* 미지원 브라우저 */ }
  };
  announce({ type: "start" });
  const post = async (body: Record<string, unknown>) => {
    const res = await fetch("/api/agent/publish-step", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jobId, ...body }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.error) throw new Error(data?.error || `HTTP ${res.status}`);
    return data;
  };
  const results = await Promise.all(steps.map(async (step) => {
    try {
      return await post({ index: step.index });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return post({ index: step.index, abandon: true, reason: `응답을 받지 못했어요(${reason})` }).catch(() => null);
    } finally {
      announce({ type: "step", index: step.index, platform: step.platform });
    }
  }));
  announce({ type: "done" });
  return results.find((data) => data?.done)?.message || null;
}

// 알람(리마인더) 한 건.
export interface DueReminder { id: string; fire_at: string; text: string }
// 알람 폴링: due(경과/실행 → 서버가 삭제하며 반환, 울림용) + upcoming(예정 목록, 예약 패널용).
export async function getReminders(): Promise<{ due: DueReminder[]; upcoming: DueReminder[] }> {
  try {
    const d = await (await fetch("/api/agent/reminders")).json();
    return { due: Array.isArray(d?.due) ? d.due : [], upcoming: Array.isArray(d?.upcoming) ? d.upcoming : [] };
  } catch {
    return { due: [], upcoming: [] };
  }
}
// 엣지 일일 수익 브리핑: 그날 첫 접속 시 1회. 서버가 KST 기준 시각·중복 여부를 판단하므로
// 프런트는 알람 폴링 사이클에 얹어 호출만 하고 due:true 일 때 말풍선으로 띄운다.
export interface EdgeBrief { agentId: string; name: string; emoji: string; text: string }
export async function getEdgeBrief(conversationId: string): Promise<EdgeBrief | null> {
  try {
    const d = await (await fetch(`/api/agent/edge-brief?conversationId=${encodeURIComponent(conversationId)}`)).json();
    return d?.due && d?.brief?.text ? (d.brief as EdgeBrief) : null;
  } catch {
    return null;
  }
}

// 예약 직접 삭제(사용자 삭제 지시).
export async function deleteReminder(id: string): Promise<{ ok: boolean }> {
  try {
    const d = await (await fetch("/api/agent/reminder-delete", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }),
    })).json();
    return { ok: !!d?.ok };
  } catch {
    return { ok: false };
  }
}

// 승인 대기(실행 전) 잡을 일괄 정리(취소). 테스트로 쌓인 잔여 승인 비우기용.
export async function clearApprovals(): Promise<{ ok: boolean; cleared: number }> {
  const res = await fetch(`/api/agent/clear-approvals`, { method: "POST" });
  const data = await res.json().catch(() => ({} as any));
  if (!res.ok || data?.error) throw new Error(data?.error || `정리 실패 (HTTP ${res.status})`);
  return data;
}

// 거절 = 작업 취소. 담당 직원이 취소 멘트 + 관련 지식 정리. 실패 시 throw.
export async function rejectItem(id: string) {
  const res = await fetch(`/api/agent/cancel-job`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  });
  const data = await res.json().catch(() => ({} as any));
  if (!res.ok || data?.error) throw new Error(data?.error || `거절 실패 (HTTP ${res.status})`);
  return data;
}

const AGENT_EMOJI: Record<string, string> = {
  core: "🧭", edge: "💼", radar: "🔍", maki: "📈", plot: "🎬",
  ink: "✍️", pixel: "🎨", beat: "🎵", engi: "💻", reach: "📡", sync: "📱",
};

export type SSEHandler = (event: string, data: any) => void;

/** SSE 채팅 스트림. fetch + ReadableStream 으로 직접 파싱 (POST 본문 필요하므로 EventSource 불가) */
export interface HistoryTurn {
  role: "user" | "agent";
  agentId?: string;
  name?: string;
  emoji?: string;
  text: string;
  files?: ChatFileReference[];
  ts?: number; // 메시지 시각(ms) — 채팅 시각 표시용
  backgroundSeq?: number;
}

// 브라우저 로컬 현재시각을 시간대 오프셋 포함 ISO8601로. (예: 2026-06-20T11:30:00-05:00)
// 서버(UTC)는 사용자 시간대를 모르므로 이 값을 보내 "오늘"·캘린더 시각을 정확히 맞춘다.
function localNowISO(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const off = -d.getTimezoneOffset(); // 분, UTC 기준 동(+)/서(-)
  const sign = off >= 0 ? "+" : "-";
  const a = Math.abs(off);
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${sign}${p(Math.floor(a / 60))}:${p(a % 60)}`;
}

/**
 * NK SSE 채팅. POST /api/agent/chat → text/event-stream 응답.
 * 에이전트가 발언을 완료하는 즉시 SSE 이벤트를 수신 → 실시간 순차 대화(진짜 티키타카).
 * Chat·VisualNovel 컴포넌트는 그대로 작동(turn_start/turn_end 이벤트 동일).
 */
export async function streamChat(
  message: string,
  onEvent: SSEHandler,
  opts: {
    apiKey?: string;
    history?: HistoryTurn[];
    focusAgent?: string;
    conversationId?: string;
    signal?: AbortSignal;
    imageBase64?: string;
    imageMimeType?: string;
    images?: { base64: string; mimeType: string }[];
    references?: ChatReference[];
  } = {}
): Promise<void> {
  const convId = opts.conversationId || "main";

  // 다중 첨부(images)를 우선 사용하되, 단일 레거시 필드(imageBase64)도 함께 채워 하위호환 유지.
  const images = (opts.images && opts.images.length)
    ? opts.images
    : (opts.imageBase64 ? [{ base64: opts.imageBase64, mimeType: opts.imageMimeType || "image/jpeg" }] : []);

  onEvent("status", { backend: "cloud", reason: "NK Claude" });

  // 첫 요청 본문. 서버가 단계가 많아 '이어하기' 토큰(resume 이벤트)을 주면, 같은 턴 안에서
  // 이 토큰만 실어 새 요청을 연다 — 사용자가 같은 말을 다시 칠 필요가 없다(2026-12-11).
  let body: Record<string, unknown> = {
    message,
    conversationId: convId,
    focusAgent: opts.focusAgent,
    images,
    // 지목한 항목들(보고·업무 폴더에서 고른 산출물, 여러 개 가능) — 서버가 잡·업무를 읽어 직원에게 알려준다.
    references: (opts.references || []).slice(0, 10).map((r) => ({ kind: r.kind, jobId: r.jobId, workId: r.workId, title: r.title, path: r.path, dateKey: r.dateKey })),
    // 하위호환: 서버가 아직 단일 필드만 읽어도 첫 첨부는 전달되도록 유지
    imageBase64: images[0]?.base64,
    imageMimeType: images[0]?.mimeType,
    clientNow: localNowISO(), // 브라우저 로컬 현재시각(시간대 오프셋 포함) → 에이전트가 "오늘"을 정확히 알게
  };

  const decoder = new TextDecoder();
  let agentEmitted = 0;
  let sawDone = false;      // 서버가 턴을 정상 종료했는가
  let lastAgentText = "";   // 마지막 발언 — 끊긴 지점을 사용자에게 알려주기 위해 보관

  for (let relay = 0; ; relay++) {
    const res = await fetch("/api/agent/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: opts.signal,
    });

    if (!res.ok) {
      let errBody: any = {};
      try { errBody = await res.json(); } catch {}
      const err = errBody?.error || "전송 실패";
      onEvent("turn_start", { agentId: "core", name: "코어", emoji: "🧭" });
      onEvent("turn_end", { agentId: "core", text: relay ? `⚠️ 이어서 진행하지 못했어요: ${err}` : `⚠️ ${err}` });
      onEvent("done", {});
      return;
    }

    // SSE 스트림 읽기 — 에이전트 발언이 완료될 때마다 즉시 수신해 표시.
    const reader = res.body?.getReader();
    if (!reader) {
      onEvent("turn_start", { agentId: "core", name: "코어", emoji: "" });
      onEvent("turn_end", { agentId: "core", text: "⚠️ 스트림 연결에 실패했어요." });
      onEvent("done", {});
      return;
    }

    let buffer = "";
    let resumeToken = "";
    sawDone = false;
    try {
      outer: while (true) {
        if (opts.signal?.aborted) break;
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop() ?? "";

        for (const part of parts) {
          const dataLine = part.split("\n").find((l) => l.startsWith("data: "));
          if (!dataLine) continue;
          let event: any;
          try { event = JSON.parse(dataLine.slice(6)); } catch { continue; }

          if (event.type === "msg" && event.msg?.role === "agent") {
            const m = event.msg;
            onEvent("turn_start", { agentId: m.agent_id, name: m.name, emoji: AGENT_EMOJI[m.agent_id] || "" });
            onEvent("turn_end", { agentId: m.agent_id, text: m.text, files: Array.isArray(m.files) ? m.files : [] });
            agentEmitted++;
            lastAgentText = String(m.text || "");
          } else if (event.type === "job_ready") {
            onEvent("job_ready", { payload: event.payload });
          } else if (event.type === "ui_action") {
            onEvent("ui_action", { action: event.action });
          } else if (event.type === "resume" && typeof event.resume === "string") {
            resumeToken = event.resume;
          } else if (event.type === "done") {
            sawDone = true;
            break outer;
          }
        }
      }
    } finally {
      try { reader.cancel(); } catch {}
    }

    // 남은 단계가 있으면 새 요청으로 이어 간다(서버 서명 토큰 — 남은 일만 실행, 사용자 메시지는 다시 쓰지 않는다).
    if (!sawDone || !resumeToken || opts.signal?.aborted || relay >= 20) break;
    body = { conversationId: convId, focusAgent: opts.focusAgent, clientNow: localNowISO(), resume: resumeToken };
  }

  if (agentEmitted === 0 && !opts.signal?.aborted) {
    onEvent("turn_start", { agentId: "core", name: "코어", emoji: "" });
    onEvent("turn_end", {
      agentId: "core",
      text: "⚠️ 응답을 받지 못했어요. 가능한 원인: ① 모두 퇴근(휴식) 상태 — 출근시켜 주세요. ② 인증 문제 — 설정 → 🔍 인증 진단을 확인해 주세요. ③ 서버 처리 지연 — 잠시 후 다시 시도해 주세요.",
    });
  } else if (!sawDone && !opts.signal?.aborted) {
    // done 없이 스트림이 끊긴 경우(서버 워커 종료·네트워크 단절). 예전엔 조용히 넘어가서
    // "🔎 … 조회 중이에요…"가 마지막 말로 남아 아무 반응 없는 것처럼 보였다. 이제 끊김을 알린다.
    // 진행 안내로 끝났는지 판별 — "…조회 중이에요…", "…실행 중이에요…", "…잠시 기다려주세요…"
    const pending = /(중이에요…?|기다려주세요…?)$/.test(lastAgentText.trim())
      ? ` (진행 중이던 단계: ${lastAgentText.trim()})`
      : "";
    onEvent("turn_start", { agentId: "core", name: "코어", emoji: AGENT_EMOJI.core || "" });
    onEvent("turn_end", {
      agentId: "core",
      text: `⚠️ 응답이 중간에 끊겼어요${pending}. 같은 내용으로 다시 요청하시면 이어서 진행할게요.`,
    });
  }
  onEvent("done", {});
}

// ── 제작 캔버스(노드 UI) · 에이전트 모드 ─────────────────────────────────────
export type ProductionNodeType = "common" | "location" | "character" | "cut";
export type ProductionEdgeType = "sequence" | "cutRef" | "location" | "character" | "commonOverride";
export interface ProductionNode { id: string; type: ProductionNodeType; label: string; data: Record<string, any> }
export interface ProductionEdge { id: string; type: ProductionEdgeType; from: string; to: string; label?: string }
export interface ProductionGraph {
  projectId: string;
  title: string;
  header: string;
  nodes: ProductionNode[];
  edges: ProductionEdge[];
  summary: { scenes: number; storyboards?: number; approvedStoryboards?: number; stills: number; clips: number };
  // 프로젝트에 저장된 캔버스 배치(payload.canvasLayout). 없으면 null.
  canvasLayout?: unknown;
  // 노래 구간 목록(payload.songSections 의 id·label·role). 컷 순서 변경 검사에 쓴다.
  songSections?: Array<{ id: string; label: string; role: string }>;
  // 프로젝트 스타일 앵커(첫 세트 시트). 이후 모든 시트·스틸이 이 이미지의 그림체를 참조한다.
  styleAnchor?: { objectName: string; sheetId: string; setName: string; url: string; pickedBy?: string; createdAt?: string } | null;
  // 프리비즈 문서(payload.previz — 세트 무대·컷별 인물/카메라 키프레임). 없으면 null.
  previz?: unknown;
}

export async function getProductionGraph(projectId: string): Promise<ProductionGraph> {
  const res = await fetch(`/api/agent/production-graph?projectId=${encodeURIComponent(projectId)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "제작 캔버스 데이터를 불러오지 못했어요.");
  return data as ProductionGraph;
}

export interface ProjectImageAsset {
  name: string;
  size: number;
  contentType: string;
  timeCreated: string;
  updated: string;
  signedUrl: string;
}

/** 프로젝트 이미지 저장소. signedUrl은 목록 미리보기용이고, 등록 시에는 만료되지 않는 objectName만 저장한다. */
export async function listProjectImages(projectId: string): Promise<ProjectImageAsset[]> {
  const res = await fetch(`/api/image/library?projectId=${encodeURIComponent(projectId)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "이미지 저장소를 불러오지 못했어요.");
  return Array.isArray(data?.items) ? data.items : [];
}

/** 사용자가 고른 로컬 이미지를 프로젝트 저장소의 image/ 경로에 업로드한다. */
export async function uploadProjectImage(projectId: string, file: File): Promise<{ objectName: string; signedUrl: string }> {
  const body = new FormData();
  body.set("projectId", projectId);
  body.set("kind", "image");
  body.set("file", file);
  const res = await fetch("/api/image/upload", { method: "POST", body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.objectName) throw new Error(data?.error || "이미지를 추가하지 못했어요.");
  return { objectName: String(data.objectName), signedUrl: String(data.signedUrl || "") };
}

export type ProductionImageTarget =
  | { type: "cut"; sceneId: string | number }
  | { type: "location"; locationName: string };

/** 저장소 이미지를 현재 컷 스틸 또는 장소의 부감 마스터로 등록한다. */
export async function assignProductionImage(projectId: string, target: ProductionImageTarget, objectName: string): Promise<void> {
  const res = await fetch("/api/agent/production-assets", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projectId, target, objectName }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "이미지를 등록하지 못했어요.");
}

export interface StudioProjectRef { id: string; title: string; shared: boolean }
export async function listStudioProjects(): Promise<StudioProjectRef[]> {
  const res = await fetch("/api/project/list");
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "프로젝트 목록을 불러오지 못했어요.");
  const own: StudioProjectRef[] = (Array.isArray(data?.ids) ? data.ids : []).map((id: unknown) => ({ id: String(id), title: String(id), shared: false }));
  const shared: StudioProjectRef[] = (Array.isArray(data?.shared) ? data.shared : []).map((s: any) => ({
    id: String(s?.projectId || s?.id || ""), title: String(s?.title || s?.projectId || ""), shared: true,
  })).filter((s: StudioProjectRef) => s.id);
  return [...own, ...shared];
}

/** 캔버스 배치를 프로젝트 payload.canvasLayout 에 저장한다. 배치는 UI 상태라 에이전트 잡을 거치지 않는다(씬·프롬프트는 건드리지 않음). */
export async function saveCanvasLayout(projectId: string, layout: unknown): Promise<void> {
  const res = await fetch("/api/project/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projectId, payload: { canvasLayout: layout } }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "캔버스 배치를 저장하지 못했어요.");
}

/** 프리비즈 문서를 프로젝트 payload.previz 에 저장한다. 3D 배치는 창작자 작업 데이터이고 씬 필드는 건드리지 않는다
 *  (컷 필드 반영은 scene_upsert 잡으로 따로 한다). 저장 API 는 payload 를 얕게 병합하므로 다른 키는 보존된다. */
export async function savePrevizDoc(projectId: string, previz: unknown): Promise<void> {
  const res = await fetch("/api/project/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projectId, payload: { previz } }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
}

/** 프리비즈 자동 연출 계획(서버가 사용자 Claude 자격증명으로 시나리오를 읽어 연출 의도를 JSON 으로). 풀이는 클라이언트 autoStage.ts. */
export async function requestPrevizPlan(body: { projectId: string; targetIds: string[]; contextIds: string[]; prior: unknown; setSize: [number, number] | null }): Promise<unknown> {
  const res = await fetch("/api/previz/plan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.ok) throw new Error(String(data?.error || `HTTP ${res.status}`));
  return data.plan;
}

/** 에이전트 도구 잡 생성(승인 게이트 도구는 승인 패널에서 승인해야 실행된다). */
export async function createAgentJob(type: string, input: Record<string, unknown>): Promise<{ jobId: string; status: string; agentId: string }> {
  const res = await fetch("/api/agent/job", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type, input }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "에이전트 작업을 만들지 못했어요.");
  return { jobId: String(data?.jobId || ""), status: String(data?.status || ""), agentId: String(data?.agentId || "") };
}

/** 배치형 SkillJob(영상 파이프라인)을 다음 배치로 이어간다. */
export async function continueCompanySkillJob(jobId: string): Promise<{ job: SkillJob; resumed: boolean; reason?: string }> {
  const res = await fetch(`/api/agent/skill-jobs/${encodeURIComponent(jobId)}/continue`, { method: "POST" });
  const data = await readSkillJobResponse(res, "회사 Skill 업무를 이어가지 못했어요.");
  return { job: data.job as SkillJob, resumed: data.resumed !== false, reason: data.reason };
}

/** <img>/<video> 는 Authorization 헤더를 못 붙이므로 프록시 URL 에 토큰을 쿼리로 싣는다. */
export function withMediaToken(url: string): string {
  // 미디어 프록시와 회사 파일 미리보기/다운로드(<img>/<video>/<iframe> src) 모두 헤더 대신 쿼리 토큰을 쓴다.
  if (!url || !(url.startsWith("/api/media/proxy") || url.startsWith("/api/agent/company-files"))) return url;
  let token = "";
  try { token = String(readStorage("nk_auth_token") || "").replace(/^"|"$/g, ""); } catch { token = ""; }
  if (!token) return url;
  return `${url}${url.includes("?") ? "&" : "?"}nk_token=${encodeURIComponent(token)}`;
}

/** 제작 캔버스 프로젝트 선택기용 요약(시리즈·에피소드 제목·규격·씬/스틸/영상 수·대표 스틸). */
export interface ProductionProjectSummary {
  id: string;
  title: string;
  seriesId: string;
  seriesTitle: string;
  episodeTitle: string;
  projectType: string;
  aspectRatio: string;
  durationSec: number;
  sceneCount: number;
  stills: number;
  clips: number;
  savedAt: string;
  shared: boolean;
  ownerId: string;
  thumbnail: string;
}

export async function listProductionProjects(opts: { fresh?: boolean } = {}): Promise<ProductionProjectSummary[]> {
  const res = await fetch(`/api/agent/production-projects${opts.fresh ? "?fresh=1" : ""}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "프로젝트 목록을 불러오지 못했어요.");
  return Array.isArray(data?.projects) ? data.projects as ProductionProjectSummary[] : [];
}

/** 선택기에서 바로 만들기: 기존 시리즈에 새 에피소드(episode) 또는 새 시리즈 + 첫 에피소드(series). */
export type CreateProductionProjectInput =
  | { mode: "episode"; parentProjectId: string; episodeTitle: string }
  | { mode: "series"; seriesTitle: string; episodeTitle?: string };

export async function createProductionProject(input: CreateProductionProjectInput): Promise<{ projectId: string; title: string }> {
  const res = await fetch("/api/agent/production-projects", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.projectId) throw new Error(data?.error || "프로젝트를 만들지 못했어요.");
  return { projectId: String(data.projectId), title: String(data.title || "") };
}

/** SkillJob 목록(스킬·프로젝트 필터). 캔버스 패널이 채팅으로 만든 파이프라인을 찾아 붙는다. */
export async function listCompanySkillJobs(filter: { skillId?: string; projectId?: string; limit?: number } = {}): Promise<SkillJob[]> {
  const params = new URLSearchParams();
  if (filter.skillId) params.set("skillId", filter.skillId);
  if (filter.projectId) params.set("projectId", filter.projectId);
  if (filter.limit) params.set("limit", String(filter.limit));
  const res = await fetch(`/api/agent/skill-jobs?${params.toString()}`);
  const data = await readSkillJobResponse(res, "회사 Skill 업무 목록을 불러오지 못했어요.");
  return Array.isArray(data.jobs) ? data.jobs as SkillJob[] : [];
}
