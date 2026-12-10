// prototype/functions/api/_shared/favorites-core.js
// 런처 즐겨찾기를 에이전트(싱크)가 다룰 때 쓰는 순수 규칙. 화면(script.js)과 같은 칸 구조를 따른다.
//  - 카테고리 9개 × 칸 12개 = 108칸. 항목의 카테고리는 slot 번호로 정해진다(slot / 12).
//  - 아이콘을 못 찾은 항목은 화면과 같은 기본 아이콘(지구본 SVG)을 저장한다. 서버 저장 검증이 data:image/ 만
//    받기 때문이다. 그래서 '아이콘 없음' = 기본 아이콘과 같은 값이다(나중에 다시 바꿀 수 있게 알아본다).

export const FAVORITE_CATEGORY_COUNT = 9;
export const FAVORITE_SLOTS_PER_CATEGORY = 12;
export const FAVORITE_SLOT_COUNT = FAVORITE_CATEGORY_COUNT * FAVORITE_SLOTS_PER_CATEGORY;
export const FAVORITE_DEFAULT_CATEGORY_NAMES = Array.from({ length: FAVORITE_CATEGORY_COUNT }, (_, i) => `카테고리 ${i + 1}`);

// script.js 의 DEFAULT_FAVORITE_ICON_DATA_URL 과 글자 하나까지 같아야 한다(테스트가 검사).
export const DEFAULT_FAVORITE_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">'
  + '<rect width="100" height="100" rx="22" fill="#1e293b"/>'
  + '<g transform="translate(26 26) scale(2)" fill="none" stroke="#cbd5e1" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
  + '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>'
  + '</g></svg>';
export const DEFAULT_FAVORITE_ICON_DATA_URL = 'data:image/svg+xml;base64,' + btoa(DEFAULT_FAVORITE_ICON_SVG);

// 사용자가 올린 그림을 그대로 저장하는 상한. 런처가 열릴 때 큰 아이콘은 100px 로 줄여 다시 저장한다.
export const FAVORITE_ICON_MAX_DATA_URL = 6 * 1024 * 1024;

export const isMissingFavoriteIcon = (iconDataUrl) => {
  const v = String(iconDataUrl || '').trim();
  return !v || v === DEFAULT_FAVORITE_ICON_DATA_URL;
};

/** "naver.com" 처럼 주소만 말해도 https:// 를 붙인다. http(s) 가 아니면 "". */
export function normalizeFavoriteUrl(raw) {
  let v = String(raw || '').trim();
  if (!v) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) v = `https://${v.replace(/^\/+/, '')}`;
  try {
    const u = new URL(v);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    if (!u.hostname || !u.hostname.includes('.') && u.hostname !== 'localhost') return '';
    return u.toString();
  } catch {
    return '';
  }
}

const squash = (v) => String(v || '').toLowerCase().replace(/\s+/g, '');
const urlKey = (v) => {
  const n = normalizeFavoriteUrl(v);
  if (!n) return '';
  const u = new URL(n);
  return `${u.hostname.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}${u.search}`.toLowerCase();
};
const hostOf = (v) => {
  const n = normalizeFavoriteUrl(v);
  return n ? new URL(n).hostname.replace(/^www\./, '').toLowerCase() : '';
};

export const sanitizeCategoryNames = (names) => {
  const src = Array.isArray(names) ? names : [];
  return FAVORITE_DEFAULT_CATEGORY_NAMES.map((fallback, i) => (String(src[i] || '').trim() || fallback).slice(0, 24));
};

/**
 * 카테고리 지목 → 0부터 시작하는 번호. 이름(띄어쓰기·대소문자 무시) → 이름 일부(하나만 맞을 때) → 번호(1~9) 순.
 * 못 찾으면 -1.
 */
export function resolveFavoriteCategory(categoryNames, raw) {
  const names = sanitizeCategoryNames(categoryNames);
  const want = squash(raw);
  if (!want) return -1;
  const exact = names.findIndex((n) => squash(n) === want);
  if (exact >= 0) return exact;
  const partial = names.map((n, i) => ({ n: squash(n), i })).filter(({ n }) => n.includes(want) || want.includes(n));
  if (partial.length === 1) return partial[0].i;
  const num = /^(?:카테고리)?(\d{1,2})(?:번|번째)?$/.exec(want);
  if (num) {
    const idx = Number(num[1]) - 1;
    if (idx >= 0 && idx < FAVORITE_CATEGORY_COUNT) return idx;
  }
  return -1;
}

export const categoryOfSlot = (slot) => Math.floor(Number(slot) / FAVORITE_SLOTS_PER_CATEGORY);

/** 그 카테고리의 첫 빈칸. 가득 찼으면 -1. */
export function firstFreeFavoriteSlot(items, categoryIndex, ignoreId = '') {
  const used = new Set((Array.isArray(items) ? items : [])
    .filter((it) => String(it?.id) !== String(ignoreId))
    .map((it) => Number(it?.slot)));
  const start = categoryIndex * FAVORITE_SLOTS_PER_CATEGORY;
  for (let s = start; s < start + FAVORITE_SLOTS_PER_CATEGORY; s += 1) if (!used.has(s)) return s;
  return -1;
}

/**
 * 사람이 부른 이름·주소로 즐겨찾기를 찾는다. id → 같은 주소 → 같은 이름 → 같은 사이트(도메인) → 이름 일부 순으로,
 * 앞 단계에서 하나라도 맞으면 거기서 멈춘다. 여러 개가 맞으면 모두 돌려준다(호출자가 되묻는다).
 */
export function findFavorites(items, query) {
  const list = Array.isArray(items) ? items : [];
  const q = String(query || '').trim();
  if (!q) return [];
  const byId = list.filter((it) => String(it?.id) === q);
  if (byId.length) return byId;
  const qUrl = urlKey(q);
  if (qUrl) {
    const sameUrl = list.filter((it) => urlKey(it?.url) === qUrl);
    if (sameUrl.length) return sameUrl;
  }
  const qName = squash(q);
  const sameName = list.filter((it) => squash(it?.title) === qName);
  if (sameName.length) return sameName;
  const qHost = /\.[a-z]{2,}/i.test(q) ? hostOf(q) : '';
  if (qHost) {
    const sameHost = list.filter((it) => {
      const h = hostOf(it?.url);
      return h && (h === qHost || h.endsWith(`.${qHost}`));
    });
    if (sameHost.length) return sameHost;
  }
  return list.filter((it) => {
    const t = squash(it?.title);
    return t && (t.includes(qName) || (qName.length >= 2 && qName.includes(t)));
  });
}

/** 에이전트에게 보여 줄 가벼운 목록(아이콘 그림 데이터는 빼고 '아이콘 없음' 여부만). */
export function compactFavorites(items, categoryNames) {
  const names = sanitizeCategoryNames(categoryNames);
  return (Array.isArray(items) ? items : []).map((it) => compactFavorite(it, names));
}

export function compactFavorite(it, categoryNames) {
  const names = sanitizeCategoryNames(categoryNames);
  const slot = Number(it?.slot);
  const ci = categoryOfSlot(slot);
  return {
    id: String(it?.id || ''),
    title: String(it?.title || ''),
    url: String(it?.url || ''),
    category: names[ci] || '',
    position: Number.isFinite(slot) ? (slot % FAVORITE_SLOTS_PER_CATEGORY) + 1 : 0,
    iconMissing: isMissingFavoriteIcon(it?.iconDataUrl),
  };
}

export const newFavoriteId = () => `fav_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
