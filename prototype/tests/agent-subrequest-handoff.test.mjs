// 레이더가 "🔎 web_fetch 조회 중이에요…" 에서 멈춘 원인(2026-10-13): CF 무료 플랜 요청당 서브요청 50번.
// 조회 → 결과 정리 → 후속 조회를 한 요청 안에서 연쇄로 돌리다 한도를 넘었고, 그 뒤로는 DB 저장도 막혀
// 결과도 실패 안내도 남지 못한 채 done 만 나갔다. 이제 여유를 세어 모자라면 새 요청으로 넘겨 이어서 한다.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "../..");
const esbuild = createRequire(import.meta.url)("../../ai-company-app/node_modules/esbuild");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

async function bundle(entry) {
  const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "nk-handoff-")), "out.mjs");
  await esbuild.build({ entryPoints: [path.join(root, entry)], bundle: true, platform: "node", format: "esm", outfile, logLevel: "silent" });
  return import(pathToFileURL(outfile).href);
}

// 레이더 1:1 대화: web_search → 정리하면서 web_fetch 를 또 부른다 → 정리. 서브요청은 fetch 1번 = 1번.
function installFakeNetwork(limit) {
  const state = { count: 0, claudeCalls: 0, limit };
  const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input.url;
    state.count += 1;
    if (state.count > state.limit) throw new Error("Too many subrequests by single Worker invocation.");
    let body = {};
    try { body = JSON.parse(init.body || "{}"); } catch {}
    if (url.endsWith("/sql")) {
      const q = String(body.query || "");
      if (/INSERT INTO agent_messages/.test(q) && /RETURNING/.test(q)) {
        const p = body.params || [];
        return json({ rows: [{ id: `m${state.count}`, role: p[2], agent_id: p[3], name: p[4], text: p[5], files: [], pending: p[7] }] });
      }
      return json({ rows: [] });
    }
    if (/anthropic\.com/.test(url)) {
      state.claudeCalls += 1;
      const text = state.claudeCalls === 1
        ? "찾아볼게요. [[RUN: web_search | {\"query\":\"한메일 IMAP\"}]]"
        : state.claudeCalls === 2
          ? "IMAP 이 열려 있어요. [[RUN: web_fetch | {\"url\":\"https://cs.daum.net/faq/266.html\"}]]"
          : "페이지를 열어 확인했어요.";
      return json({ content: [{ type: "text", text }] });
    }
    if (/tavily\.com\/search/.test(url)) return json({ answer: "IMAP 지원", results: [] });
    if (/tavily\.com\/extract/.test(url)) return json({ results: [{ raw_content: "가".repeat(500) }] });
    return json({});
  };
  return state;
}

function makeDeps(state, sent, preamble) {
  const env = { DATABASE_URL: "postgres://u:p@db.example.test/neondb", ANTHROPIC_API_KEY: "sk-test", TAVILY_API_KEY: "tv-test" };
  return {
    env,
    deps: {
      userId: "u1", conversationId: "main", focusAgent: "radar",
      firstMessage: "한메일도 IMAP 되는지 찾아봐줘",
      toolCtx: { request: new Request("https://nkstudio.org/api/agent/chat"), env, authHeader: "", userId: "u1", conversationId: "main" },
      sql: async (query, params = []) => {
        const res = await fetch("https://db.example.test/sql", { method: "POST", body: JSON.stringify({ query, params }) });
        return (await res.json()).rows || [];
      },
      onMessage: async (m) => { sent.push(m); },
      subrequestsLeft: () => state.limit - state.count - preamble,
    },
  };
}

test("서브요청 여유가 모자라면 후속 조회를 시작하지 않고 미뤘다가 새 요청에서 끝까지 답한다", async () => {
  const realFetch = globalThis.fetch;
  try {
    const { runGroupChat } = await bundle("prototype/functions/api/agent/_orchestrator.ts");
    // 앞 단계(인증·권한·사용자 메시지 저장)가 6번 쓴 셈 — 첫 조회는 여유가 있고 후속 조회에서 바닥난다.
    const state = installFakeNetwork(50 - 6);
    const sent = [];
    const { env, deps } = makeDeps(state, sent, 0);
    deps.subrequestsLeft = () => state.limit - state.count;
    const first = await runGroupChat(env, deps);
    assert.ok(state.count <= state.limit, `첫 요청이 한도를 넘었습니다: ${state.count}`);
    assert.deepEqual(first.deferred.map((r) => r.tool), ["web_fetch"]);
    assert.ok(!sent.some((m) => /web_fetch 조회 중이에요/.test(m.text)), "미룬 조회는 '조회 중' 안내를 내지 않는다");

    // 새 요청 = 새 50번.
    state.count = 0;
    state.limit = 50;
    const second = await runGroupChat(env, deps, { resumeRuns: first.deferred });
    assert.equal(second.deferred.length, 0);
    const texts = sent.map((m) => m.text);
    const noticeAt = texts.findIndex((t) => /web_fetch 조회 중이에요/.test(t));
    assert.ok(noticeAt >= 0);
    assert.equal(texts.at(-1), "페이지를 열어 확인했어요.", "마지막 말이 진행 안내로 끝나면 안 된다");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("저장이 막혀도 결과·실패 안내는 화면으로 보낸다 — 진행 안내로 끝난 채 조용히 끝나지 않는다", async () => {
  const realFetch = globalThis.fetch;
  try {
    const { runGroupChat } = await bundle("prototype/functions/api/agent/_orchestrator.ts");
    // 여유 계산을 끈 상태(예상 밖 지출)에서 후속 조회의 '조회 중' 안내 직후 한도를 넘긴다.
    const state = installFakeNetwork(36);
    const sent = [];
    const { env, deps } = makeDeps(state, sent, 0);
    delete deps.subrequestsLeft;
    await runGroupChat(env, deps).catch(() => null);
    const last = sent.at(-1)?.text || "";
    assert.ok(!/조회 중이에요…$/.test(last), `마지막 말이 진행 안내입니다: ${last}`);
    assert.ok(sent.some((m) => String(m.id).startsWith("local-")), "저장 못 한 발언도 화면에는 간다");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("이어하기 토큰은 서버 서명이라 다른 사용자·대화·변조를 받아들이지 않는다", async () => {
  const { signResume, verifyResume, startSubrequestBudget } = await bundle("prototype/functions/api/agent/_turn-handoff.ts");
  const env = { AUTH_SESSION_SECRET: "test-secret" };
  const runs = [{ tool: "web_fetch", reason: "{\"url\":\"https://a.test\"}", agentId: "radar" }];
  const token = await signResume(env, { userId: "u1", conversationId: "main", runs, hop: 1 });
  assert.deepEqual((await verifyResume(env, token, "u1", "main"))?.runs, runs);
  assert.equal(await verifyResume(env, token, "u2", "main"), null);
  assert.equal(await verifyResume(env, token, "u1", "other"), null);
  const [body, sig] = token.split(".");
  assert.equal(await verifyResume(env, `${body}x.${sig}`, "u1", "main"), null);

  const realFetch = globalThis.fetch;
  try {
    const budget = startSubrequestBudget(50);
    await fetch("data:text/plain,hi").catch(() => null);
    assert.equal(budget.used(), 1);
    assert.equal(budget.left(), 49);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("chat.ts 는 미룬 단계를 같은 요청에서 다시 돌리지 않고 새 요청으로 넘긴다", () => {
  const chat = read("prototype/functions/api/agent/chat.ts");
  assert.match(chat, /const budget = startSubrequestBudget\(\);\s*\n\s*try \{/, "인증 전부터 센다");
  assert.match(chat, /subrequestsLeft: budget\.left/);
  assert.match(chat, /continueInFreshRequest\(request, \{ conversationId, focusAgent, clientNow, resume: token \}, sse\)/);
  assert.doesNotMatch(chat, /round < 2 && Array\.isArray\(produced\?\.deferred\)/, "같은 요청 안 재실행은 바닥난 한도를 그대로 쓴다");
  // 저장 실패여도 안내는 화면에 간다
  assert.match(chat, /msg: saved \|\| \{ id: `local-\$\{crypto\.randomUUID\(\)\}`/);
  const orch = read("prototype/functions/api/agent/_orchestrator.ts");
  const budgetAt = orch.indexOf("if (!forced && subrequestsLeft() < TOOL_STEP_SUBREQUESTS)");
  const noticeAt = orch.indexOf("${r.tool} 조회 중이에요…");
  assert.ok(budgetAt > 0 && noticeAt > budgetAt, "서브요청 확인이 '조회 중' 안내보다 앞에 있어야 합니다");
});

// 즐겨찾기 여러 개 추가처럼 단계가 많으면 서버 안 연쇄(4번)가 모자라 "같은 내용으로 다시 요청해 주세요" 로 멈췄다(2026-12-11).
// 이제 상한에 닿으면 브라우저가 이어하기 토큰으로 새 최상위 요청을 열어 끝까지 간다.
test("서버 연쇄 상한에 닿으면 사용자에게 떠넘기지 않고 브라우저가 이어받는다", async () => {
  const chat = read("prototype/functions/api/agent/chat.ts");
  assert.doesNotMatch(chat, /이어서 처리할 단계가 많아 여기서 멈췄어요\. 이어서 하려면 같은 내용으로 다시 요청해 주세요/);
  assert.match(chat, /await sse\(\{ type: "resume", resume: token \}\)/);
  assert.match(chat, /relay >= MAX_CLIENT_RELAYS/);
  assert.match(chat, /madeNoProgress\(resume\?\.runs, deferred\)/);
  const api = read("ai-company-app/src/lib/api.ts");
  assert.match(api, /event\.type === "resume" && typeof event\.resume === "string"/);
  assert.match(api, /resume: resumeToken/);

  const { signResume, verifyResume, madeNoProgress } = await bundle("prototype/functions/api/agent/_turn-handoff.ts");
  const env = { AUTH_SESSION_SECRET: "test-secret" };
  const runs = [{ tool: "favorites_add", reason: "{\"name\":\"a\"}", agentId: "sync" }];
  const token = await signResume(env, { userId: "u1", conversationId: "main", runs, hop: 0, relay: 3 });
  assert.equal((await verifyResume(env, token, "u1", "main"))?.relay, 3);
  assert.equal(madeNoProgress(runs, runs.map((r) => ({ ...r }))), true);
  assert.equal(madeNoProgress(runs, []), false);
  assert.equal(madeNoProgress(undefined, runs), false);
});

test("이어받은 단계가 10개를 넘어도 뒤의 일을 버리지 않고 다음 요청으로 넘긴다", () => {
  const orch = read("prototype/functions/api/agent/_orchestrator.ts");
  assert.doesNotMatch(orch, /opts\.resumeRuns\.slice\(0, 10\)/);
  assert.match(orch, /if \(deferredRuns\.length\) \{ deferredRuns\.push\(r\); continue; \}/);
});

// 코어가 픽셀에게 즐겨찾기 아이콘 갱신을 넘긴 뒤 "남은 단계를 진행하지 못하고 있어요" 로 멈췄다(2026-12-12).
// 이어하기 요청의 브랜드 요약 호출(/api/agent/production-projects)이 같은 격리 공간에서 프로젝트마다 저장소를 읽어,
// 그 호출 수가 이 요청 몫으로 세어져 새 요청이 시작하자마자 '여유 없음'으로 같은 단계를 다시 미뤘다.
test("자기 사이트 API 가 안에서 쓴 호출은 이 요청 몫에서 뺀다", async () => {
  const { startSubrequestBudget, withSelfCalls } = await bundle("prototype/functions/api/agent/_turn-handoff.ts");
  const realFetch = globalThis.fetch;
  try {
    const budget = startSubrequestBudget(50);
    // 이 요청이 직접 한 2번 + 같은 격리 공간에서 그쪽이 한 40번이 함께 세어지는 상황.
    await withSelfCalls(budget, 2, async () => {
      for (let i = 0; i < 42; i += 1) await fetch("data:text/plain,x").catch(() => null);
    });
    assert.equal(budget.used(), 2);
    assert.equal(budget.left(), 48);
    // 보정이 없는 예산(로컬 실행 등)이면 그대로 돌린다.
    assert.equal(await withSelfCalls(undefined, 2, async () => 7), 7);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("이어받은 요청은 여유를 잘못 세어도 첫 단계(직원 위임)를 반드시 실행한다", async () => {
  const realFetch = globalThis.fetch;
  try {
    const { runGroupChat } = await bundle("prototype/functions/api/agent/_orchestrator.ts");
    const state = installFakeNetwork(1000);
    const sent = [];
    const { env, deps } = makeDeps(state, sent, 0);
    deps.focusAgent = undefined;
    deps.subrequestsLeft = () => 2; // 늘 바닥난 것처럼 보이는 상황
    const runs = [
      { agentId: "pixel", instruction: "즐겨찾기 alleycats 아이콘 갱신" },
      { agentId: "sync", instruction: "갱신 결과 재조회" },
    ];
    const out = await runGroupChat(env, deps, { resumeRuns: runs });
    assert.ok(sent.some((m) => m.agent_id === "pixel" || m.agentId === "pixel"), "픽셀이 실제로 일을 해야 합니다");
    // 첫 단계는 끝냈으니 남은 것만 넘긴다 — 받은 것과 같지 않으므로 '진행 못 함'으로 멈추지 않는다.
    assert.deepEqual(out.deferred, [runs[1]]);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("이어받은 요청은 첫 조회도 여유 계산과 상관없이 시작한다", () => {
  const orch = read("prototype/functions/api/agent/_orchestrator.ts");
  assert.match(orch, /forceNextToolStep = mustRun;/);
  assert.match(orch, /withSelfCalls\(\{ left: subrequestsLeft, forgive: deps\.subrequestsForgive \}, 2,/);
  const chat = read("prototype/functions/api/agent/chat.ts");
  assert.match(chat, /subrequestsForgive: budget\.forgive/);
});
