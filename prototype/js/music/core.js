// 뮤직 작곡 화면의 자료와 규칙(화면 없음): 조·코드, 곡 자료, 자동 연주, 구간 편집, 미디 파일.
// 시간 단위는 16분음표 하나(step). 음표의 시작은 조각 첫머리부터 센다.
;(function (root) {
  const NK = root.NK || (root.NK = {});
  const music = NK.music || (NK.music = {});

  /* ── 조와 코드 ── */
  const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const MAJOR = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const MINOR = ['Cm', 'C#m', 'Dm', 'D#m', 'Em', 'Fm', 'F#m', 'Gm', 'G#m', 'Am', 'Bbm', 'Bm'];
  const mod = (x) => ((x % 12) + 12) % 12;
  const up = (pc, base) => base + mod(pc - base);
  const keyName = (key) => (key.m ? MINOR : MAJOR)[key.pc];
  const keyFlat = (key) => (key.m ? [0, 2, 5, 7, 10] : [1, 3, 5, 8, 10]).includes(key.pc);
  const noteName = (pc, key) => (key && keyFlat(key) ? FLAT : SHARP)[mod(pc)];
  const scale = (key) => (key.m ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11]).map((x) => mod(x + key.pc));

  const QUAL = {
    '': [0, 4, 7], m: [0, 3, 7], 5: [0, 7], 6: [0, 4, 7, 9], m6: [0, 3, 7, 9], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11],
    m7: [0, 3, 7, 10], mmaj7: [0, 3, 7, 11], sus2: [0, 2, 7], sus4: [0, 5, 7], '7sus4': [0, 5, 7, 10], dim: [0, 3, 6],
    dim7: [0, 3, 6, 9], m7b5: [0, 3, 6, 10], aug: [0, 4, 8], add9: [0, 4, 7, 2], madd9: [0, 3, 7, 2],
    9: [0, 4, 7, 10, 2], maj9: [0, 4, 7, 11, 2], m9: [0, 3, 7, 10, 2], '7b9': [0, 4, 7, 10, 1], '7#9': [0, 4, 7, 10, 3],
  };
  const ALIAS = { M: '', maj: '', major: '', min: 'm', minor: 'm', '-': 'm', M7: 'maj7', 'Δ': 'maj7', min7: 'm7', '-7': 'm7', mM7: 'mmaj7', mmaj7: 'mmaj7', '+': 'aug', o: 'dim', '°': 'dim', 'ø': 'm7b5', sus: 'sus4', add2: 'add9', M9: 'maj9' };
  const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const pcOf = (name) => mod(PC[name[0]] + (name[1] === '#' ? 1 : name[1] === 'b' ? -1 : 0));

  function parseChord(text) {
    const t = String(text || '').trim().replace(/♯/g, '#').replace(/♭/g, 'b').replace(/[()]/g, '');
    const m = /^([A-Ga-g])([#b]?)([^/]*)(?:\/([A-Ga-g])([#b]?))?$/.exec(t);
    if (!m) return null;
    const rootName = m[1].toUpperCase() + m[2];
    const raw = m[3].trim();
    const q = raw in QUAL ? raw : raw in ALIAS ? ALIAS[raw] : null;
    if (q === null) return null;
    const bassName = m[4] ? m[4].toUpperCase() + m[5] : '';
    const rootPc = pcOf(rootName);
    return { root: rootPc, q, pcs: QUAL[q].map((x) => mod(x + rootPc)), bass: bassName ? pcOf(bassName) : rootPc, slash: !!bassName, text: rootName + q + (bassName ? '/' + bassName : '') };
  }

  // 한 마디 코드: 빈칸(코드 없음) / 하나 / 둘(반 마디씩)
  function parseBar(text) {
    const parts = String(text || '').trim().split(/[\s,|]+/).filter(Boolean);
    if (parts.length > 2) return null;
    const out = parts.map(parseChord);
    return out.some((x) => !x) ? null : out;
  }
  const barText = (chords) => chords.map((c) => c.text).join(' ');
  function moveChord(text, semis, key) {
    const bar = parseBar(text);
    if (!bar) return '';
    return bar.map((c) => noteName(c.root + semis, key) + c.q + (c.slash ? '/' + noteName(c.bass + semis, key) : '')).join(' ');
  }
  function diatonic(key) {
    const d = key.m ? [[0, 'm'], [3, ''], [5, 'm'], [7, 'm'], [8, ''], [10, ''], [7, ''], [7, '7']] : [[0, ''], [2, 'm'], [4, 'm'], [5, ''], [7, ''], [9, 'm'], [10, ''], [7, '7']];
    return d.map(([s, q]) => noteName(key.pc + s, key) + q);
  }
  const basicLoop = (key) => (key.m ? [0, 4, 1, 5] : [0, 4, 5, 3]).map((i) => diatonic(key)[i]);

  /* ── 박자 ── */
  const METERS = {
    '4/4': { num: 4, den: 4, bar: 16, beat: 4, half: 8 },
    '3/4': { num: 3, den: 4, bar: 12, beat: 4, half: 8 },
    '6/8': { num: 6, den: 8, bar: 12, beat: 6, half: 6 },
  };
  const meterOf = (song) => METERS[song.meter] || METERS['4/4'];
  function chordAt(song, bar, step) {
    const cs = parseBar(song.chords[bar]) || [];
    return cs.length ? cs[cs.length > 1 && step >= meterOf(song).half ? 1 : 0] : null;
  }

  /* ── 악기 ── */
  const TYPES = {
    vocal: { i: 0, lo: 52, hi: 84, gm: 53 },
    guitar: { i: 1, lo: 40, hi: 84, gm: 27 },
    keys: { i: 2, lo: 36, hi: 96, gm: 0 },
    bass: { i: 3, lo: 28, hi: 60, gm: 33 },
    drums: { i: 4, gm: 0 },
    synth: { i: 5, lo: 36, hi: 96, gm: 89 },
  };
  const DRUMS = [49, 51, 46, 42, 48, 45, 41, 38, 36];

  /* ── 곡 자료 ── */
  let seq = 0;
  const uid = (p) => p + Date.now().toString(36) + (seq++).toString(36);
  const newTrack = (type, name, x) => Object.assign({ id: uid('t'), type, name, vol: 0.8, pan: 0, rev: 0.18, tone: 1, m: false, s: false }, x);
  const newReg = (t, b, n, notes) => ({ id: uid('r'), t, b, n, notes: notes || [] });
  const total = (song) => song.sects.reduce((a, s) => a + s.b, 0);
  function sectStarts(song) {
    let s = 0;
    return song.sects.map((x) => { const o = { n: x.n, b: x.b, s }; s += x.b; return o; });
  }

  const num = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : d);
  const str = (v, n) => String(v == null ? '' : v).slice(0, n);
  // 저장본·불러온 곡을 안전한 모양으로 맞춘다.
  function normalize(d) {
    const src = d && typeof d === 'object' ? d : {};
    const arr = (x, n) => (Array.isArray(x) ? x.slice(0, n) : []);
    const song = {
      v: 1,
      title: str(src.title, 80),
      bpm: Math.round(num(src.bpm, 40, 240, 120)),
      key: { pc: Math.round(num(src.key && src.key.pc, 0, 11, 0)), m: !!(src.key && src.key.m) },
      meter: METERS[src.meter] ? src.meter : '4/4',
      sects: arr(src.sects, 60).map((s) => ({ n: str(s && s.n, 20), b: Math.round(num(s && s.b, 1, 64, 8)) })),
      chords: [],
      tracks: [],
      regs: [],
    };
    if (!song.sects.length) song.sects.push({ n: '1', b: 8 });
    const T = total(song);
    const bar = meterOf(song).bar;
    for (let i = 0; i < T; i++) {
      const c = parseBar(arr(src.chords, 4000)[i]);
      song.chords.push(c ? barText(c) : '');
    }
    const ids = {};
    arr(src.tracks, 32).forEach((t) => {
      if (!t || !TYPES[t.type]) return;
      const n = newTrack(t.type, str(t.name, 30) || t.type, { vol: num(t.vol, 0, 1, 0.8), pan: num(t.pan, -1, 1, 0), rev: num(t.rev, 0, 1, 0.18), tone: num(t.tone, 0, 1, 1), m: !!t.m, s: !!t.s });
      ids[t.id] = n.id;
      song.tracks.push(n);
    });
    arr(src.regs, 3000).forEach((r) => {
      if (!r || !ids[r.t]) return;
      const b = Math.round(num(r.b, 0, T - 1, 0));
      const n = Math.round(num(r.n, 1, T - b, 1));
      const notes = arr(r.notes, 8000).map((x) => ({
        p: Math.round(num(x && x.p, 0, 127, 60)), s: Math.round(num(x && x.s, 0, 99999, 0)), d: Math.max(1, Math.round(num(x && x.d, 1, 4096, 1))),
        v: num(x && x.v, 0.05, 1, 0.8), l: str(x && x.l, 8), ...(x && x.sp ? { sp: true } : {}),
      })).filter((x) => x.s < n * bar);
      song.regs.push(newReg(ids[r.t], b, n, notes));
    });
    return song;
  }

  function newSong(o) {
    const key = o.key || { pc: 0, m: false };
    const names = o.names;
    const song = {
      v: 1, title: o.title || '', bpm: o.bpm || 120, key, meter: METERS[o.meter] ? o.meter : '4/4',
      sects: [[0, 4], [1, 8], [2, 8], [1, 8], [2, 8], [3, 4]].map(([i, b], k) => ({ n: k === 3 ? names.sects[4] : names.sects[i], b })),
      chords: [], tracks: [], regs: [],
    };
    const loop = basicLoop(key);
    for (let i = 0; i < total(song); i++) song.chords.push(loop[i % 4]);
    const mix = { vocal: { vol: 0.8 }, guitar: { vol: 0.62, pan: -0.25 }, keys: { vol: 0.55, pan: 0.3 }, bass: { vol: 0.8, rev: 0.04 }, drums: { vol: 0.8, rev: 0.1 } };
    Object.keys(mix).forEach((t) => song.tracks.push(newTrack(t, names.tracks[t], mix[t])));
    if (o.fill) {
      sectStarts(song).forEach((s, i) => {
        const lv = [0, 1, 2, 1, 2, 2][i];
        song.tracks.forEach((t) => {
          if (t.type === 'vocal' || (t.type === 'keys' && (i === 0 || i === 5))) return;
          song.regs.push(newReg(t.id, s.s, s.b, generate(song, t.type, s.s, s.b, t.type === 'keys' ? Math.min(lv, 1) : lv, 3 + i)));
        });
      });
    }
    return song;
  }

  /* ── 자동 연주: 코드 줄을 따라 규칙으로 만든다 ── */
  const rng = (s) => () => {
    s |= 0; s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const PAT = {
    '4/4': {
      drums: [{ h: 4, k: [0, 8], s: [4, 12] }, { h: 2, k: [0, 8, 10], s: [4, 12] }, { h: 2, k: [0, 6, 8, 10], s: [4, 12] }],
      strum: [[[0, 16]], [[0, 6], [6, 6], [12, 4]], [[0, 3], [3, 3], [6, 2], [8, 4], [12, 2], [14, 2]]],
      keys: [[[0, 16]], [[0, 8], [8, 8]]],
      mel: [[[[0, 4], [4, 4], [8, 8]], [[0, 8], [8, 4]]], [[[0, 2], [2, 2], [4, 4], [8, 6]], [[0, 4], [4, 2], [6, 2], [8, 4]], [[2, 2], [4, 2], [6, 2], [8, 8]]], [[[0, 2], [2, 2], [4, 2], [6, 2], [8, 4], [12, 4]], [[0, 3], [3, 3], [6, 2], [8, 2], [10, 2], [12, 4]]]],
    },
    '3/4': {
      drums: [{ h: 4, k: [0], s: [8] }, { h: 2, k: [0], s: [4, 8] }, { h: 2, k: [0, 6], s: [4, 8] }],
      strum: [[[0, 12]], [[0, 4], [4, 4], [8, 4]], [[0, 4], [4, 2], [6, 2], [8, 2], [10, 2]]],
      keys: [[[0, 12]], [[0, 4], [4, 4], [8, 4]]],
      mel: [[[[0, 8], [8, 4]], [[0, 12]]], [[[0, 4], [4, 4], [8, 4]], [[0, 6], [6, 2], [8, 4]]], [[[0, 2], [2, 2], [4, 4], [8, 2], [10, 2]], [[0, 4], [4, 2], [6, 2], [8, 4]]]],
    },
    '6/8': {
      drums: [{ h: 6, k: [0], s: [6] }, { h: 2, k: [0], s: [6] }, { h: 2, k: [0, 4], s: [6] }],
      strum: [[[0, 12]], [[0, 6], [6, 6]], [[0, 4], [4, 2], [6, 4], [10, 2]]],
      keys: [[[0, 12]], [[0, 6], [6, 6]]],
      mel: [[[[0, 6], [6, 6]], [[0, 12]]], [[[0, 4], [4, 2], [6, 6]], [[0, 6], [6, 4], [10, 2]]], [[[0, 2], [2, 2], [4, 2], [6, 4], [10, 2]], [[0, 4], [4, 2], [6, 2], [8, 2], [10, 2]]]],
    },
  };

  function generate(song, type, b0, bars, lv, seed) {
    const R = rng((seed || 1) * 97 + b0 * 13);
    const meter = meterOf(song);
    const N = meter.bar;
    const pat = PAT[song.meter] || PAT['4/4'];
    const SC = scale(song.key);
    const out = [];
    const add = (p, s, d, v) => out.push({ p, s, d, v: Math.min(1, Math.max(0.1, +((v || 0.8) + (R() - 0.5) * 0.08).toFixed(2))), l: '' });
    let prev = 67;
    for (let i = 0; i < bars; i++) {
      const t = i * N;
      const last = i === bars - 1;
      const at = (s) => chordAt(song, b0 + i, s);
      if (type === 'drums') {
        const p = pat.drums[lv];
        const fill = last && lv > 0 && bars > 1;
        const stop = fill ? N - (lv === 2 ? 8 : 4) : N;
        if (i === 0 && lv) add(49, t, 2, 0.85);
        const ride = lv === 2 && R() < 0.3;
        for (let j = 0; j < stop; j += p.h) if (!(i === 0 && lv && j === 0)) add(ride ? 51 : lv === 2 && j === stop - p.h && !fill && R() < 0.5 ? 46 : 42, t + j, 2, j % meter.beat ? 0.5 : 0.75);
        p.k.forEach((k) => { if (k < stop) add(36, t + k, 2, k ? 0.8 : 0.9); });
        p.s.forEach((k) => { if (k < stop) add(38, t + k, 2, 0.85); });
        if (lv === 2 && R() < 0.35 && stop === N) add(38, t + N - 1, 1, 0.3);
        if (fill) {
          const f = lv === 1 ? [[38, 0], [48, 1], [45, 2], [41, 3]] : [[38, 0], [38, 2], [48, 3], [48, 4], [45, 5], [45, 6], [41, 7]];
          f.forEach(([d, k]) => add(d, t + stop + k, 1, 0.7 + k * 0.03));
          add(36, t + stop, 2, 0.8);
        }
        continue;
      }
      if (type === 'vocal') {
        if (!at(0)) continue;
        const choice = pat.mel[lv];
        const rh = choice[Math.floor(R() * choice.length)];
        rh.forEach(([s, d], j) => {
          const c = at(s) || at(0);
          const strong = j === 0 || s % meter.beat === 0;
          const ps = [];
          for (let p = 59; p <= 76; p++) if ((strong ? c.pcs : SC).includes(p % 12) && Math.abs(p - prev) <= (strong ? 5 : 2)) ps.push(p);
          if (ps.length) prev = ps[Math.floor(R() * ps.length)];
          add(prev, t + s, last && j === rh.length - 1 ? Math.max(1, d - 2) : d, strong ? 0.82 : 0.72);
        });
        continue;
      }
      if (type === 'bass') {
        for (let j = 0; j < N;) {
          const c = at(j);
          const step = lv === 0 ? (N === 16 ? 8 : N === 12 && meter.beat === 6 ? 6 : 12) : 2;
          if (c) {
            const r = up(c.bass, 28);
            let p = r;
            if (lv === 2 && j >= N - 4) p = up(c.pcs[j === N - 4 ? Math.min(2, c.pcs.length - 1) : 1], r - 2);
            else if (lv === 2 && j % 8 === 6) p = r + 12;
            add(p, t + j, Math.min(step, N - j), j % meter.beat ? 0.7 : 0.85);
          }
          j += step;
        }
        continue;
      }
      if (type === 'guitar') {
        if (lv === 0 && R() < 0.7) {
          for (let j = 0; j < N; j += 2) {
            const c = at(j);
            if (!c) continue;
            const tones = [up(c.bass, 43), up(c.pcs[2 % c.pcs.length], 52), up(c.root, 55), up(c.pcs[1], 59)];
            add(tones[[0, 2, 1, 3, 2, 1, 3, 2][(j / 2) % 8]], t + j, 4, j ? 0.55 : 0.7);
          }
        } else {
          pat.strum[lv].forEach(([s, d]) => {
            const c = at(s);
            if (!c) return;
            const r = up(c.bass, 40);
            const tones = lv === 2 ? [r, r + 7, r + 12] : [r, up(c.pcs[2 % c.pcs.length], r + 5), up(c.root, r + 9), up(c.pcs[1], r + 12)];
            [...new Set(tones)].forEach((p) => add(p, t + s, d, s % meter.beat ? 0.66 : 0.82));
          });
        }
        continue;
      }
      const voice = (c) => [...new Set(c.pcs.map((x) => up(x, 59)))];
      if (type === 'keys' && lv === 2) {
        for (let j = 0; j < N; j += 2) {
          const c = at(j);
          if (!c) continue;
          const v = voice(c).sort((a, b) => a - b);
          add(v[[0, 1, 2, 1][(j / 2) % 4] % v.length] + (j % 8 > 3 ? 12 : 0), t + j, 2, j % 4 ? 0.5 : 0.65);
        }
      } else {
        const two = (parseBar(song.chords[b0 + i]) || []).length > 1;
        const blocks = type === 'synth' ? (two ? [[0, meter.half], [meter.half, N - meter.half]] : [[0, N]]) : two && lv === 0 ? [[0, meter.half], [meter.half, N - meter.half]] : pat.keys[Math.min(lv, 1)];
        blocks.forEach(([s, d]) => { const c = at(s); if (c) voice(c).forEach((p) => add(p, t + s, d, type === 'synth' ? 0.5 : 0.6)); });
        if (type === 'keys' && at(0)) add(up(at(0).bass, 40), t, N, 0.55);
      }
    }
    return out;
  }

  /* ── 조각과 구간 편집 ── */
  const copyNotes = (ns) => ns.map((n) => { const o = Object.assign({}, n); delete o._r; return o; });
  function splitReg(song, r, bar) {
    const q = bar - r.b;
    if (q <= 0 || q >= r.n) return null;
    const N = meterOf(song).bar * q;
    const right = newReg(r.t, bar, r.n - q, r.notes.filter((n) => n.s >= N).map((n) => Object.assign({}, n, { s: n.s - N })));
    r.notes = r.notes.filter((n) => n.s < N);
    r.notes.forEach((n) => { n.d = Math.max(1, Math.min(n.d, N - n.s)); });
    r.n = q;
    song.regs.push(right);
    return right;
  }
  function splitAll(song, bar) {
    song.regs.slice().forEach((r) => splitReg(song, r, bar));
  }
  // 놓은 조각이 같은 줄의 다른 조각 위에 올라가면 아래 것을 비켜 자른다.
  function clearOver(song, r) {
    const a = r.b, z = r.b + r.n;
    song.regs.slice().forEach((o) => {
      if (o === r || o.t !== r.t || o.b >= z || o.b + o.n <= a) return;
      let mid = o;
      if (o.b < a) mid = splitReg(song, o, a);
      if (mid.b + mid.n > z) splitReg(song, mid, z);
      song.regs = song.regs.filter((x) => x !== mid);
    });
  }
  // 조각 길이를 바꾼다. 늘리면 원래 내용이 되풀이된다.
  function resizeReg(song, r, base, baseBars, bars) {
    const L = meterOf(song).bar * baseBars, N = meterOf(song).bar * bars;
    r.n = bars;
    r.notes = [];
    for (let k = 0; k * L < N; k++) base.forEach((n) => { if (k * L + n.s < N) r.notes.push(Object.assign({}, n, { s: k * L + n.s })); });
  }
  function insertBars(song, at, n, chords) {
    splitAll(song, at);
    song.regs.forEach((r) => { if (r.b >= at) r.b += n; });
    song.chords.splice(at, 0, ...chords);
  }
  function removeBars(song, at, n) {
    splitAll(song, at);
    splitAll(song, at + n);
    song.regs = song.regs.filter((r) => r.b < at || r.b >= at + n);
    song.regs.forEach((r) => { if (r.b >= at + n) r.b -= n; });
    song.chords.splice(at, n);
  }
  function sectResize(song, i, bars) {
    const s = sectStarts(song)[i];
    const n = Math.min(64, Math.max(1, bars));
    if (n > s.b) {
      const add = [];
      for (let k = s.b; k < n; k++) add.push(song.chords[s.s + (k % s.b)] || '');
      insertBars(song, s.s + s.b, n - s.b, add);
    } else if (n < s.b) removeBars(song, s.s + n, s.b - n);
    song.sects[i].b = n;
  }
  function sectAdd(song, name, bars) {
    const loop = basicLoop(song.key);
    const add = [];
    for (let k = 0; k < bars; k++) add.push(loop[k % 4]);
    insertBars(song, total(song), bars, add);
    song.sects.push({ n: name, b: bars });
  }
  function sectRemove(song, i) {
    if (song.sects.length < 2) return false;
    const s = sectStarts(song)[i];
    removeBars(song, s.s, s.b);
    song.sects.splice(i, 1);
    return true;
  }
  function sectCopy(song, i) {
    const s = sectStarts(song)[i], z = s.s + s.b, N = meterOf(song).bar;
    const made = [];
    song.regs.forEach((r) => {
      const a = Math.max(r.b, s.s), e = Math.min(r.b + r.n, z);
      if (e <= a) return;
      const off = (a - r.b) * N, len = (e - a) * N;
      made.push(newReg(r.t, a + s.b, e - a, r.notes.filter((n) => n.s >= off && n.s < off + len).map((n) => Object.assign({}, n, { s: n.s - off, d: Math.min(n.d, off + len - n.s) }))));
    });
    insertBars(song, z, s.b, song.chords.slice(s.s, z));
    song.regs.push(...made);
    song.sects.splice(i + 1, 0, { n: s.n, b: s.b });
  }
  function sectMove(song, i, dir) {
    const j = i + dir;
    if (j < 0 || j >= song.sects.length) return false;
    const [a, b] = [Math.min(i, j), Math.max(i, j)].map((k) => sectStarts(song)[k]);
    [a.s, b.s, b.s + b.b].forEach((x) => splitAll(song, x));
    song.regs.forEach((r) => {
      if (r.b >= a.s && r.b < b.s) r.b += b.b;
      else if (r.b >= b.s && r.b < b.s + b.b) r.b -= a.b;
    });
    const moved = song.chords.slice(a.s, b.s);
    song.chords.splice(a.s, a.b);
    song.chords.splice(a.s + b.b, 0, ...moved);
    [song.sects[i], song.sects[j]] = [song.sects[j], song.sects[i]];
    return true;
  }
  function transpose(song, semis) {
    song.key = { pc: mod(song.key.pc + semis), m: song.key.m };
    song.chords = song.chords.map((c) => moveChord(c, semis, song.key));
    const drum = new Set(song.tracks.filter((t) => t.type === 'drums').map((t) => t.id));
    song.regs.forEach((r) => { if (!drum.has(r.t)) r.notes.forEach((n) => { n.p = Math.min(127, Math.max(0, n.p + semis)); }); });
  }
  // 한 줄의 음표를 곡 전체 시간으로 편다. from·bars로 잘라 볼 수 있다.
  function flatten(song, trackId, from, bars) {
    const N = meterOf(song).bar, a = (from || 0) * N, z = bars ? a + bars * N : total(song) * N;
    const out = [];
    song.regs.forEach((r) => {
      if (r.t !== trackId) return;
      r.notes.forEach((n) => {
        const s = r.b * N + n.s, e = Math.min(s + n.d, (r.b + r.n) * N);
        if (n.s < r.n * N && s >= a && s < z) out.push(Object.assign({}, n, { s: s - a, d: Math.max(1, e - s) }));
      });
    });
    return out.sort((x, y) => x.s - y.s || x.p - y.p);
  }

  /* ── 가사 ── */
  const lyricText = (ns) => ns.map((n) => (n.l || '') + (n.sp ? ' ' : '')).join('').trim();
  // 글자를 음표에 하나씩 붙인다. 남거나 모자란 글자 수(+는 글자가 많음)를 돌려준다.
  function putLyric(notes, text) {
    const chars = [...String(text).trim()];
    const letters = chars.filter((c) => !/\s/.test(c));
    notes.forEach((n, i) => { n.l = letters[i] || ''; delete n.sp; });
    let i = 0;
    chars.forEach((c) => { if (/\s/.test(c)) { if (notes[i - 1]) notes[i - 1].sp = true; } else i++; });
    return letters.length - notes.length;
  }

  /* ── 미디 파일(SMF 1) ── */
  function toMidi(song) {
    const PPQ = 480, STEP = 120, meter = meterOf(song), N = meter.bar;
    const utf = (s) => [...new TextEncoder().encode(s)];
    const vlq = (n) => { const o = [n & 127]; while ((n >>= 7)) o.unshift((n & 127) | 128); return o; };
    const meta = (type, bytes) => [0xFF, type, ...vlq(bytes.length), ...bytes];
    const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    const chunk = (events) => {
      events.sort((a, b) => a.t - b.t || a.o - b.o);
      const out = [];
      let at = 0;
      events.forEach((e) => { out.push(...vlq(e.t - at), ...e.b); at = e.t; });
      out.push(0, ...meta(0x2F, []));
      return [...utf('MTrk'), ...u32(out.length), ...out];
    };
    const us = Math.round((60e6 / song.bpm) * (4 / meter.beat));
    const fifths = song.key.m ? [-3, 4, -1, 6, 1, -4, 3, -2, 5, 0, -5, 2] : [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5];
    const head = [
      { t: 0, o: 0, b: meta(3, utf(song.title || 'Song')) },
      { t: 0, o: 1, b: meta(0x51, [(us >> 16) & 255, (us >> 8) & 255, us & 255]) },
      { t: 0, o: 2, b: meta(0x58, [meter.num, meter.den === 8 ? 3 : 2, meter.beat * 6, 8]) },
      { t: 0, o: 3, b: meta(0x59, [fifths[song.key.pc] & 255, song.key.m ? 1 : 0]) },
      ...sectStarts(song).map((s) => ({ t: s.s * N * STEP, o: 4, b: meta(6, utf(s.n)) })),
    ];
    const chunks = [chunk(head)];
    let ch = 0;
    song.tracks.forEach((t) => {
      const c = t.type === 'drums' ? 9 : (ch === 9 ? ++ch : ch, ch++ % 16);
      const ev = [{ t: 0, o: 0, b: meta(3, utf(t.name)) }, { t: 0, o: 1, b: [0xC0 | c, TYPES[t.type].gm] }, { t: 0, o: 2, b: [0xB0 | c, 7, Math.round(t.vol * 127)] }, { t: 0, o: 2, b: [0xB0 | c, 10, Math.round((t.pan + 1) * 63.5)] }];
      const ns = flatten(song, t.id);
      ns.forEach((n, i) => {
        // 같은 높이가 겹치면 앞 음을 먼저 끊는다
        const nx = ns.slice(i + 1).find((x) => x.p === n.p && x.s > n.s);
        const end = nx ? Math.min(n.s + n.d, nx.s) : n.s + n.d;
        if (n.l) ev.push({ t: n.s * STEP, o: 4, b: meta(5, utf(n.l + (n.sp ? ' ' : ''))) });
        ev.push({ t: n.s * STEP, o: 5, b: [0x90 | c, n.p, Math.max(1, Math.round(n.v * 127))] }, { t: end * STEP, o: 3, b: [0x80 | c, n.p, 0] });
      });
      chunks.push(chunk(ev));
    });
    return new Uint8Array([...utf('MThd'), 0, 0, 0, 6, 0, 1, 0, chunks.length, PPQ >> 8, PPQ & 255, ...chunks.flat()]);
  }

  music.core = {
    SHARP, MAJOR, MINOR, METERS, TYPES, DRUMS, mod, up, keyName, keyFlat, noteName, scale, parseChord, parseBar, barText, moveChord, diatonic, basicLoop,
    meterOf, chordAt, uid, newTrack, newReg, newSong, normalize, total, sectStarts, generate, copyNotes, splitReg, clearOver, resizeReg,
    sectResize, sectAdd, sectRemove, sectCopy, sectMove, transpose, flatten, lyricText, putLyric, toMidi,
  };
})(typeof window !== 'undefined' ? window : globalThis);
