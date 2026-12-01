// 작곡 화면(ai-music.html): 곡 자료 규칙, 미디 파일, 저장 권한, 화면이 부르는 파일들.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('../../ai-company-app/node_modules/esbuild');
const root = path.resolve(import.meta.dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

const box = { TextEncoder, NK: { music: {} } };
box.globalThis = box;
vm.createContext(box);
['js/music/core.js', 'js/music/demo.js'].forEach((f) => vm.runInContext(read(f), box));
const C = box.NK.music.core;
const plain = (x) => JSON.parse(JSON.stringify(x));
const names = { sects: ['전주', '1절', '후렴', '끝', '2절'], tracks: { vocal: '보컬', guitar: '기타', keys: '건반', bass: '베이스', drums: '드럼' } };
const make = (o) => C.newSong({ title: '시험', bpm: 120, key: { pc: 7, m: false }, meter: '4/4', names, ...o });
// 조각은 겹치지 않고 곡 안에 있으며 코드 줄은 마디 수와 같다
function sound(song) {
  const T = C.total(song);
  assert.equal(song.chords.length, T);
  song.regs.forEach((r) => {
    assert.ok(r.b >= 0 && r.n > 0 && r.b + r.n <= T, `조각 ${r.b}+${r.n} / ${T}`);
    song.regs.forEach((o) => assert.ok(o === r || o.t !== r.t || o.b >= r.b + r.n || o.b + o.n <= r.b, '겹침'));
    r.notes.forEach((n) => assert.ok(n.s >= 0 && n.s < r.n * C.meterOf(song).bar && n.d >= 1));
  });
}

test('코드를 읽고 옮긴다', () => {
  assert.deepEqual(plain(C.parseChord('Am7').pcs), [9, 0, 4, 7]);
  assert.equal(C.parseChord('G/B').bass, 11);
  assert.equal(C.parseChord('H7'), null);
  assert.equal(C.barText(C.parseBar('c  g/b')), 'C G/B');
  assert.deepEqual(plain(C.parseBar('')), []);
  assert.equal(C.parseBar('C D E'), null);
  assert.equal(C.moveChord('C G/B', 2, { pc: 2, m: false }), 'D A/C#');
});

test('반주는 세 박자 모두에서 조각 안에 맞게 만들어진다', () => {
  ['4/4', '3/4', '6/8'].forEach((meter) => {
    const song = make({ meter, fill: true });
    sound(song);
    assert.ok(song.regs.length > 20);
    ['vocal', 'guitar', 'keys', 'bass', 'drums', 'synth'].forEach((type) => [0, 1, 2].forEach((lv) => {
      const ns = C.generate(song, type, 4, 8, lv, 9);
      assert.ok(ns.length > 4, `${meter} ${type} ${lv}`);
      const N = C.meterOf(song).bar;
      ns.forEach((n) => assert.ok(n.s >= 0 && n.s < 8 * N && n.d >= 1 && n.v > 0 && n.v <= 1 && (type === 'drums' ? C.DRUMS.includes(n.p) : n.p > 20 && n.p < 108)));
    }));
  });
});

test('구간을 늘리고 줄이고 옮기고 복제하고 지워도 자료가 맞는다', () => {
  const song = make({ fill: true });
  C.sectResize(song, 1, 11); sound(song);
  C.sectResize(song, 2, 3); sound(song);
  C.sectMove(song, 0, 1); sound(song);
  C.sectMove(song, 4, -1); sound(song);
  C.sectCopy(song, 2); sound(song);
  C.sectAdd(song, '새', 8); sound(song);
  C.sectRemove(song, 1); sound(song);
  const r = song.regs.find((x) => x.n > 2);
  const r2 = C.newReg(r.t, r.b + 1, 1, []);
  song.regs.push(r2);
  C.clearOver(song, r2);
  sound(song);
});

test('곡 전체를 옮기면 드럼만 그대로다', () => {
  const song = make({ fill: true });
  const of = (type) => C.flatten(song, song.tracks.find((t) => t.type === type).id).map((n) => n.p);
  const [bass, drums] = [of('bass'), of('drums')];
  C.transpose(song, 3);
  assert.deepEqual(plain(of('bass')), plain(bass.map((p) => p + 3)));
  assert.deepEqual(plain(of('drums')), plain(drums));
  assert.equal(C.keyName(song.key), 'Bb');
});

test('가사를 음표에 나눠 붙이고 다시 읽는다', () => {
  const ns = [0, 2, 4, 6].map((s) => ({ p: 60, s, d: 2, v: 0.8, l: '' }));
  assert.equal(C.putLyric(ns, '여섯 시'), -1);
  assert.equal(C.lyricText(ns), '여섯 시');
  assert.equal(C.putLyric(ns, '여섯 시 반에'), 1);
});

test('불러온 곡은 안전한 모양으로 맞춘다', () => {
  const bad = C.normalize({ bpm: 9999, meter: '7/8', sects: [{ n: 'x'.repeat(99), b: 500 }], chords: ['<b>', 'Am'], tracks: [{ id: 'a"><img', type: 'guitar', name: '<i>' }, { type: 'kazoo' }], regs: [{ t: 'a"><img', b: 900, n: 9, notes: [{ p: 999, s: 0, d: -4 }] }, { t: 'nope' }] });
  sound(bad);
  assert.equal(bad.bpm, 240);
  assert.equal(bad.meter, '4/4');
  assert.equal(bad.tracks.length, 1);
  assert.match(bad.tracks[0].id, /^t[a-z0-9]+$/);
  assert.equal(bad.chords[0], '');
  assert.equal(bad.chords[1], 'Am');
  const song = box.NK.music.demo(names);
  sound(song);
  const again = C.normalize(plain(song));
  assert.equal(again.regs.length, song.regs.length);
  assert.deepEqual(plain(again.regs.map((r) => r.notes)), plain(song.regs.map((r) => r.notes)));
});

test('예시 곡의 보컬은 모든 음표에 글자가 있고 마디를 넘지 않는다', () => {
  const song = box.NK.music.demo(names);
  const v = C.flatten(song, song.tracks.find((t) => t.type === 'vocal').id);
  assert.ok(v.length > 100);
  v.forEach((n, i) => {
    assert.ok(n.l, `글자 없는 음표 ${n.s}`);
    assert.ok(Math.floor(n.s / 16) === Math.floor((n.s + n.d - 1) / 16));
    if (v[i + 1]) assert.ok(n.s + n.d <= v[i + 1].s);
  });
});

test('미디 파일은 트랙 수와 길이가 맞고 켠 음은 모두 꺼진다', () => {
  const song = make({ fill: true, meter: '6/8' });
  const b = C.toMidi(song);
  const u32 = (i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  assert.equal(String.fromCharCode(...b.slice(0, 4)), 'MThd');
  assert.equal((b[10] << 8) | b[11], song.tracks.length + 1);
  let i = 14, count = 0;
  while (i < b.length) {
    assert.equal(String.fromCharCode(...b.slice(i, i + 4)), 'MTrk');
    const end = i + 8 + u32(i + 4);
    let p = i + 8, on = 0, off = 0;
    const vlq = () => { let v = 0, x; do { x = b[p++]; v = (v << 7) | (x & 127); } while (x & 128); return v; };
    while (p < end) {
      vlq();
      const s = b[p++];
      if (s === 0xFF) { p++; const n = vlq(); p += n; } else if ((s & 0xF0) === 0xC0) p++;
      else { if ((s & 0xF0) === 0x90) on++; if ((s & 0xF0) === 0x80) off++; p += 2; }
    }
    assert.equal(p, end);
    assert.equal(on, off);
    count++;
    i = end;
  }
  assert.equal(i, b.length);
  assert.equal(count, song.tracks.length + 1);
});

function songsApi({ master = true, sql } = {}) {
  const src = read('functions/api/music-studio/songs.ts').replace(/^import[\s\S]*?from\s+['"][^'"]+['"];[ \t]*$/gm, '');
  const module = { exports: {} };
  vm.runInNewContext(esbuild.transformSync(src, { loader: 'ts', format: 'cjs' }).code, {
    module, exports: module.exports, Request, Response, URL,
    authorizeRequest: async () => ({ ok: true, userId: 'boss' }),
    requireMaster: () => master,
    ensureSchemaOnce: async () => {},
    sanitizeUserId: (x) => x,
    corsHeaders: () => ({}),
    getSql: () => sql,
    send: (body, status) => new Response(JSON.stringify(body), { status }),
  });
  return module.exports;
}
const post = (body) => ({ request: new Request('https://x.test/api/music-studio/songs', { method: 'POST', body: JSON.stringify(body) }), env: {} });
const id = '11111111-1111-4111-8111-111111111111';

test('곡 저장은 마스터만 쓸 수 있다', async () => {
  const api = songsApi({ master: false, sql: async () => { throw new Error('DB에 닿으면 안 됨'); } });
  assert.equal((await api.onRequestPost(post({ title: 'a', data: { v: 1 } }))).status, 403);
  assert.equal((await api.onRequestGet({ request: new Request('https://x.test/api/music-studio/songs'), env: {} })).status, 403);
});

test('다른 곳에서 먼저 저장했으면 409와 그 버전을 돌려준다', async () => {
  const calls = [];
  const sql = async (q, p) => { calls.push([q, p]); return /^SELECT version/.test(q) ? [{ version: 5 }] : []; };
  const res = await songsApi({ sql }).onRequestPost(post({ id, version: 3, title: 'a', data: { v: 1 } }));
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { error: 'music_song_conflict', version: 5 });
  assert.match(calls[0][0], /user_id = \$2 AND version = \$5/);
});

test('저장할 곡을 확인한다', () => {
  const { normalizeSong } = songsApi();
  assert.equal(normalizeSong({ data: [] }).ok, false);
  assert.equal(normalizeSong({ data: { v: 2 } }).ok, false);
  assert.equal(normalizeSong({ id: 'x; drop', version: 1, data: { v: 1 } }).ok, false);
  assert.equal(normalizeSong({ id, data: { v: 1 } }).ok, false);
  assert.equal(normalizeSong({ data: { v: 1, x: 'a'.repeat(4_000_001) } }).error, 'music_song_too_big');
  assert.equal(normalizeSong({ title: ' 곡 ', data: { v: 1 } }).title, '곡');
});

test('화면이 부르는 파일과 아이콘이 모두 있다', () => {
  const page = read('ai-music.html');
  [...page.matchAll(/(?:src|href)="\/?([^":?]+)(?:\?[^"]*)?"/g)].map((m) => m[1]).filter((f) => !f.startsWith('http')).forEach((f) => assert.ok(fs.existsSync(path.join(root, f)), f));
  [...read('styles.music.css').matchAll(/url\(([^)]+)\)/g)].forEach((m) => assert.ok(fs.existsSync(path.join(root, m[1].replace(/["']/g, ''))), m[1]));
  ['guitar', 'piano', 'bass', 'drums'].forEach((n) => assert.ok(fs.existsSync(path.join(root, `sounds/music/${n}.pack`)), n));
  const icons = read('js/music/icons.js'), app = read('js/music/app.js');
  const used = new Set([...app.matchAll(/ic\('([a-z0-9-]+)'\)/g), ...app.matchAll(/btn\('\w+', '([a-z0-9-]+)'/g), ...app.matchAll(/(?:ib|op)\('\w+', '([a-z0-9-]+)'/g)].map((m) => m[1]));
  assert.ok(used.size > 20);
  used.forEach((n) => assert.ok(new RegExp(`(?:"${n}"|\\b${n}): '<`).test(icons), n));
  assert.doesNotMatch(app, /\b(?:alert|confirm|prompt)\(/);
});

test('AI 뮤직 입구는 마스터에게만 보인다', () => {
  assert.match(read('app.html'), /class="login-icon-link hidden" id="ai-music-icon"/);
  assert.match(read('script.js'), /aiMusicIcon\.classList\.toggle\('hidden', !\(loggedIn && NK\.auth && NK\.auth\.isMaster && NK\.auth\.isMaster\(\)\)\)/);
  assert.match(read('js/music/app.js'), /if \(!NK\.auth\.isMaster\(\)\)/);
});
