import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_FAVORITE_ICON_DATA_URL, isMissingFavoriteIcon, normalizeFavoriteUrl, resolveFavoriteCategory,
  firstFreeFavoriteSlot, findFavorites, compactFavorites,
} from "../functions/api/_shared/favorites-core.js";

/**
 * 싱크(비서)가 채팅으로 런처 즐겨찾기를 추가·수정(아이콘 갱신·올린 그림으로 교체)·삭제한다(2026-12-11 엔케 요청).
 * 전엔 조회가 아이콘 그림 데이터까지 통째로 돌려주고 저장은 전체 덮어쓰기뿐이라, 모델이 목록을 다시 써 보내다
 * 아이콘이 날아갈 수 있었다.
 */

const root = process.cwd();
const read = (p) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");

const names = ["AI 도구", "업무", "카테고리 3", "카테고리 4", "카테고리 5", "카테고리 6", "카테고리 7", "카테고리 8", "카테고리 9"];
const items = [
  { id: "a", title: "네이버", url: "https://www.naver.com/", iconDataUrl: "data:image/png;base64,AAA", slot: 0 },
  { id: "b", title: "ChatGPT", url: "https://chatgpt.com/", iconDataUrl: DEFAULT_FAVORITE_ICON_DATA_URL, slot: 1 },
  { id: "c", title: "노션", url: "https://www.notion.so/", iconDataUrl: "data:image/png;base64,BBB", slot: 12 },
];

test("기본 아이콘은 런처(script.js)와 같은 값이라 '아이콘 없음'으로 알아본다", () => {
  const src = read("prototype/script.js");
  const m = /const DEFAULT_FAVORITE_ICON_DATA_URL = 'data:image\/svg\+xml;base64,' \+ btoa\(([\s\S]*?)\);/.exec(src);
  assert.ok(m, "script.js 의 기본 아이콘 정의를 찾지 못함");
  const svg = Function(`return (${m[1]});`)();
  assert.equal(DEFAULT_FAVORITE_ICON_DATA_URL, "data:image/svg+xml;base64," + btoa(svg));
  assert.equal(isMissingFavoriteIcon(DEFAULT_FAVORITE_ICON_DATA_URL), true);
  assert.equal(isMissingFavoriteIcon(""), true);
  assert.equal(isMissingFavoriteIcon("data:image/png;base64,AAA"), false);
});

test("주소만 말해도 https 를 붙이고, http(s) 가 아니면 거절한다", () => {
  assert.equal(normalizeFavoriteUrl("naver.com"), "https://naver.com/");
  assert.equal(normalizeFavoriteUrl("http://a.kr/x"), "http://a.kr/x");
  assert.equal(normalizeFavoriteUrl("javascript:alert(1)"), "");
  assert.equal(normalizeFavoriteUrl("그냥글자"), "");
});

test("카테고리는 이름(띄어쓰기 무시)·이름 일부·번호로 찾는다", () => {
  assert.equal(resolveFavoriteCategory(names, "ai도구"), 0);
  assert.equal(resolveFavoriteCategory(names, "업무"), 1);
  assert.equal(resolveFavoriteCategory(names, "3"), 2);
  assert.equal(resolveFavoriteCategory(names, "카테고리 3"), 2);
  assert.equal(resolveFavoriteCategory(names, "쇼핑"), -1);
});

test("빈칸은 그 카테고리 안에서만 고른다", () => {
  assert.equal(firstFreeFavoriteSlot(items, 0), 2);
  assert.equal(firstFreeFavoriteSlot(items, 1), 13);
  const full = Array.from({ length: 12 }, (_, i) => ({ id: `f${i}`, slot: 24 + i }));
  assert.equal(firstFreeFavoriteSlot(full, 2), -1);
  // 옮기는 항목 자신이 차지한 칸은 비어 있는 것으로 본다.
  assert.equal(firstFreeFavoriteSlot(items, 0, "a"), 0);
});

test("즐겨찾기는 이름·주소·도메인으로 찾고, 여럿이면 모두 돌려준다", () => {
  assert.deepEqual(findFavorites(items, "네이버").map((x) => x.id), ["a"]);
  assert.deepEqual(findFavorites(items, "naver.com").map((x) => x.id), ["a"]);
  assert.deepEqual(findFavorites(items, "https://chatgpt.com").map((x) => x.id), ["b"]);
  assert.deepEqual(findFavorites(items, "chatgpt").map((x) => x.id), ["b"]);
  assert.deepEqual(findFavorites(items, "없는사이트"), []);
  const twins = [...items, { id: "d", title: "네이버 지도", url: "https://map.naver.com/", slot: 3 }];
  assert.deepEqual(findFavorites(twins, "네이버").map((x) => x.id), ["a"]); // 이름이 딱 맞으면 그것만
  assert.deepEqual(findFavorites(twins, "naver.com").map((x) => x.id), ["a"]); // 주소가 딱 맞으면 그것만
  const pages = [{ id: "p1", title: "블로그 A", url: "https://blog.kr/a", slot: 0 }, { id: "p2", title: "블로그 B", url: "https://blog.kr/b", slot: 1 }];
  assert.equal(findFavorites(pages, "blog.kr").length, 2); // 같은 사이트가 둘이면 되묻게
});

test("에이전트에게는 아이콘 그림 없이 카테고리·아이콘 없음 여부만 보여 준다", () => {
  const out = compactFavorites(items, names);
  assert.deepEqual(out[1], { id: "b", title: "ChatGPT", url: "https://chatgpt.com/", category: "AI 도구", position: 2, iconMissing: true });
  assert.equal(out[2].category, "업무");
  assert.ok(out.every((x) => !("iconDataUrl" in x)));
});

test("싱크가 추가·수정은 바로, 삭제는 승인 후에 한다", () => {
  const src = read("prototype/functions/api/agent/_shared.ts");
  assert.match(src, /favorites_add: \{ agentId: "sync", agentIds: \["pixel"\], kind: "local", run: runFavoritesAddTool \}/);
  assert.match(src, /favorites_update: \{ agentId: "sync", agentIds: \["pixel"\], kind: "local", run: runFavoritesUpdateTool \}/);
  assert.match(src, /agentId: "sync", kind: "external", gate: true, run: runFavoritesDeleteTool, prepare: prepareFavoritesDelete,/);
  // 조회는 결과를 보고 답한다(목록·아이콘 없는 항목 질문).
  assert.match(src, /favorites_get: \{ agentId: "sync", agentIds: \["pixel", "plot"\], kind: "read", synthesize: true, run: runFavoritesGetTool \}/);
  // 아이콘: auto=사이트에서 다시 찾기, 첨부·그림=그 그림, 저장소 그림은 본인 것만.
  assert.match(src, /iconRef === "auto" \|\| iconRef === "refresh"/);
  assert.match(src, /const access = await authorizeGcsRead\(ctx\.env, ctx\.userId, ref\);/);
  // 전체 덮어쓰기 저장은 더는 항목을 받지 않는다(카테고리 이름만).
  assert.doesNotMatch(src, /저장할 favorites items 배열이 필요해요/);
});

test("코어가 도구 쓰는 법과 이름을 안다", () => {
  const src = read("prototype/functions/api/agent/_orchestrator.ts");
  for (const t of ["favorites_add", "favorites_update", "favorites_delete"]) {
    assert.match(src, new RegExp(`    ${t}: \`\\[\\[RUN: ${t} \\|`));
    assert.match(src, new RegExp(`${t}: "즐겨찾기`));
  }
});

test("런처는 다른 탭에서 바뀐 즐겨찾기를 돌아오면 다시 받고, 큰 아이콘은 줄여 저장한다", () => {
  const src = read("prototype/script.js");
  assert.match(src, /document\.addEventListener\('visibilitychange', \(\) => \{\n\s+if \(document\.visibilityState !== 'visible' \|\| favoriteDragId\) return;/);
  assert.match(src, /if \(loggedIn && user\) syncFavoritesFromServer\(user\);/);
  assert.match(src, /if \(shrunk\.changed\) saveFavoritesServer\(user, favoriteItems, favoriteCategoryNames\)/);
});
