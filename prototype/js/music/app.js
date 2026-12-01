// 뮤직 작곡 화면. 곡 자료·규칙은 core.js, 소리는 sound.js, 악보는 score.js 가 맡고 여기서는 화면과 조작만 다룬다.
;(function () {
  const NK = window.NK, M = NK.music, C = M.core, ic = M.icon;
  let en = false;
  try { en = localStorage.getItem('nk_lang') === 'en'; } catch (e) { /* 저장소를 못 쓰면 한국어 */ }
  const L = (ko, e) => (en ? e : ko);
  const $ = (s, e) => (e || document).querySelector(s);
  const $$ = (s, e) => [...(e || document).querySelectorAll(s)];
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, a, z) => Math.min(z, Math.max(a, v));

  const TN = { vocal: L('보컬', 'Vocal'), guitar: L('기타', 'Guitar'), keys: L('건반', 'Keys'), bass: L('베이스', 'Bass'), drums: L('드럼', 'Drums'), synth: L('패드', 'Pad') };
  const TD = { vocal: L('노래 멜로디와 가사', 'Melody and lyrics'), guitar: L('코드 잡고 긁기', 'Hold a chord and strum'), keys: L('피아노 건반', 'Piano keyboard'), bass: L('네 줄 베이스', 'Four strings'), drums: L('두드려 찍기', 'Tap to play'), synth: L('길게 깔리는 전자음', 'Long electronic chords') };
  const DN = { 49: L('크래시', 'Crash'), 51: L('라이드', 'Ride'), 46: L('오픈', 'Open'), 42: L('하이햇', 'Hi-hat'), 48: L('탐 1', 'Tom 1'), 45: L('탐 2', 'Tom 2'), 41: L('탐 3', 'Tom 3'), 38: L('스네어', 'Snare'), 36: L('킥', 'Kick') };
  const KIT = [[42, 13.5, 40, 15.5, 1.55], [46, 6.5, 57, 11, 1.7], [38, 27.7, 52, 18.5, 1.55], [48, 40.4, 27, 15, 1.55], [45, 60.4, 27, 15, 1.55], [41, 78, 49, 19.5, 1.55], [36, 50.5, 70, 22, 1.1], [49, 20.5, 15.6, 21, 1.8], [51, 82.2, 19.4, 23, 1.8]];
  const KD = [36, 38, 42, 46, 48, 45, 41, 51, 49];
  const CODES = ['KeyA', 'KeyW', 'KeyS', 'KeyE', 'KeyD', 'KeyF', 'KeyT', 'KeyG', 'KeyY', 'KeyH', 'KeyU', 'KeyJ', 'KeyK', 'KeyO', 'KeyL'];
  const NAMES = { sects: [L('전주', 'Intro'), L('1절', 'Verse 1'), L('후렴', 'Chorus'), L('끝', 'Outro'), L('2절', 'Verse 2')], tracks: TN };
  const GTR = [40, 45, 50, 55, 59, 64];

  const S = { song: null, meta: {}, dirty: false, rev: 0, tr: null, rg: null, sec: 0, tab: 'both', tool: 'pen', len: 2, cur: 0, sel: null, kb: false, panel: innerWidth > 1100, vars: [], pv: null, chord: '', oct: 0, jp: null, tp: 0, full: false, hist: [], redo: [], loop: false, met: false, jam: false, zoom: 1, ed: null };
  const song = () => S.song;
  const tk = (id) => S.song.tracks.find((t) => t.id === id);
  const TK = () => tk(S.tr);
  const RG = () => S.song.regs.find((r) => r.id === S.rg);
  const notesOf = (r) => (S.pv && S.pv.id === r.id ? S.pv.notes : r.notes);
  const mt = () => C.meterOf(S.song);
  const bar = () => mt().bar;
  const T = () => C.total(S.song);
  const secs = () => C.sectStarts(S.song);
  const secOf = (b) => secs().findIndex((s) => b >= s.s && b < s.s + s.b);
  const hasRoll = () => S.tab === 'midi' || S.tab === 'both';
  const color = (t) => `var(--${t})`;
  const thumb = (t) => `<div class="thumb" style="background-position:${(C.TYPES[t].i % 3) * 50}% ${Math.floor(C.TYPES[t].i / 3) * 100}%"></div>`;
  const btn = (id, icon, label, x) => `<button class="ib ${x || ''}" id="${id}" aria-label="${label}" title="${label}">${ic(icon)}</button>`;
  const dump = () => JSON.stringify(S.song, (k, v) => (k === '_r' ? undefined : v));

  let toastT;
  function say(m) {
    const t = $('#toast');
    t.textContent = m;
    t.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => { t.hidden = true; }, 2400);
  }

  /* ── 되돌리기 ── */
  function setDirty(v) {
    S.dirty = v;
    const b = $('#saveBtn');
    if (b) b.classList.toggle('dirty', v);
    histUI();
  }
  function histUI() {
    if ($('#undo')) { $('#undo').disabled = !S.hist.length; $('#redo').disabled = !S.redo.length; }
  }
  function snap() {
    S.hist.push(dump());
    if (S.hist.length > 80) S.hist.shift();
    S.redo = [];
    S.rev++;
    setDirty(true);
  }
  function unsnap(was) {
    S.hist.pop();
    S.rev--;
    setDirty(was);
  }
  // 입력칸·손잡이는 만지기 시작할 때 한 번만 되돌리기 자리를 남긴다
  function snapOnce(el) {
    if (S.ed !== el) { snap(); S.ed = el; }
  }
  function travel(from, to) {
    const h = from.pop();
    if (!h) return;
    if (P.on) stopP();
    to.push(dump());
    S.song = JSON.parse(h);
    S.rev++;
    S.pv = null; S.sel = null; S.ed = null;
    settle();
    setDirty(true);
    drawAll();
    if (S.jam) drawJam();
  }
  // 곡이 바뀐 뒤 고른 것·재생 위치를 있는 것으로 맞춘다
  function settle() {
    if (!TK()) S.tr = (S.song.tracks[0] || {}).id || null;
    const r = RG();
    if (!r || r.t !== S.tr) S.rg = null;
    if (RG()) makeVars(); else S.vars = [];
    S.sec = clamp(S.sec, 0, S.song.sects.length - 1);
    P.pos = clamp(P.pos, 0, T() * bar() - 1);
    if (eng) eng.mix(S.song.tracks);
  }

  /* ── 소리와 재생 ── */
  let ctx = null, eng = null;
  function audio() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
      eng = M.sound.createEngine(ctx);
    }
    if (ctx.state !== 'running') ctx.resume();
    eng.mix(S.song.tracks);
  }
  const SD = () => 60 / S.song.bpm / mt().beat;
  const P = { on: false, busy: false, step: 0, next: 0, q: [], pos: 0, rec: false, recN: 0, timer: 0, end: 0, start: 0, t1: 0, pass: 0, token: 0 };
  function range() {
    if (S.pv) {
      const r = S.song.regs.find((x) => x.id === S.pv.id);
      if (r) return [r.b * bar(), (r.b + r.n) * bar(), true];
    }
    const s = secs()[S.sec];
    return S.loop || S.jam ? [s.s * bar(), (s.s + s.b) * bar(), true] : [0, T() * bar(), false];
  }
  function schedule() {
    const u = SD(), N = bar(), beat = mt().beat, ahead = document.hidden ? 1.6 : 0.15;
    // 오래 멈췄다 깨어나면 밀린 소리를 쏟지 않고 지금부터 잇는다
    if (P.next < ctx.currentTime - 0.3) P.next = ctx.currentTime + 0.05;
    while (P.next < ctx.currentTime + ahead) {
      const [a, z, loop] = range();
      if (P.step >= z || P.step < a) {
        if (loop || P.step < a) {
          P.step = a;
          P.pass++;
          if (P.rec) clearRec();
        } else {
          if (!P.end) P.end = P.next + 0.5;
          if (ctx.currentTime > P.end) { stopP(); P.pos = a; paint(); }
          return;
        }
      }
      const s = P.step;
      S.song.regs.forEach((r) => {
        const o = s - r.b * N;
        if (o < 0 || o >= r.n * N) return;
        const t = tk(r.t);
        if (!t) return;
        const ns = notesOf(r).filter((n) => n.s === o && !(P.rec && n._r));
        if (!ns.length) return;
        const tp = S.jam && t.type !== 'drums' ? S.tp : 0;
        const strum = t.type === 'guitar' && ns.length > 2;
        if (strum) ns.sort((x, y) => (o % beat ? y.p - x.p : x.p - y.p));
        ns.forEach((n, i) => eng.play(t, n.p + tp, P.next + (strum ? i * 0.012 : 0), n.d * u, n.v));
      });
      if ((S.met || P.rec) && s % beat === 0) eng.click(P.next, s % N === 0);
      P.q.push([P.next, s]);
      P.step++;
      P.next += u;
    }
  }
  async function startP(step, rec) {
    audio();
    if (P.on) stopP();
    const my = ++P.token;
    const types = [...new Set(S.song.regs.map((r) => (tk(r.t) || {}).type).concat(TK() ? TK().type : []).filter(Boolean))];
    if (types.some((x) => !M.sound.isReady(x))) {
      P.busy = true;
      tpUI();
      try { await Promise.all(types.map(M.sound.load)); } catch (e) {
        P.busy = false;
        tpUI();
        dropRec(rec);
        if (my === P.token) say(L('악기 소리를 받지 못했어요. 다시 눌러 주세요', 'Could not load the sounds. Try again'));
        return;
      }
      P.busy = false;
      if (my !== P.token) { dropRec(rec); return tpUI(); }
    }
    P.on = true; P.rec = !!rec; P.recN = 0; P.end = 0; P.pass = 0; P.start = step; P.step = step;
    P.next = ctx.currentTime + 0.1;
    if (rec) {
      for (let i = 0; i < bar(); i += mt().beat) eng.click(P.next + i * SD(), i === 0);
      P.next += bar() * SD();
    }
    P.t1 = P.next;
    P.q = [[0, step, true]];
    P.timer = setInterval(schedule, 25);
    schedule();
    tpUI();
    requestAnimationFrame(frame);
  }
  // 녹음이 시작도 못 했으면 되돌리기 자리를 돌려놓는다
  function dropRec(rec) { if (rec && S.rev === P.rev) unsnap(P.wasDirty); }
  function clearRec() { S.song.regs.forEach((r) => r.notes.forEach((n) => { delete n._r; })); }
  function stopP() {
    P.token++;
    clearInterval(P.timer);
    if (eng) eng.silence();
    P.on = false;
    P.busy = false;
    if (P.rec) {
      P.rec = false;
      clearRec();
      if (!P.recN) unsnap(P.wasDirty);
      const r = RG();
      if (r && P.recN) makeVars();
      drawAll();
    }
    tpUI();
    $$('.ph2').forEach((e) => e.remove());
  }
  function seek(s) {
    P.pos = clamp(s, 0, T() * bar() - 1);
    if (P.on && !P.rec) startP(Math.floor(P.pos)); else if (!P.on) paint();
  }
  function toggle() {
    if (P.on || P.busy) {
      const pv = S.pv;
      stopP();
      if (pv) endPv();
    } else {
      const [a, z] = range(), s = Math.floor(P.pos);
      startP(s >= z || s < a ? a : s);
    }
    if (S.jam) jamBtn();
  }
  function record() {
    if (P.on || P.busy) return stopP();
    const t = TK();
    if (!t) return;
    if (S.pv) endPv();
    S.tab = 'play';
    S.kb = false;
    drawDock();
    P.wasDirty = S.dirty;
    snap();
    P.rev = S.rev;
    const [a, z] = range(), s = Math.floor(P.pos / bar()) * bar();
    startP(s >= z || s < a ? a : s, true);
  }
  function tpUI() {
    const b = $('#play');
    if (!b) return;
    b.innerHTML = ic(P.busy ? 'loader-circle' : P.on ? (P.rec ? 'square' : 'pause') : 'play');
    b.classList.toggle('spin', P.busy);
    b.setAttribute('aria-label', P.on ? L('멈춤', 'Stop') : L('재생', 'Play'));
    $('#rec').setAttribute('aria-pressed', P.rec);
    $('#loop').setAttribute('aria-pressed', S.loop);
    $('#met').setAttribute('aria-pressed', S.met);
    if (S.jam) jamBtn();
  }
  function paint() {
    if (!S.song || !$('#pos')) return;
    const s = P.pos, N = bar();
    $('#pos').textContent = `${Math.floor(s / N) + 1}.${Math.floor((s % N) / mt().beat) + 1}`;
    const ph = $('#ph');
    if (ph) ph.style.left = HD() + (s * PB) / N + 'px';
    if (P.on) {
      const t = $('#tl'), x = (s * PB) / N, w = t.clientWidth - HD();
      if (x < t.scrollLeft || x > t.scrollLeft + w - 30) t.scrollLeft = Math.max(0, x - 40);
    }
    const r = RG(), lanes = $('#lanes');
    if (lanes && r && P.on) {
      const o = s - r.b * N;
      let e = $('.ph2', lanes);
      if (o >= 0 && o < r.n * N) {
        if (!e) { e = document.createElement('div'); e.className = 'ph2'; lanes.append(e); }
        e.style.left = KW + o * CW + 'px';
      } else if (e) e.remove();
    }
    $$('.sing p').forEach((p) => {
      const on = s >= +p.dataset.a && s < +p.dataset.z;
      if (on && !p.classList.contains('now')) p.parentNode.scrollTop = p.offsetTop - (p.parentNode.clientHeight - p.offsetHeight) / 2;
      p.classList.toggle('now', on);
    });
  }
  function frame() {
    if (!P.on) return;
    const now = ctx.currentTime - lag();
    while (P.q.length > 1 && P.q[1][0] <= now) P.q.shift();
    const [t, s, hold] = P.q[0];
    P.pos = hold ? s : s + clamp((now - t) / SD(), 0, 1);
    paint();
    requestAnimationFrame(frame);
  }
  const lag = () => ctx.outputLatency || ctx.baseLatency || 0;

  /* ── 연주와 녹음 ── */
  // 지금 누른 소리가 놓일 자리. 녹음 중이 아니거나 세는 중이면 null
  function recStep() {
    if (!P.rec || !P.on) return null;
    const now = ctx.currentTime - lag(), [a, z, loop] = range();
    const q = P.q.filter((x) => x[0] <= now).pop() || P.q[0];
    let raw = q[2] ? P.start + (now - P.t1) / SD() : q[1] + (now - q[0]) / SD();
    if (q[2] && raw < P.start - 0.5) return null;
    raw = Math.round(raw);
    if (q[2]) raw = Math.max(P.start, raw);
    if (raw >= z) return loop ? a : null;
    return Math.max(a, raw);
  }
  function recAdd(t, p, v, step, d) {
    const N = bar();
    let r = S.song.regs.find((x) => x.t === t.id && step >= x.b * N && step < (x.b + x.n) * N), made = false;
    if (!r) {
      const b = Math.floor(step / N);
      const nx = Math.min(T(), ...S.song.regs.filter((x) => x.t === t.id && x.b > b).map((x) => x.b));
      r = C.newReg(t.id, b, Math.min(8, nx - b), []);
      S.song.regs.push(r);
      made = true;
    }
    if (S.rg !== r.id) {
      S.rg = r.id;
      $$('.rg.sel').forEach((e) => e.classList.remove('sel'));
    }
    const s = step - r.b * N;
    r.notes = r.notes.filter((n) => !(n.p === p && n.s === s));
    r.notes.forEach((n) => { if (n.p === p && n.s < s && n.s + n.d > s) n.d = s - n.s; });
    const n = { p, s, d: Math.min(d, r.n * N - s), v, l: '', _r: 1 };
    r.notes.push(n);
    P.recN++;
    if (made) drawTL(); else refreshReg(r);
    return { n, r, at: ctx.currentTime };
  }
  function noteOn(t, p, o) {
    o = o || {};
    audio();
    if (!M.sound.isReady(t.type)) {
      M.sound.load(t.type).catch(() => say(L('악기 소리를 받지 못했어요', 'Could not load the sound')));
      return null;
    }
    const v = o.v || 0.85;
    const step = 'step' in o ? o.step : recStep();
    const voice = eng.play(t, p, ctx.currentTime + (o.late || 0), o.d == null ? null : o.d, v);
    const rec = step == null ? null : recAdd(t, p, v, step, t.type === 'drums' ? 2 : o.d ? Math.max(1, Math.round(o.d / SD())) : 1);
    return { voice, rec, t };
  }
  function noteOff(h) {
    if (!h) return;
    if (h.t.type !== 'drums') eng.release(h.voice);
    if (h.rec && h.t.type !== 'drums') {
      const { n, r, at } = h.rec;
      n.d = clamp(Math.round((ctx.currentTime - at) / SD()), 1, Math.max(1, r.n * bar() - n.s));
      refreshReg(r);
    }
  }
  const beep = (t, p) => noteOn(t, p, { d: 0.25, v: 0.75, step: null });
  function padChords() {
    const out = C.diatonic(S.song.key).slice();
    S.song.chords.forEach((c) => (C.parseBar(c) || []).forEach((x) => { if (out.length < 12 && !out.includes(x.text)) out.push(x.text); }));
    return out;
  }
  function chordNow() {
    const c = C.parseChord(S.chord);
    if (c) return c;
    S.chord = padChords()[0];
    return C.parseChord(S.chord);
  }
  const stringNote = (t, i) => {
    const c = chordNow();
    if (t.type === 'bass') return [C.up(c.bass, 28), C.up(c.pcs[2 % c.pcs.length], 31), C.up(c.root, 38), C.up(c.pcs[1], 40)][i];
    return Math.min(...c.pcs.map((x) => C.up(x, GTR[i])));
  };

  /* ── 트랙 화면 ── */
  let PB = 34;
  const HD = () => (innerWidth <= 820 ? 70 : 212);
  function fit() {
    const w = $('#tl').clientWidth - HD() - 40;
    PB = clamp(Math.max(32, w / T()) * S.zoom, 14, 160);
  }
  const mini = (ns, N, col, cls) => {
    if (!ns.length) return `<svg class="${cls || ''}" viewBox="0 0 ${N} 100" aria-hidden="true"></svg>`;
    const ps = ns.map((n) => n.p), lo = Math.min(...ps), hi = Math.max(...ps, lo + 10);
    return `<svg class="${cls || ''}" viewBox="0 0 ${N} 100" preserveAspectRatio="none" aria-hidden="true">${ns.map((n) => `<rect x="${n.s + 0.1}" y="${(88 - ((n.p - lo) / (hi - lo)) * 84).toFixed(1)}" width="${Math.max(0.7, n.d - 0.4)}" height="9" rx="1" fill="${col}"/>`).join('')}</svg>`;
  };
  function regHtml(r) {
    const t = tk(r.t), ns = notesOf(r), solo = S.song.tracks.some((x) => x.s);
    const words = t.type === 'vocal' && ns.some((n) => n.l) ? ' · ' + esc(C.lyricText(ns.slice().sort((a, b) => a.s - b.s).slice(0, 7))) : '';
    return `<div class="rg ${r.id === S.rg ? 'sel' : ''} ${(solo ? !t.s : t.m) ? 'dim' : ''} ${S.pv && S.pv.id === r.id ? 'pv' : ''}" data-rg="${r.id}" style="left:${r.b * PB + 1}px;width:${r.n * PB - 3}px;background-color:${color(t.type)}"><span class="nm">${esc(t.name)}${words}</span>${mini(ns, r.n * bar(), '#0d1015b8')}</div>`;
  }
  function refreshReg(r) {
    const e = $(`[data-rg="${r.id}"]`);
    if (e) e.outerHTML = regHtml(r);
  }
  function drawTL() {
    const sg = S.song, W = T() * PB, beats = bar() / mt().beat, every = PB < 22 ? 8 : PB < 32 ? 4 : PB < 46 ? 2 : 1;
    let h = `<div class="corner"><button class="btn sm" id="addT" aria-label="${L('악기 추가', 'Add track')}">${ic('plus')}${L('악기', 'Track')}</button><span class="grow"></span>${btn('zoomOut', 'zoom-out', L('좁게 보기', 'Zoom out'))}${btn('zoomIn', 'zoom-in', L('넓게 보기', 'Zoom in'))}</div>
      <div class="ruler" style="width:${W + 40}px"><div class="bnum" style="width:${W}px">${sg.chords.map((x, i) => (i % every ? '' : `<span style="left:${i * PB}px">${i + 1}</span>`)).join('')}</div>${secs().map((s, i) => `<button class="sect" data-sec="${i}" aria-pressed="${i === S.sec}" style="left:${s.s * PB + 1}px;width:${s.b * PB - 3}px">${esc(s.n)}</button>`).join('')}<button class="addsec" id="addSec" aria-label="${L('구간 추가', 'Add section')}" title="${L('구간 추가', 'Add section')}" style="left:${W + 4}px">${ic('plus')}</button>${sg.chords.map((x, i) => `<button class="chd" data-chd="${i}" aria-label="${L(`${i + 1}마디 코드`, `Chord of bar ${i + 1}`)} ${esc(x)}" style="left:${i * PB}px;width:${PB}px">${esc(x)}</button>`).join('')}</div>`;
    sg.tracks.forEach((t) => {
      const on = t.id === S.tr ? 'on' : '', nm = esc(t.name);
      h += `<div class="hd ${on}" data-trk="${t.id}">${thumb(t.type)}<div style="flex:1;min-width:0"><div class="nm"><span class="t">${nm}</span><span class="ms"><button data-mute="${t.id}" aria-pressed="${t.m}" aria-label="${nm} ${L('음소거', 'mute')}" title="${L('음소거', 'Mute')}">M</button><button data-solo="${t.id}" aria-pressed="${t.s}" aria-label="${nm} ${L('혼자 듣기', 'solo')}" title="${L('혼자 듣기', 'Solo')}">S</button></span></div><input type="range" min="0" max="1" step=".01" value="${t.vol}" data-vol="${t.id}" aria-label="${nm} ${L('음량', 'volume')}"></div></div>
        <div class="lane ${on}" data-lane="${t.id}" style="width:${W}px;background-image:repeating-linear-gradient(90deg,#ffffff1c 0 1px,transparent 1px ${PB}px),repeating-linear-gradient(90deg,#ffffff0a 0 1px,transparent 1px ${PB / beats}px)">${sg.regs.filter((r) => r.t === t.id).map(regHtml).join('')}</div>`;
    });
    $('#grid').innerHTML = h + '<div id="ph"></div>';
    paint();
  }

  /* ── 미디 ── */
  let CW = 10, KW = 46;
  const coarse = matchMedia('(pointer:coarse)');
  function rows(t, r) {
    if (t.type === 'drums') return C.DRUMS;
    const ty = C.TYPES[t.type], ps = r.notes.concat(notesOf(r)).map((n) => n.p);
    const lo = Math.min(ty.lo, ...ps), hi = Math.max(ty.hi, ...ps);
    return Array.from({ length: hi - lo + 1 }, (_, i) => hi - i);
  }
  function drawRoll() {
    const el = $('#lanes'), r = RG();
    if (!el || !r) return;
    const t = tk(r.t), dr = t.type === 'drums', ps = rows(t, r), N = r.n * bar(), sc = C.scale(S.song.key);
    const h = dr ? Math.max(24, Math.floor($('#roll').clientHeight / ps.length) - 1) : coarse.matches ? 20 : 15;
    KW = dr ? 64 : 46;
    CW = Math.max(coarse.matches ? 11 : 8, ($('#roll').clientWidth - KW - 4) / Math.min(N, bar() * 4));
    el._ps = ps;
    el._h = h;
    el.style.cssText = `width:${KW + N * CW}px;height:${ps.length * h}px;background:repeating-linear-gradient(90deg,#4a5366 0 1px,transparent 1px ${CW * bar()}px) ${KW}px 0,repeating-linear-gradient(90deg,#262c37 0 1px,transparent 1px ${CW * mt().beat}px) ${KW}px 0`;
    const black = (p) => [1, 3, 6, 8, 10].includes(p % 12);
    el.innerHTML = ps.map((p) => `<button class="key ${dr ? 'dr' : black(p) ? 'k' : ''}" data-p="${p}" tabindex="-1" aria-label="${dr ? DN[p] : C.noteName(p, S.song.key) + (Math.floor(p / 12) - 1)}" style="height:${h}px">${dr ? DN[p] : p % 12 === 0 || p % 12 === 4 || p % 12 === 7 ? C.SHARP[p % 12] + (Math.floor(p / 12) - 1) : ''}</button>`).join('')
      + ps.map((p, i) => `<div style="position:absolute;left:${KW}px;right:0;top:${i * h}px;height:${h}px;pointer-events:none;border-bottom:1px solid #1d222b;${!dr && !sc.includes(p % 12) ? 'background:#00000055' : ''}"></div>`).join('')
      + notesOf(r).map((n, i) => {
        const q = ps.indexOf(n.p);
        return q < 0 ? '' : `<div class="n ${S.sel === i ? 'sel' : ''}" data-i="${i}" style="left:${KW + n.s * CW}px;top:${q * h + 1}px;width:${Math.max(6, n.d * CW - 1)}px;height:${h - 2}px;line-height:${h - 2}px;background:${color(t.type)};opacity:${0.5 + 0.5 * n.v}">${esc(n.l)}</div>`;
      }).join('')
      + (S.kb ? `<div class="cur" style="left:${KW + S.cur * CW}px"></div>` : '');
    veloUI();
  }
  function veloUI() {
    const e = $('#velo'), r = RG();
    if (!e) return;
    const n = r && S.sel != null ? r.notes[S.sel] : null;
    e.hidden = !n;
    if (n) $('input', e).value = n.v;
  }
  function edited() {
    const r = RG();
    drawRoll();
    drawScore();
    drawTL();
    if (r && S.panel) drawPanel();
  }
  function drawScore() {
    const el = $('#sc'), r = RG();
    if (!el || !r) return;
    const t = tk(r.t);
    score(el, { type: t.type, notes: notesOf(r), bars: r.n, chords: S.song.chords.slice(r.b, r.b + r.n), maxPer: S.tab === 'both' ? 2 : 4 });
  }
  function score(el, o) {
    try { M.score.draw(el, Object.assign({ key: S.song.key, meter: S.song.meter }, o)); } catch (e) {
      console.error(e);
      el.textContent = L('악보를 그리지 못했어요.', 'Could not draw the score.');
    }
  }
  function bindRoll() {
    const R = $('#roll'), el = $('#lanes'), r = RG();
    if (!R || !r) return;
    drawRoll();
    const t = tk(r.t), ns = notesOf(r);
    if (t.type !== 'drums') {
      const av = ns.length ? ns.reduce((a, n) => a + n.p, 0) / ns.length : { vocal: 66, bass: 38, guitar: 57 }[t.type] || 64;
      R.scrollTop = (el._ps[0] - av) * el._h - R.clientHeight / 2;
    }
    const at = (e) => {
      const b = el.getBoundingClientRect();
      return { s: Math.floor((e.clientX - b.left - KW) / CW), r: Math.floor((e.clientY - b.top) / el._h) };
    };
    const N = r.n * bar();
    const add = (q) => {
      const s = Math.floor(q.s / S.len) * S.len;
      const n = { p: el._ps[q.r], s, d: Math.min(t.type === 'drums' ? Math.min(2, S.len) : S.len, N - s), v: 0.8, l: '' };
      r.notes.push(n);
      S.sel = r.notes.length - 1;
      beep(t, n.p);
      return n;
    };
    const guard = () => {
      if (S.pv) { say(L('미리 듣는 중이에요. 쓰기를 먼저 눌러 주세요', 'Previewing. Press Use first')); return false; }
      return true;
    };
    el.onpointerdown = (e) => {
      const k = e.target.closest('.key');
      if (k) { beep(t, +k.dataset.p); return; }
      if (e.button) return;
      const q = at(e), hit = e.target.closest('.n'), touch = e.pointerType === 'touch';
      if (q.s < 0 || q.s >= N || q.r < 0 || q.r >= el._ps.length) return;
      if (touch && !hit) {
        // 손가락은 끌면 화면을 움직이고, 톡 눌렀을 때만 찍는다
        if (S.tool === 'erase') return;
        const x = e.clientX, y = e.clientY;
        const off = (ev) => {
          removeEventListener('pointerup', off);
          removeEventListener('pointercancel', off);
          if (ev.type === 'pointerup' && Math.hypot(ev.clientX - x, ev.clientY - y) < 8 && guard()) { snap(); add(q); edited(); }
        };
        addEventListener('pointerup', off);
        addEventListener('pointercancel', off);
        return;
      }
      e.preventDefault();
      R.focus({ preventScroll: true });
      if (!guard()) return;
      let n, mode = 'move';
      if (S.tool === 'erase') {
        if (!hit) return;
        snap();
        r.notes.splice(+hit.dataset.i, 1);
        S.sel = null;
        return edited();
      }
      const was = S.dirty;
      let used = false;
      const use = () => { if (!used) { used = true; snap(); } };
      if (hit) {
        const b = hit.getBoundingClientRect();
        S.sel = +hit.dataset.i;
        n = r.notes[S.sel];
        if (e.clientX > b.right - (touch ? Math.min(18, b.width * 0.4) : Math.min(8, b.width * 0.4))) mode = 'size';
      } else {
        use();
        n = add(q);
        mode = 'new';
      }
      const o = { s: n.s, d: n.d, p: n.p }, sx = q.s;
      drawRoll();
      const mv = (ev) => {
        const z = at(ev), d = Math.round((z.s - sx) / S.len) * S.len;
        if (mode === 'size' || (mode === 'new' && z.s - sx >= S.len)) {
          const v = clamp(o.d + d, 1, N - n.s);
          if (v === n.d) return;
          use();
          n.d = v;
        } else if (mode === 'move') {
          const s = clamp(o.s + d, 0, Math.max(0, N - n.d)), p = el._ps[clamp(z.r, 0, el._ps.length - 1)];
          if (s === n.s && p === n.p) return;
          use();
          if (p !== n.p) beep(t, p);
          n.s = s;
          n.p = p;
        } else return;
        drawRoll();
      };
      const done = () => {
        removeEventListener('pointermove', mv);
        removeEventListener('pointerup', done);
        removeEventListener('pointercancel', done);
        if (used) edited(); else { setDirty(was); drawRoll(); }
      };
      addEventListener('pointermove', mv);
      addEventListener('pointerup', done);
      addEventListener('pointercancel', done);
    };
    el.oncontextmenu = (e) => {
      e.preventDefault();
      const hit = e.target.closest('.n');
      if (hit && !S.pv && !coarse.matches) { snap(); r.notes.splice(+hit.dataset.i, 1); S.sel = null; edited(); }
    };
  }

  /* ── 아래 서랍 ── */
  const tabs = () => [['play', L('연주', 'Play')], ['midi', L('미디', 'MIDI')], ['both', L('미디+악보', 'MIDI + Score')], ['score', L('악보', 'Score')]].concat(TK().type === 'vocal' ? [['lyric', L('가사', 'Lyrics')]] : [], [['sound', L('소리', 'Sound')]]);
  function piano(t) {
    const w = innerWidth < 600 ? 8 : 14, base = (t.type === 'vocal' ? 60 : 48) + S.oct * 12 + (innerWidth < 600 && t.type !== 'vocal' ? 12 : 0);
    const wh = [], bk = [];
    for (let p = base; wh.length < w; p++) if ([1, 3, 6, 8, 10].includes(p % 12)) bk.push([p, wh.length]); else wh.push(p);
    return `<div class="piano" style="--c:${color(t.type)}">${wh.map((p) => `<div class="w" data-key="${p}">${p % 12 === 0 ? 'C' + (p / 12 - 1) : ''}</div>`).join('')}${bk.map(([p, i]) => `<div class="bk" data-key="${p}" style="left:${(i / w) * 100 - 29.4 / w}%;width:${58.8 / w}%"></div>`).join('')}</div>`;
  }
  function surface(t) {
    const strings = t.type === 'guitar' || t.type === 'bass';
    if (t.type === 'drums') return `<div class="playing"><div class="kit"><div class="im">${KIT.map(([p, x, y, w, a]) => `<button data-hit="${p}" aria-label="${DN[p]}" style="left:${x}%;top:${y}%;width:${w}%;aspect-ratio:${a}"><span>${DN[p]}</span></button>`).join('')}</div></div></div>`;
    if (t.type === 'vocal') {
      const s = secs()[S.sec], N = bar(), ns = C.flatten(S.song, t.id, s.s, s.b), ls = [];
      for (let b = 0; b < s.b; b += 2) {
        const q = ns.filter((n) => n.s >= b * N && n.s < (b + 2) * N);
        ls.push(`<p data-a="${(s.s + b) * N}" data-z="${(s.s + b + 2) * N}">${esc(C.lyricText(q)) || '· · ·'}</p>`);
      }
      return `<div class="playing"><div class="sing">${thumb('vocal')}<div>${ls.join('')}</div></div>${piano(t)}</div>`;
    }
    if (strings) chordNow();
    const pads = `<div class="pads" style="--c:${color(t.type)}">${padChords().map((k) => `<button data-pad="${esc(k)}" aria-pressed="${strings && S.chord === k}">${esc(k)}</button>`).join('')}</div>`;
    if (!strings) return `<div class="playing">${pads}${piano(t)}</div>`;
    const n = t.type === 'bass' ? 4 : 6;
    return `<div class="playing">${pads}<div class="fret ${n === 4 ? 'bs' : ''}" id="fret" aria-label="${L('줄', 'Strings')}">${Array.from({ length: n }, (_, i) => `<div class="st" data-str="${i}" style="height:${n === 4 ? 5 - i * 0.7 : 1.4 + (5 - i) * 0.5}px"></div>`).join('')}</div></div>`;
  }
  function lyricBody(r) {
    const N = bar();
    return `<div class="bars">${Array.from({ length: r.n }, (_, b) => {
      const ns = barNotes(r, b);
      return `<div class="bar"><b>${esc(S.song.chords[r.b + b] || '')}</b><svg viewBox="0 0 ${N * 10} 40" preserveAspectRatio="none" aria-hidden="true">${ns.map((n) => `<rect x="${(n.s - b * N) * 10}" y="${clamp(34 - (n.p - 60) * 1.7, 0, 35)}" width="${Math.max(4, n.d * 10 - 3)}" height="5" rx="2" fill="var(--vocal)"/>`).join('')}</svg><input data-ly="${b}" value="${esc(C.lyricText(ns))}" maxlength="120" aria-label="${L(`${r.b + b + 1}마디 가사`, `Lyrics of bar ${r.b + b + 1}`)}" autocomplete="off"><em></em></div>`;
    }).join('')}</div>`;
  }
  const barNotes = (r, b) => r.notes.filter((n) => n.s >= b * bar() && n.s < (b + 1) * bar()).sort((x, y) => x.s - y.s || x.p - y.p);
  function drawDock() {
    const d = $('#dock'), t = TK();
    d.classList.toggle('full', S.full);
    if (!t) { d.innerHTML = `<div class="empty"><button class="btn hot" id="addT2">${ic('plus')}${L('악기', 'Track')}</button></div>`; return; }
    if (!tabs().some((x) => x[0] === S.tab)) S.tab = 'both';
    const r = RG(), ed = ['midi', 'both', 'score', 'lyric'].includes(S.tab), sec = S.song.sects[r ? Math.max(0, secOf(r.b)) : S.sec];
    let body;
    if (S.tab === 'play') body = surface(t);
    else if (S.tab === 'sound') {
      const pct = (k) => Math.round(t[k] * 100);
      body = `<div class="sound"><div class="knobs">${[['vol', L('음량', 'Volume'), 0], ['pan', L('좌우', 'Pan'), -1], ['rev', L('울림', 'Reverb'), 0], ['tone', L('밝기', 'Tone'), 0]].map(([k, n, a]) => `<label for="k-${k}"><span class="mut">${n}</span><output id="o-${k}">${pct(k)}</output><input id="k-${k}" type="range" min="${a}" max="1" step=".01" value="${t[k]}" data-k="${k}"></label>`).join('')}</div>
        <div class="row"><input class="fld" data-name value="${esc(t.name)}" maxlength="30" aria-label="${L('트랙 이름', 'Track name')}"><button class="ib" data-trkmv="-1" aria-label="${L('위로', 'Move up')}" title="${L('위로', 'Move up')}">${ic('chevron-up')}</button><button class="ib" data-trkmv="1" aria-label="${L('아래로', 'Move down')}" title="${L('아래로', 'Move down')}">${ic('chevron-down')}</button><button class="btn warn" data-trkdel>${ic('trash-2')}${L('트랙 지우기', 'Delete track')}</button></div></div>`;
    } else if (!r) {
      body = `<div class="empty"><span>${coarse.matches ? L('조각을 고르거나 새로 만들어요', 'Pick a region or make one') : L('조각을 고르거나 빈칸을 끌어요', 'Pick a region or drag an empty lane')}</span><div class="row"><button class="btn" data-blank>${ic('square-plus')}${L('빈 조각', 'Empty region')}</button><button class="btn hot" data-fill>${ic('sparkles')}${L(`${esc(sec.n)} 채우기`, `Fill ${esc(sec.n)}`)}</button></div></div>`;
    } else if (S.tab === 'lyric') body = lyricBody(r);
    else body = `<div class="edit ${S.tab === 'both' ? 'both' : ''}">${S.tab !== 'score' ? `<div class="roll" id="roll" tabindex="0" aria-label="${L('미디', 'MIDI')}"><div class="lanes" id="lanes"></div></div>` : ''}${S.tab !== 'midi' ? '<div class="score" id="sc"></div>' : ''}</div>`;
    const keysy = S.tab === 'play' && ['keys', 'synth', 'vocal'].includes(t.type);
    const op = (k, icon, n) => `<button class="ib" data-rgop="${k}" aria-label="${n}" title="${n}">${ic(icon)}</button>`;
    d.innerHTML = `<div class="dh"><span class="who"><i style="background:${color(t.type)}"></i>${esc(t.name)}${ed && r ? ` · ${esc(sec.n)}` : ''}</span><span class="seg">${tabs().map(([k, n]) => `<button data-tab="${k}" aria-pressed="${S.tab === k}">${n}</button>`).join('')}</span><span class="grow"></span>
      ${hasRoll() && r ? `<label class="velo" id="velo" hidden>${L('세기', 'Velocity')}<input type="range" min=".1" max="1" step=".05" data-velo></label><span class="seg"><button data-tool="pen" aria-pressed="${S.tool === 'pen'}" aria-label="${L('연필', 'Pencil')}" title="${L('연필', 'Pencil')}">${ic('pencil')}</button><button data-tool="erase" aria-pressed="${S.tool === 'erase'}" aria-label="${L('지우개', 'Eraser')}" title="${L('지우개', 'Eraser')}">${ic('eraser')}</button></span><span class="seg">${[[4, '1/4'], [2, '1/8'], [1, '1/16']].map(([k, n]) => `<button data-len="${k}" aria-pressed="${S.len === k}">${n}</button>`).join('')}</span>${coarse.matches ? '' : `<button class="btn sm ${S.kb ? 'on' : ''}" data-kb aria-pressed="${S.kb}">${ic('keyboard')}${L('자판', 'Keys')}</button>`}` : ''}
      ${keysy ? `<span class="seg"><button data-oct="-1">${L('낮게', 'Lower')}</button><button data-oct="1">${L('높게', 'Higher')}</button></span>` : ''}
      ${ed && r ? op('dup', 'copy', L('복제', 'Duplicate')) + op('cut', 'scissors', L('재생선에서 자르기', 'Split at playhead')) + op('del', 'trash-2', L('지우기', 'Delete')) : ''}${btn('full', S.full ? 'chevron-down' : 'chevron-up', S.full ? L('줄이기', 'Shrink') : L('넓히기', 'Expand'))}</div><div class="db">${body}</div>`;
    bindRoll();
    drawScore();
    bindSurface(t);
    paint();
  }
  const flash = (e, ms) => { e.classList.add('hit'); setTimeout(() => e.classList.remove('hit'), ms); };
  function bindSurface(t) {
    const f = $('#fret');
    if (f) {
      const n = t.type === 'bass' ? 4 : 6;
      const ys = () => {
        const b = f.getBoundingClientRect(), k = Math.max(b.width / 1774, b.height / 887), o = (b.height - 887 * k) * 0.475, [a, z] = n === 4 ? [312, 546] : [287, 557];
        return Array.from({ length: n }, (_, i) => (((a + ((z - a) * i) / (n - 1)) * k + o) / b.height) * 100);
      };
      ys().forEach((y, i) => { $(`[data-str="${i}"]`, f).style.top = `calc(${y}% - 1px)`; });
      const last = {};
      const go = (e) => {
        const b = f.getBoundingClientRect(), y = ((e.clientY - b.top) / b.height) * 100, a = last[e.pointerId], yy = ys();
        yy.forEach((q, i) => {
          // 처음 누를 때는 가까운 줄, 긁을 때는 지나간 줄
          const gap = n === 4 ? 6 : 4;
          if (a == null ? Math.abs(y - q) < gap : a !== y && (a - q) * (y - q) <= 0) {
            noteOn(t, stringNote(t, i), { d: 1.1 });
            const s = $(`[data-str="${i}"]`, f);
            s.classList.remove('hit');
            void s.offsetWidth;
            s.classList.add('hit');
          }
        });
        last[e.pointerId] = y;
      };
      f.onpointerdown = (e) => { f.setPointerCapture(e.pointerId); delete last[e.pointerId]; go(e); };
      f.onpointermove = (e) => { if (e.pointerId in last && e.buttons) go(e); };
      f.onpointerup = f.onpointercancel = (e) => { delete last[e.pointerId]; };
    }
    const pn = $('.piano');
    if (pn) {
      const held = new Map();
      const off = (id) => {
        const h = held.get(id);
        if (!h) return;
        h.el.classList.remove('hit');
        noteOff(h.on);
        held.delete(id);
      };
      const go = (e) => {
        const at = document.elementFromPoint(e.clientX, e.clientY), k = at && at.closest('[data-key]');
        const h = held.get(e.pointerId);
        if (!k || (h && h.el === k)) return;
        off(e.pointerId);
        k.classList.add('hit');
        held.set(e.pointerId, { el: k, on: noteOn(t, +k.dataset.key) });
      };
      pn.onpointerdown = (e) => { pn.setPointerCapture(e.pointerId); go(e); };
      pn.onpointermove = (e) => { if (held.has(e.pointerId)) go(e); };
      pn.onpointerup = pn.onpointercancel = (e) => off(e.pointerId);
    }
    $$('[data-hit]').forEach((b) => { b.onpointerdown = () => { noteOn(t, +b.dataset.hit); flash(b, 120); }; });
    $$('[data-pad]').forEach((b) => {
      const held = new Map();
      b.onpointerdown = (e) => {
        S.chord = b.dataset.pad;
        const c = C.parseChord(S.chord), strings = t.type === 'guitar' || t.type === 'bass';
        if (strings) $$('[data-pad]').forEach((x) => x.setAttribute('aria-pressed', x === b));
        b.setPointerCapture(e.pointerId);
        b.classList.add('hit');
        const step = recStep();
        if (t.type === 'guitar') [...new Set(GTR.map((_, i) => stringNote(t, i)))].forEach((p, i) => noteOn(t, p, { d: 1.4, late: i * 0.014, step }));
        else {
          const ps = t.type === 'bass' ? [C.up(c.bass, 28)] : [...new Set(c.pcs.map((x) => C.up(x, 60)))];
          held.set(e.pointerId, ps.map((p) => noteOn(t, p, { step })));
        }
      };
      b.onpointerup = b.onpointercancel = (e) => {
        b.classList.remove('hit');
        (held.get(e.pointerId) || []).forEach(noteOff);
        held.delete(e.pointerId);
      };
    });
  }

  /* ── 자동 연주 ── */
  let seed = Math.floor(Math.random() * 9000) + 1;
  function makeVars() {
    const r = RG();
    if (!r) { S.vars = []; return; }
    const t = tk(r.t);
    seed += 7;
    S.vars = [[L('담백하게', 'Simple'), 0], [L('기본', 'Basic'), 1], [L('화려하게', 'Busy'), 2]].map(([n, lv], i) => ({ n, notes: C.generate(S.song, t.type, r.b, r.n, lv, seed + i) }));
  }
  function drawPanel() {
    const a = $('#ai'), r = RG(), t = TK();
    a.hidden = !S.panel || !t;
    $('#aiBtn').setAttribute('aria-pressed', S.panel);
    if (a.hidden) return;
    const sec = S.song.sects[r ? Math.max(0, secOf(r.b)) : S.sec];
    a.innerHTML = `<div class="in"><div style="display:flex;align-items:center"><h2>${esc(sec.n)} · ${esc(t.name)}</h2><span class="grow"></span>${btn('closeAi', 'x', L('닫기', 'Close'))}</div>${r ? `<div class="qs">${[[2, L('더 신나게', 'Livelier')], [0, L('더 담백하게', 'Calmer')], ['', L('다시', 'Again')]].map(([q, n]) => `<button class="btn sm" data-q="${q}">${n}</button>`).join('')}</div>${S.vars.map((v, i) => {
      const on = S.pv && S.pv.i === i;
      return `<div class="var ${on ? 'on' : ''}"><b>${v.n}</b>${mini(v.notes, r.n * bar(), color(t.type), 'mini')}<div class="r"><button class="btn sm" data-pv="${i}">${ic(on ? 'square' : 'play')}${on ? L('멈춤', 'Stop') : L('듣기', 'Listen')}</button><button class="btn sm" data-use="${i}">${ic('check')}${L('쓰기', 'Use')}</button></div></div>`;
    }).join('')}` : `<button class="btn hot" data-fill>${ic('sparkles')}${L(`${esc(sec.n)} 채우기`, `Fill ${esc(sec.n)}`)}</button>`}</div>`;
  }
  function preview(i) {
    const r = RG();
    if (!r || !S.vars[i]) return;
    S.pv = { id: r.id, i, notes: S.vars[i].notes };
    startP(r.b * bar());
    edited();
    drawPanel();
  }
  function endPv() {
    if (!S.pv) return;
    S.pv = null;
    if (P.on) stopP();
    edited();
    drawPanel();
  }
  function useVar(i) {
    const r = RG(), v = S.vars[i];
    if (!r || !v) return;
    if (P.on) stopP();
    S.pv = null;
    snap();
    const words = r.notes.filter((n) => n.l).sort((a, z) => a.s - z.s);
    r.notes = C.copyNotes(v.notes);
    if (tk(r.t).type === 'vocal') r.notes.sort((a, z) => a.s - z.s).forEach((n, k) => { if (words[k]) { n.l = words[k].l; if (words[k].sp) n.sp = true; } });
    S.sel = null;
    drawAll();
  }
  // 고른 구간에서 이 트랙의 첫 빈자리
  function gap() {
    const s = secs()[S.sec], own = S.song.regs.filter((r) => r.t === S.tr), full = (b) => own.some((r) => b >= r.b && b < r.b + r.n);
    let a = s.s;
    const z = s.s + s.b;
    while (a < z && full(a)) a++;
    let e = a;
    while (e < z && !full(e)) e++;
    return e > a ? [a, e - a] : null;
  }
  function putNew(fill) {
    const g = gap();
    if (!g) return say(L('이 구간에는 빈 마디가 없어요', 'No empty bars in this section'));
    snap();
    const r = C.newReg(S.tr, g[0], g[1], fill ? C.generate(S.song, TK().type, g[0], g[1], 1, ++seed) : []);
    S.song.regs.push(r);
    if (!fill && S.tab === 'score') S.tab = 'both';
    selRg(r.id);
    drawAll();
  }

  /* ── 고르기와 끌기 ── */
  function drawAll() { drawTL(); drawDock(); drawPanel(); }
  function selTrk(id) {
    if (S.pv) endPv();
    S.tr = id;
    const s = secs()[S.sec], r = S.song.regs.find((x) => x.t === id && x.b < s.s + s.b && x.b + x.n > s.s);
    S.rg = r ? r.id : null;
    S.sel = null;
    S.cur = 0;
    makeVars();
    if (!M.sound.isReady(TK().type)) M.sound.load(TK().type).catch(() => {});
  }
  function selRg(id) {
    const r = S.song.regs.find((x) => x.id === id);
    if (!r) return;
    if (S.pv) endPv();
    S.rg = id;
    S.tr = r.t;
    S.sel = null;
    S.cur = 0;
    const i = secOf(r.b);
    if (i >= 0) S.sec = i;
    makeVars();
  }
  function track(move, up) {
    const done = (e) => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', done);
      removeEventListener('pointercancel', done);
      up(e);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', done);
    addEventListener('pointercancel', done);
  }
  function gridDown(e) {
    if (e.button) return;
    const touch = e.pointerType === 'touch';
    const bn = e.target.closest('.bnum');
    if (bn) {
      const go = (ev) => seek(Math.floor(((ev.clientX - bn.getBoundingClientRect().left) / PB) * (bar() / mt().beat)) * mt().beat);
      go(e);
      // 재생 중에는 놓을 때 한 번만 옮긴다
      return track((ev) => { if (!P.on) go(ev); }, (ev) => { if (P.on && ev.type === 'pointerup') go(ev); });
    }
    const g = e.target.closest('.rg'), lane = e.target.closest('.lane');
    if (g) {
      if (touch && g.dataset.rg !== S.rg) return;
      if (P.rec) return;
      const r = S.song.regs.find((x) => x.id === g.dataset.rg), b = g.getBoundingClientRect();
      const size = e.clientX > b.right - Math.min(touch ? 22 : 10, b.width * 0.4), x0 = e.clientX, o = { b: r.b, n: r.n }, base = C.copyNotes(r.notes);
      let moved = false;
      const mv = (ev) => {
        const d = Math.round((ev.clientX - x0) / PB);
        if (!moved && !d) return;
        if (!moved) {
          if (S.pv) endPv();
          moved = true;
          snap();
        }
        if (size) C.resizeReg(S.song, r, base, o.n, clamp(o.n + d, 1, T() - r.b));
        else r.b = clamp(o.b + d, 0, T() - r.n);
        const el = $(`[data-rg="${r.id}"]`);
        if (el) { el.style.left = r.b * PB + 1 + 'px'; el.style.width = r.n * PB - 3 + 'px'; el.style.zIndex = 4; }
      };
      return track(mv, () => {
        if (moved) C.clearOver(S.song, r);
        if (moved || r.id !== S.rg) { selRg(r.id); drawAll(); }
      });
    }
    if (lane && !touch && !P.rec) {
      const box = lane.getBoundingClientRect(), id = lane.dataset.lane, s = Math.floor((e.clientX - box.left) / PB);
      if (s >= T()) return;
      const nx = Math.min(T(), ...S.song.regs.filter((r) => r.t === id && r.b > s).map((r) => r.b));
      let gh = null, end = s;
      track((ev) => {
        end = clamp(Math.floor((ev.clientX - box.left) / PB), s, nx - 1);
        if (!gh && Math.abs(ev.clientX - e.clientX) > 6) { gh = document.createElement('div'); gh.className = 'ghost'; lane.append(gh); }
        if (gh) {
          gh.style.left = s * PB + 'px';
          gh.style.width = (end - s + 1) * PB - 2 + 'px';
          gh.textContent = L(`${end - s + 1}마디 채우기`, `Fill ${end - s + 1} bars`);
        }
      }, (ev) => {
        if (gh && ev.type === 'pointerup') {
          if (S.pv) endPv();
          snap();
          const r = C.newReg(id, s, end - s + 1, C.generate(S.song, tk(id).type, s, end - s + 1, 1, ++seed));
          S.song.regs.push(r);
          selRg(r.id);
        } else {
          if (S.pv) endPv();
          S.tr = id; S.rg = null; S.vars = []; S.sel = null;
          S.sec = Math.max(0, secOf(s));
          seek(s * bar());
        }
        drawAll();
      });
    }
  }

  /* ── 작은 창 ── */
  function pop(rect, html, on) {
    closePop();
    const p = document.createElement('div');
    p.id = 'pop';
    p.innerHTML = html;
    document.body.append(p);
    const place = () => {
      const w = p.offsetWidth, h = p.offsetHeight;
      p.style.left = clamp(rect.left, 10, Math.max(10, innerWidth - w - 10)) + 'px';
      p.style.top = (rect.bottom + 8 + h < innerHeight ? rect.bottom + 8 : Math.max(10, Math.min(rect.top - h - 8, innerHeight - h - 10))) + 'px';
    };
    place();
    p._place = place;
    if (on) on(p);
    return p;
  }
  function closePop() {
    const p = $('#pop');
    if (p) p.remove();
  }
  function ask(o) {
    return new Promise((ok) => {
      const w = document.createElement('div');
      w.id = 'ask';
      w.innerHTML = `<div role="dialog" aria-modal="true"><h3>${esc(o.title)}</h3>${o.text ? `<p>${esc(o.text)}</p>` : ''}<div class="row">${o.buttons.map((b, i) => `<button class="btn ${b.cls || ''}" data-i="${i}">${esc(b.label)}</button>`).join('')}</div></div>`;
      const end = (v) => { w.remove(); removeEventListener('keydown', key, true); ok(v); };
      const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); end(null); } };
      w.onclick = (e) => {
        const b = e.target.closest('[data-i]');
        if (b) end(o.buttons[+b.dataset.i].v); else if (e.target === w) end(null);
      };
      addEventListener('keydown', key, true);
      document.body.append(w);
      $('.hot,.warn', w).focus();
    });
  }
  function chordPop(i, rect) {
    const p = pop(rect, '');
    const set = (v) => {
      const c = v.trim() ? C.parseBar(v) : [];
      if (!c) { $('.err', p).textContent = L('모르는 코드예요. 예) Am7, F#m, C G/B', 'Unknown chord. e.g. Am7, F#m, C G/B'); return false; }
      const text = C.barText(c);
      if (text !== S.song.chords[i]) {
        snap();
        S.song.chords[i] = text;
        // 다음에 누를 칸이 사라지지 않게 글자만 바꾼다
        const c1 = $(`[data-chd="${i}"]`);
        if (c1) c1.textContent = text;
        drawScore();
        makeVars();
        drawPanel();
      }
      return true;
    };
    const go = (d) => {
      const n = i + d;
      if (n < 0 || n >= T()) return;
      i = n;
      draw();
    };
    const draw = () => {
      p.innerHTML = `<div class="row"><button class="ib" data-go="-1" aria-label="${L('앞 마디', 'Previous bar')}">${ic('chevron-left')}</button><b>${L(`${i + 1}마디`, `Bar ${i + 1}`)}</b><button class="ib" data-go="1" aria-label="${L('다음 마디', 'Next bar')}">${ic('chevron-right')}</button></div><input class="fld" value="${esc(S.song.chords[i])}" maxlength="24" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="${L('코드', 'Chord')}"><em class="err"></em><div class="chips">${C.diatonic(S.song.key).map((c) => `<button data-c="${esc(c)}" aria-pressed="${c === S.song.chords[i]}">${esc(c)}</button>`).join('')}</div><button class="btn sm" data-c="">${L('비우기', 'Clear')}</button>`;
      p._place();
      if (!coarse.matches) { const f = $('input', p); f.focus(); f.select(); }
    };
    draw();
    p.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.go) { if (set($('input', p).value)) go(+b.dataset.go); } else { set(b.dataset.c); if (i < T() - 1) go(1); else draw(); }
    };
    p.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.isComposing && e.target.matches('input')) { e.preventDefault(); if (set(e.target.value)) go(1); }
    };
    p._close = () => { const f = $('input', p); if (f) set(f.value); };
  }
  function keyPop(rect) {
    const p = pop(rect, '');
    const draw = () => {
      const k = S.song.key;
      p.innerHTML = `<div class="row"><span class="seg"><button data-m="0" aria-pressed="${!k.m}">${L('장조', 'Major')}</button><button data-m="1" aria-pressed="${k.m}">${L('단조', 'Minor')}</button></span></div><div class="chips">${(k.m ? C.MINOR : C.MAJOR).map((n, i) => `<button data-pc="${i}" aria-pressed="${i === k.pc}">${n}</button>`).join('')}</div><h3>${L('곡 전체 옮기기', 'Move the whole song')}</h3><div class="row"><button class="btn" data-mv="-1" aria-label="${L('반음 내리기', 'Semitone down')}">${ic('minus')}</button><b class="v">${C.keyName(k)}</b><button class="btn" data-mv="1" aria-label="${L('반음 올리기', 'Semitone up')}">${ic('plus')}</button></div>`;
      p._place();
    };
    draw();
    p.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const d = b.dataset, k = S.song.key;
      if (S.pv) endPv();
      snap();
      if (d.mv) C.transpose(S.song, +d.mv);
      else S.song.key = d.pc ? { pc: +d.pc, m: k.m } : { pc: k.pc, m: d.m === '1' };
      S.chord = '';
      makeVars();
      topUI();
      drawAll();
      draw();
    };
  }
  function secPop(i, rect) {
    const p = pop(rect, '');
    const ib = (k, icon, n, off) => `<button class="ib" data-do="${k}" aria-label="${n}" title="${n}" ${off ? 'disabled' : ''}>${ic(icon)}</button>`;
    const draw = () => {
      const s = S.song.sects[i];
      p.innerHTML = `<input class="fld" value="${esc(s.n)}" maxlength="20" aria-label="${L('구간 이름', 'Section name')}" autocomplete="off"><div class="row"><button class="btn" data-do="less" aria-label="${L('줄이기', 'Shorter')}">${ic('minus')}</button><b class="v">${L(`${s.b}마디`, `${s.b} bars`)}</b><button class="btn" data-do="more" aria-label="${L('늘리기', 'Longer')}">${ic('plus')}</button></div><div class="row">${ib('left', 'chevron-left', L('앞으로', 'Move left'), i === 0)}${ib('right', 'chevron-right', L('뒤로', 'Move right'), i === S.song.sects.length - 1)}${ib('copy', 'copy', L('복제', 'Duplicate'))}${ib('del', 'trash-2', L('지우기', 'Delete'), S.song.sects.length < 2)}</div>`;
      p._place();
    };
    draw();
    p.oninput = (e) => {
      snapOnce(e.target);
      S.song.sects[i].n = e.target.value;
      drawTL();
    };
    const was = S.song.sects[i].n;
    p._close = () => { S.ed = null; if (S.song.sects[i] && S.song.sects[i].n !== was) { drawDock(); drawPanel(); } };
    p.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) { p._close(); closePop(); } };
    p.onclick = (e) => {
      const b = e.target.closest('[data-do]');
      if (!b) return;
      if (P.on) stopP();
      if (S.pv) endPv();
      snap();
      const k = b.dataset.do;
      if (k === 'less') C.sectResize(S.song, i, S.song.sects[i].b - 1);
      if (k === 'more') C.sectResize(S.song, i, S.song.sects[i].b + 1);
      if (k === 'left') { C.sectMove(S.song, i, -1); i--; }
      if (k === 'right') { C.sectMove(S.song, i, 1); i++; }
      if (k === 'copy') { C.sectCopy(S.song, i); i++; }
      if (k === 'del') C.sectRemove(S.song, i);
      S.sec = i;
      settle();
      P.pos = secs()[S.sec].s * bar();
      fit();
      drawAll();
      if (k === 'del') closePop(); else draw();
    };
  }
  function outPop(rect) {
    const p = pop(rect, `<div class="list"><button data-x="midi">${ic('music')}${L('미디 파일', 'MIDI file')}</button><button data-x="all">${ic('printer')}${L('악보 PDF · 전체', 'Score PDF · all parts')}</button>${S.song.tracks.map((t) => `<button data-x="${t.id}">${ic('file-music')}${L('악보 PDF', 'Score PDF')} · ${esc(t.name)}</button>`).join('')}</div>`);
    p.onclick = (e) => {
      const b = e.target.closest('[data-x]');
      if (!b) return;
      closePop();
      if (b.dataset.x === 'midi') midiFile(); else printScore(b.dataset.x === 'all' ? null : b.dataset.x);
    };
  }

  /* ── 내보내기 ── */
  const titleOf = () => S.song.title.trim() || L('제목 없는 곡', 'Untitled');
  function midiFile() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([C.toMidi(S.song)], { type: 'audio/midi' }));
    a.download = titleOf().replace(/[\\/:*?"<>|]/g, ' ').trim() + '.mid';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  async function printScore(id) {
    const parts = S.song.tracks.map((t) => ({ t, ns: C.flatten(S.song, t.id) })).filter((x) => (id ? x.t.id === id : x.ns.length));
    if (!parts.length || !parts.some((x) => x.ns.length)) return say(L('악보로 만들 음표가 없어요', 'There are no notes to print'));
    if (P.on) stopP();
    if (document.fonts) await document.fonts.ready;
    const box = $('#print'), marks = {}, old = document.title;
    secs().forEach((s) => { marks[s.s] = s.n; });
    box.innerHTML = parts.map(({ t }) => `<section><h1>${esc(titleOf())}</h1><p><span>${esc(t.name)}</span><span>${C.keyName(S.song.key)} · ${S.song.meter} · ♩${S.song.meter === '6/8' ? '.' : ''} = ${S.song.bpm}</span></p><div></div></section>`).join('');
    $$('section>div', box).forEach((el, i) => score(el, { type: parts[i].t.type, notes: parts[i].ns, bars: T(), chords: S.song.chords, marks, width: 1000, maxPer: 4, fluid: true }));
    document.title = titleOf() + (id ? ' - ' + parts[0].t.name : '');
    addEventListener('afterprint', () => { document.title = old; box.textContent = ''; }, { once: true });
    window.print();
  }

  /* ── 합주 ── */
  function openJam() {
    if (P.on) stopP();
    if (S.pv) endPv();
    S.jam = true;
    S.tp = 0;
    if (!tk(S.jp)) S.jp = S.tr;
    drawJam();
  }
  function drawJam() {
    const s = secs()[S.sec], t = tk(S.jp) || S.song.tracks[0], ns = C.flatten(S.song, t.id, s.s, s.b);
    S.jp = t.id;
    $('#ov').innerHTML = `<div class="ov jam"><header><h2>${L('합주', 'Rehearsal')}</h2><span class="grow"></span>${btn('closeOv', 'x', L('닫기', 'Close'))}</header><div class="row"><span class="seg" style="flex-wrap:wrap">${S.song.tracks.map((x) => `<button data-jp="${x.id}" aria-pressed="${x === t}">${esc(x.name)}</button>`).join('')}</span><span class="seg" style="flex-wrap:wrap">${secs().map((x, i) => `<button data-sec="${i}" aria-pressed="${i === S.sec}">${esc(x.n)}</button>`).join('')}</span><span class="grow"></span><button class="btn" id="jplay"></button><button class="btn ${t.m ? 'on' : ''}" data-mute="${t.id}" aria-pressed="${t.m}">${ic('volume-x')}${L('내 파트 끄기', 'Mute my part')}</button><span style="display:inline-flex;align-items:center;gap:10px;white-space:nowrap"><button class="btn" data-tp="-1" aria-label="${L('조 내리기', 'Key down')}">${ic('minus')}</button><b>${C.keyName({ pc: C.mod(S.song.key.pc + S.tp), m: S.song.key.m })}${S.tp ? ` (${S.tp > 0 ? '+' : ''}${S.tp})` : ''}</b><button class="btn" data-tp="1" aria-label="${L('조 올리기', 'Key up')}">${ic('plus')}</button></span></div><div class="score" id="jsc"></div></div>`;
    jamBtn();
    score($('#jsc'), { type: t.type, notes: ns, bars: s.b, chords: S.song.chords.slice(s.s, s.s + s.b), tp: S.tp, maxPer: innerWidth > 900 ? 4 : 2, big: innerWidth < 600 ? 14 : 17 });
  }
  function jamBtn() {
    const b = $('#jplay');
    if (b) b.innerHTML = P.on ? ic('pause') + L('멈춤', 'Stop') : ic('play') + L('재생', 'Play');
  }
  function closeOv() {
    if (!$('#ov').firstChild) return;
    if (S.jam) { S.jam = false; if (P.on) stopP(); }
    else if (!S.song) return;
    $('#ov').innerHTML = '';
    if (S.song) drawAll();
  }

  /* ── 내 곡, 저장 ── */
  async function api(q, body) {
    const res = await fetch('/api/music-studio/songs' + q, {
      method: body ? 'POST' : 'GET',
      headers: Object.assign({ Authorization: 'Bearer ' + NK.auth.getToken() }, body ? { 'Content-Type': 'application/json' } : {}),
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(j.error || 'http ' + res.status), { status: res.status, data: j });
    return j;
  }
  const errText = (e) => (e.status === 401 ? L('로그인이 풀렸어요. 다시 로그인해 주세요', 'Please sign in again') : e.status === 404 ? L('그 곡을 찾지 못했어요', 'That song was not found') : L('연결하지 못했어요. 잠시 뒤 다시 해 주세요', 'Could not connect. Try again shortly'));
  let saving = false;
  async function save(o) {
    if (saving || !S.song) return false;
    saving = true;
    const rev = S.rev, b = $('#saveBtn'), mine = S.meta;
    b.classList.add('spin');
    b.innerHTML = ic('loader-circle');
    let again = null;
    try {
      const meta = Object.assign({}, S.meta, o);
      const r = await api('', { id: meta.id || '', version: meta.version, title: titleOf(), data: JSON.parse(dump()) });
      if (S.meta === mine) {
        S.meta = { id: r.id, version: r.version };
        history.replaceState(null, '', '?id=' + r.id);
        setDirty(S.rev !== rev);
      }
      say(L('저장했어요', 'Saved'));
    } catch (e) {
      if (e.status === 409) again = e.data.version; else if (e.status === 404 && S.meta.id) again = 'gone'; else say(errText(e));
    }
    saving = false;
    b.classList.remove('spin');
    b.innerHTML = ic('save');
    if (again == null) return !S.dirty;
    const v = await ask({
      title: again === 'gone' ? L('목록에서 지운 곡이에요', 'This song was deleted') : L('다른 곳에서 고친 곡이에요', 'This song was changed elsewhere'),
      text: again === 'gone' ? '' : L('덮어쓰면 그쪽에서 고친 내용은 사라져요.', 'Overwriting discards those changes.'),
      buttons: [{ label: L('취소', 'Cancel'), v: null }].concat(again === 'gone' ? [] : [{ label: L('덮어쓰기', 'Overwrite'), v: 'over', cls: 'warn' }], [{ label: L('사본으로 저장', 'Save a copy'), v: 'copy', cls: 'hot' }]),
    });
    if (v === 'over') return save({ version: again });
    if (v === 'copy') return save({ id: '', version: undefined });
    return false;
  }
  async function leaveOk() {
    if (!S.song || !S.dirty) return true;
    const v = await ask({ title: L('저장하지 않은 내용이 있어요', 'You have unsaved changes'), buttons: [{ label: L('취소', 'Cancel'), v: null }, { label: L('버리기', 'Discard'), v: 'drop', cls: 'warn' }, { label: L('저장', 'Save'), v: 'save', cls: 'hot' }] });
    if (v === 'save') return save();
    return v === 'drop';
  }
  function open(data, meta) {
    if (P.on) stopP();
    if (eng) eng.silence();
    S.song = data;
    Object.assign(S, { meta: meta || {}, tr: (data.tracks[0] || {}).id || null, rg: null, sec: 0, tab: 'both', sel: null, pv: null, hist: [], redo: [], zoom: 1, jam: false, ed: null, chord: '', cur: 0, kb: false, jp: null, oct: 0 });
    S.rev++;
    P.pos = 0;
    const r0 = data.regs.filter((r) => r.t === S.tr).sort((x, y) => x.b - y.b)[0];
    if (r0) S.sec = Math.max(0, secOf(r0.b));
    closePop();
    $('#ov').innerHTML = '';
    if (S.tr) selTrk(S.tr);
    topUI();
    fit();
    drawAll();
    tpUI();
    setDirty(false);
    [...new Set(data.tracks.map((t) => t.type))].forEach((t) => M.sound.load(t).catch(() => {}));
  }
  const when = (v) => {
    const d = new Date(v);
    return Number.isNaN(+d) ? '' : d.toLocaleString(en ? 'en-US' : 'ko-KR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  };
  async function home() {
    if (P.on) stopP();
    if (S.pv) endPv();
    closePop();
    $('#ov').innerHTML = `<div class="ov home"><div class="in"><header style="margin:0;gap:6px"><a class="ib" href="/app" aria-label="${L('NKStudio로', 'Back to NKStudio')}" title="${L('NKStudio로', 'Back to NKStudio')}">${ic('arrow-left')}</a><h2>${L('AI 뮤직', 'AI Music')}</h2><span class="grow"></span>${S.song ? btn('closeOv', 'x', L('닫기', 'Close')) : ''}</header>
      <section><h3>${L('새 곡', 'New song')}</h3><div class="newsong"><label>${L('제목', 'Title')}<input class="fld" id="nTitle" maxlength="80" autocomplete="off"></label><label>${L('조', 'Key')}<select class="fld" id="nKey">${C.MAJOR.map((k, i) => `<option value="${i}">${k}</option>`).join('')}${C.MINOR.map((k, i) => `<option value="${i}m">${k}</option>`).join('')}</select></label><label>${L('빠르기', 'Tempo')}<input class="fld" id="nBpm" type="number" min="40" max="240" value="120" inputmode="numeric"></label><label>${L('박자', 'Meter')}<select class="fld" id="nMeter">${Object.keys(C.METERS).map((m) => `<option>${m}</option>`).join('')}</select></label><div class="row"><button class="btn" data-new="">${L('빈 곡으로 시작', 'Start empty')}</button><button class="btn hot" data-new="1">${ic('sparkles')}${L('반주 깔고 시작', 'Start with backing')}</button></div></div></section>
      <section><h3>${L('내 곡', 'My songs')}</h3><div class="songs" id="songs"></div></section>
      <footer>${L('악기 소리', 'Sounds')}: Karoryfer, Versilian Studios (CC0) · ${L('악보', 'Score')}: VexFlow (MIT) · ${L('아이콘', 'Icons')}: Lucide (ISC)</footer></div></div>`;
    const box = $('#songs'), demo = `<div class="song"><button data-demo><b>퇴근하고 만나</b><span>${L('예시 곡', 'Sample song')}</span></button></div>`;
    box.innerHTML = demo;
    try {
      const r = await api('');
      if (!box.isConnected) return;
      box.innerHTML = r.songs.map((x) => `<div class="song"><button data-open="${esc(x.id)}"><b>${esc(x.title)}</b><span>${esc(when(x.updatedAt))}</span></button><button class="ib" data-delsong="${esc(x.id)}" data-t="${esc(x.title)}" aria-label="${esc(x.title)} ${L('지우기', 'delete')}" title="${L('지우기', 'Delete')}">${ic('trash-2')}</button></div>`).join('') + demo;
    } catch (e) {
      if (box.isConnected) box.insertAdjacentHTML('afterbegin', `<em class="err">${esc(errText(e))}</em>`);
    }
  }
  async function openId(id) {
    try {
      const r = await api('?id=' + encodeURIComponent(id));
      open(C.normalize(r.song.data), { id: r.song.id, version: r.song.version });
      history.replaceState(null, '', '?id=' + r.song.id);
      return true;
    } catch (e) {
      say(errText(e));
      return false;
    }
  }
  function openFresh(sg) {
    open(sg, {});
    history.replaceState(null, '', location.pathname);
    setDirty(true);
  }

  /* ── 위 조작대 ── */
  function shell() {
    document.body.innerHTML = `<div id="app"><header class="top">${btn('homeBtn', 'folder-open', L('내 곡', 'My songs'))}<h1><input id="title" maxlength="80" aria-label="${L('제목', 'Title')}" placeholder="${L('제목', 'Title')}" autocomplete="off"></h1>${btn('undo', 'undo-2', L('되돌리기', 'Undo'))}${btn('redo', 'redo-2', L('다시 하기', 'Redo'), 'hide-s')}<span class="grow"></span>
      <div class="tp">${btn('home', 'skip-back', L('처음으로', 'To start'), 'hide-s')}<button id="play"></button>${btn('rec', 'circle-dot', L('녹음', 'Record'))}${btn('loop', 'repeat', L('구간 반복', 'Loop section'))}${btn('met', 'timer', L('메트로놈', 'Metronome'), 'hide-s')}</div>
      <div class="lcd"><div><b id="pos">1.1</b><span>${L('마디.박', 'Bar.Beat')}</span></div><label><input id="bpm" inputmode="numeric" maxlength="3" aria-label="${L('빠르기', 'Tempo')}" autocomplete="off"><span>${L('빠르기', 'Tempo')}</span></label><button id="keyBtn"><b></b><span>${L('조', 'Key')}</span></button><div class="hide-s"><b id="meter"></b><span>${L('박자', 'Meter')}</span></div></div><span class="grow"></span>
      <button class="btn" id="jam" aria-label="${L('합주', 'Rehearsal')}">${ic('users')}<span class="hide-s">${L('합주', 'Rehearsal')}</span></button><button class="btn hot" id="aiBtn" aria-label="${L('자동 연주', 'Auto play')}">${ic('sparkles')}<span class="hide-s">${L('자동 연주', 'Auto play')}</span></button>${btn('saveBtn', 'save', L('저장', 'Save'), 'hide-s')}${btn('outBtn', 'share', L('내보내기', 'Export'), 'hide-s')}</header>
      <section id="tl" aria-label="${L('트랙', 'Tracks')}"><div id="grid"></div></section><section id="dock" aria-label="${L('편집', 'Editor')}"></section><aside id="ai" aria-label="${L('자동 연주', 'Auto play')}" hidden></aside></div><div id="ov"></div><div id="toast" role="status" hidden></div><div id="print" aria-hidden="true"></div>`;
    $('#grid').addEventListener('pointerdown', gridDown);
    tpUI();
  }
  function topUI() {
    $('#title').value = S.song.title;
    $('#bpm').value = S.song.bpm;
    $('#keyBtn b').textContent = C.keyName(S.song.key);
    $('#meter').textContent = S.song.meter;
    histUI();
  }
  function rgOp(k) {
    const r = RG();
    if (!r) return;
    if (S.pv) endPv();
    if (k === 'dup') {
      if (r.b + r.n * 2 > T()) return say(L('뒤에 자리가 없어요', 'No room after this region'));
      snap();
      const n = C.newReg(r.t, r.b + r.n, r.n, C.copyNotes(r.notes));
      S.song.regs.push(n);
      C.clearOver(S.song, n);
      selRg(n.id);
    } else if (k === 'cut') {
      const b = Math.round(P.pos / bar());
      if (b <= r.b || b >= r.b + r.n) return say(L('재생선을 조각 안에 놓아 주세요', 'Put the playhead inside the region'));
      snap();
      C.splitReg(S.song, r, b);
      makeVars();
    } else {
      snap();
      S.song.regs = S.song.regs.filter((x) => x !== r);
      S.rg = null;
      S.vars = [];
    }
    S.sel = null;
    drawAll();
  }

  /* ── 누르기 ── */
  const DO = {
    play: toggle, jplay: toggle, rec: record,
    home: () => seek(S.loop ? range()[0] : 0),
    loop: () => { S.loop = !S.loop; tpUI(); },
    met: () => { S.met = !S.met; tpUI(); },
    undo: () => travel(S.hist, S.redo),
    redo: () => travel(S.redo, S.hist),
    aiBtn: () => { if (S.panel && S.pv) endPv(); S.panel = !S.panel; drawPanel(); fit(); drawTL(); drawDock(); },
    closeAi: () => DO.aiBtn(),
    full: () => { S.full = !S.full; drawDock(); },
    jam: openJam, closeOv,
    saveBtn: () => save(),
    outBtn: (b) => outPop(b.getBoundingClientRect()),
    keyBtn: (b) => keyPop(b.getBoundingClientRect()),
    homeBtn: home,
    zoomIn: () => zoom(1.4), zoomOut: () => zoom(1 / 1.4),
    addSec: () => { snap(); C.sectAdd(S.song, NAMES.sects[2], 8); S.sec = S.song.sects.length - 1; fit(); drawAll(); $('#tl').scrollLeft = 1e6; },
    addT: pickType, addT2: pickType,
  };
  function zoom(k) {
    S.zoom = clamp(S.zoom * k, 0.4, 6);
    fit();
    drawTL();
  }
  function pickType() {
    $('#ov').innerHTML = `<div class="ov"><header><h2>${L('악기', 'Tracks')}</h2><span class="grow"></span>${btn('closeOv', 'x', L('닫기', 'Close'))}</header><div class="pick">${Object.keys(C.TYPES).map((t) => `<button data-type="${t}">${thumb(t)}<b>${TN[t]}</b><span>${TD[t]}</span></button>`).join('')}</div></div>`;
  }
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('button,[data-trk],.rg');
    if (!b || b.closest('#pop,#ask')) return;
    // 마우스로 누른 단추에 초점이 남으면 스페이스가 그 단추를 다시 누른다
    if (e.detail && b.tagName === 'BUTTON') b.blur();
    const d = b.dataset;
    if (DO[b.id]) return DO[b.id](b);
    if (d.demo != null) { if (await leaveOk()) openFresh(M.demo(NAMES)); return; }
    if (d.open) { if (await leaveOk()) openId(d.open); return; }
    if (d.new != null) {
      const key = $('#nKey').value, o = { title: $('#nTitle').value.trim(), bpm: clamp(Math.round(+$('#nBpm').value) || 120, 40, 240), key: { pc: parseInt(key, 10), m: key.endsWith('m') }, meter: $('#nMeter').value, fill: !!d.new, names: NAMES };
      if (await leaveOk()) openFresh(C.newSong(o));
      return;
    }
    if (d.delsong) {
      if (!(await ask({ title: L(`「${d.t}」을 지울까요?`, `Delete "${d.t}"?`), buttons: [{ label: L('취소', 'Cancel'), v: false }, { label: L('지우기', 'Delete'), v: true, cls: 'warn' }] }))) return;
      try {
        await api('', { action: 'delete', id: d.delsong });
        if (S.meta.id === d.delsong) { S.meta = {}; history.replaceState(null, '', location.pathname); setDirty(true); }
        b.closest('.song').remove();
      } catch (x) { say(errText(x)); }
      return;
    }
    if (!S.song) return;
    if (b.classList.contains('rg')) { if (d.rg !== S.rg) { selRg(d.rg); drawAll(); } return; }
    if (d.mute || d.solo) {
      const t = tk(d.mute || d.solo);
      if (d.mute) t.m = !t.m; else t.s = !t.s;
      if (eng) eng.mix(S.song.tracks);
      drawTL();
      if (S.jam) drawJam();
      return;
    }
    if (d.trk) { if (e.target.closest('input')) return; if (d.trk !== S.tr || !S.rg) { selTrk(d.trk); drawAll(); } return; }
    if (d.sec != null) {
      const i = +d.sec;
      if (!S.jam && i === S.sec && b.classList.contains('sect') && b.getAttribute('aria-pressed') === 'true') return secPop(i, b.getBoundingClientRect());
      if (S.pv) endPv();
      S.sec = i;
      seek(secs()[i].s * bar());
      if (S.jam) return drawJam();
      const r = S.song.regs.find((x) => x.t === S.tr && x.b < secs()[i].s + secs()[i].b && x.b + x.n > secs()[i].s);
      S.rg = r ? r.id : null;
      S.sel = null;
      makeVars();
      return drawAll();
    }
    if (d.chd != null) return chordPop(+d.chd, b.getBoundingClientRect());
    if (d.tab) { S.tab = d.tab; if (!hasRoll()) S.kb = false; return drawDock(); }
    if (d.tool) { S.tool = d.tool; return drawDock(); }
    if (d.len) { S.len = +d.len; S.cur = Math.floor(S.cur / S.len) * S.len; return drawDock(); }
    if (d.oct) { S.oct = clamp(S.oct + +d.oct, -1, 2); return drawDock(); }
    if (d.kb != null) {
      S.kb = !S.kb;
      S.sel = null;
      drawDock();
      if (S.kb) { $('#roll').focus(); say(L('A S D F로 찍고 스페이스로 넘겨요', 'A S D F to enter, Space to skip')); }
      return;
    }
    if (d.rgop) return rgOp(d.rgop);
    if (d.fill != null) return putNew(true);
    if (d.blank != null) return putNew(false);
    if (d.pv != null) { if (S.pv && S.pv.i === +d.pv) return endPv(); return preview(+d.pv); }
    if (d.use != null) return useVar(+d.use);
    if (d.q != null) {
      if (S.pv) endPv();
      makeVars();
      drawPanel();
      if (d.q !== '') preview(+d.q);
      return;
    }
    if (d.type) {
      snap();
      const same = S.song.tracks.filter((x) => x.type === d.type).length;
      const t = C.newTrack(d.type, TN[d.type] + (same ? ' ' + (same + 1) : ''), { vol: 0.7 });
      S.song.tracks.push(t);
      S.tab = 'play';
      $('#ov').innerHTML = '';
      selTrk(t.id);
      drawAll();
      $('#tl').scrollTop = 1e6;
      return;
    }
    if (d.trkmv) {
      const ts = S.song.tracks, i = ts.indexOf(TK()), j = i + +d.trkmv;
      if (j < 0 || j >= ts.length) return;
      snap();
      [ts[i], ts[j]] = [ts[j], ts[i]];
      return drawTL();
    }
    if (d.trkdel != null) {
      if (S.song.tracks.length < 2) return say(L('마지막 트랙이에요', 'This is the last track'));
      if (P.on) stopP();
      snap();
      S.song.regs = S.song.regs.filter((r) => r.t !== S.tr);
      S.song.tracks = S.song.tracks.filter((t) => t.id !== S.tr);
      settle();
      selTrk(S.tr);
      return drawAll();
    }
    if (d.jp) { S.jp = d.jp; return drawJam(); }
    if (d.tp) { S.tp = clamp(S.tp + +d.tp, -6, 6); return drawJam(); }
  });
  document.addEventListener('pointerdown', (e) => {
    const p = $('#pop');
    if (!p || p.contains(e.target)) return;
    if (p._close) p._close();
    closePop();
  }, true);

  /* ── 쓰기 ── */
  // 이름은 쓰는 동안 글자만 바꾼다(다시 그리면 다음에 누른 단추가 사라진다)
  function nameUI() {
    const t = TK(), e = $(`.hd[data-trk="${t.id}"] .t`), w = $('.who');
    if (e) e.textContent = t.name;
    if (w) w.lastChild.textContent = t.name;
    S.song.regs.forEach((x) => { const n = x.t === t.id && $(`[data-rg="${x.id}"] .nm`); if (n) n.textContent = t.name; });
  }
  document.addEventListener('input', (e) => {
    const el = e.target, d = el.dataset;
    if (!S.song || el.closest('#pop')) return;
    if (el.id === 'title') { snapOnce(el); S.song.title = el.value; return; }
    if (d.vol || d.k || d.name != null) {
      snapOnce(el);
      const t = d.vol ? tk(d.vol) : TK();
      if (d.name != null) { t.name = el.value; nameUI(); }
      else {
        t[d.vol ? 'vol' : d.k] = +el.value;
        if (d.k) $('#o-' + d.k).textContent = Math.round(el.value * 100);
        if (eng) eng.mix(S.song.tracks);
      }
      return;
    }
    if (d.velo != null) {
      const r = RG(), n = r && r.notes[S.sel];
      if (!n) return;
      snapOnce(el);
      n.v = +el.value;
      const x = $(`.n[data-i="${S.sel}"]`);
      if (x) x.style.opacity = 0.5 + 0.5 * n.v;
      return;
    }
    if (d.ly != null) {
      snapOnce(el);
      const k = C.putLyric(barNotes(RG(), +d.ly), el.value);
      el.nextElementSibling.textContent = k > 0 ? L(`글자가 ${k}개 많아요`, `${k} too many syllables`) : k < 0 && el.value.trim() ? L(`음표가 ${-k}개 남아요`, `${-k} notes left`) : '';
    }
  });
  document.addEventListener('change', (e) => {
    const el = e.target, d = el.dataset;
    if (!S.song || el.closest('#pop')) return;
    S.ed = null;
    if (el.id === 'bpm') {
      const v = clamp(Math.round(+el.value) || S.song.bpm, 40, 240);
      if (v !== S.song.bpm) { snap(); S.song.bpm = v; }
      el.value = v;
    }
    if (d.ly != null && RG()) refreshReg(RG());
    if (d.name != null && !el.value.trim()) { el.value = TK().name = TN[TK().type]; nameUI(); }
    if (d.k === 'vol') $(`[data-vol="${S.tr}"]`).value = el.value;
    if (d.vol === S.tr && $('#k-vol')) { $('#k-vol').value = el.value; $('#o-vol').textContent = Math.round(el.value * 100); }
  });

  /* ── 자판 ── */
  const heldKeys = {};
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if ($('#pop')) return closePop();
      if ($('#ov').firstChild) return closeOv();
    }
    if (!S.song || $('#ask')) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.code === 'KeyS') { e.preventDefault(); if (document.activeElement) document.activeElement.blur(); return void save(); }
    const typing = e.target.matches('input:not([type=range]),select,textarea');
    if (typing && e.key === 'Enter' && !e.isComposing) {
      if (e.target.dataset.ly != null) { const n = $(`[data-ly="${+e.target.dataset.ly + 1}"]`); if (n) { n.focus(); n.select(); } else e.target.blur(); } else if (!e.target.closest('#pop,.ov')) e.target.blur();
      return;
    }
    if (typing) return;
    if (mod && e.code === 'KeyZ') { e.preventDefault(); return e.shiftKey ? DO.redo() : DO.undo(); }
    if (mod && e.code === 'KeyY') { e.preventDefault(); return DO.redo(); }
    if (mod || e.altKey) return;
    const over = $('#ov').firstChild;
    const onButton = e.target.closest('button,a');
    if (over && !S.jam) return;
    if (e.code === 'Space' && !(S.kb && $('#roll')) && !onButton) { e.preventDefault(); return toggle(); }
    if (over || e.target.matches('input')) return;
    const r = RG(), t = TK(), roll = $('#roll'), i = CODES.indexOf(e.code), n = r && S.sel != null ? r.notes[S.sel] : null;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (n && roll) { e.preventDefault(); snap(); r.notes.splice(S.sel, 1); S.sel = null; return edited(); }
      if (e.key === 'Delete' && r && !S.kb) { e.preventDefault(); return rgOp('del'); }
      return;
    }
    if (S.kb && roll && r && !S.pv) {
      const N = r.n * bar();
      if (e.code === 'Space' || e.key === 'ArrowRight') { e.preventDefault(); S.cur = Math.min(N - S.len, S.cur + S.len); return drawRoll(); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); S.cur = Math.max(0, S.cur - S.len); return drawRoll(); }
      if (i >= 0 && !e.repeat) {
        const p = t.type === 'drums' ? KD[i % KD.length] : (t.type === 'bass' ? 36 : t.type === 'guitar' ? 52 : 60) + i;
        snap();
        r.notes.push({ p, s: S.cur, d: Math.min(t.type === 'drums' ? 2 : S.len, N - S.cur), v: 0.8, l: '' });
        S.cur = (S.cur + S.len) % N;
        beep(t, p);
        edited();
        roll.scrollLeft = Math.max(0, KW + S.cur * CW - roll.clientWidth * 0.7);
      }
      return;
    }
    if (n && roll && !S.pv && /^Arrow/.test(e.key)) {
      e.preventDefault();
      const N = r.n * bar(), o = { s: n.s, p: n.p };
      let s = n.s, p = n.p;
      if (e.key === 'ArrowLeft') s = Math.max(0, s - S.len);
      if (e.key === 'ArrowRight') s = Math.min(Math.max(0, N - n.d), s + S.len);
      const dir = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
      if (dir) p = t.type === 'drums' ? C.DRUMS[clamp(C.DRUMS.indexOf(p) - dir, 0, C.DRUMS.length - 1)] : clamp(p + dir * (e.shiftKey ? 12 : 1), 0, 127);
      if (s === o.s && p === o.p) return;
      snap();
      n.s = s;
      n.p = p;
      if (p !== o.p) beep(t, p);
      return edited();
    }
    if (i >= 0 && !e.repeat && S.tab === 'play' && t && !heldKeys[e.code]) {
      const p = t.type === 'drums' ? KD[i % KD.length] : { bass: 28, guitar: 52, vocal: 60 + S.oct * 12 }[t.type] + i || 48 + S.oct * 12 + (innerWidth < 600 ? 12 : 0) + i;
      const el = $(`[data-key="${p}"],[data-hit="${p}"]`);
      heldKeys[e.code] = { on: noteOn(t, p), el };
      if (el) el.classList.add('hit');
    }
  });
  document.addEventListener('keyup', (e) => {
    const h = heldKeys[e.code];
    if (!h) return;
    delete heldKeys[e.code];
    noteOff(h.on);
    if (h.el) h.el.classList.remove('hit');
  });
  addEventListener('blur', () => Object.keys(heldKeys).forEach((k) => { noteOff(heldKeys[k].on); delete heldKeys[k]; }));
  addEventListener('beforeunload', (e) => { if (S.song && S.dirty) { e.preventDefault(); e.returnValue = ''; } });
  let rz, lw = innerWidth, lh = innerHeight;
  addEventListener('resize', () => {
    // 휴대폰 주소창·자판이 들고 나는 작은 높이 변화에는 다시 그리지 않는다
    if (innerWidth === lw && (coarse.matches || Math.abs(innerHeight - lh) < 60)) return;
    lw = innerWidth;
    lh = innerHeight;
    clearTimeout(rz);
    rz = setTimeout(() => {
      if (!S.song) return;
      closePop();
      fit();
      if (S.jam) drawJam(); else drawAll();
    }, 150);
  });

  /* ── 시작 ── */
  function boot() {
    document.documentElement.lang = en ? 'en' : 'ko';
    document.title = L('AI 뮤직', 'AI Music') + ' · NKStudio';
    if (!NK.auth.isAuthed()) {
      location.replace('/app?returnTo=' + encodeURIComponent('/ai-music.html' + location.search));
      return;
    }
    if (!NK.auth.isMaster()) {
      document.body.innerHTML = `<div class="gate"><b>${L('아직 준비 중인 화면이에요', 'This page is not open yet')}</b><a class="btn hot" href="/app">${L('NKStudio로', 'Back to NKStudio')}</a></div>`;
      return;
    }
    shell();
    // 연주 화면 그림을 미리 받아 둔다(처음 열 때 빈 판이 보이지 않게)
    ['guitar', 'bass', 'drums'].forEach((n) => { new Image().src = `images/music/${n}.jpg`; });
    const id = new URLSearchParams(location.search).get('id');
    (id ? openId(id) : Promise.resolve(false)).then((ok) => { if (!ok) home(); });
    if (document.fonts) document.fonts.ready.then(() => { if (S.song && !$('#ov').firstChild) drawScore(); });
  }
  boot();
})();
