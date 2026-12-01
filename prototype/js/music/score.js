// 뮤직 작곡 화면의 악보. 음표 자료를 VexFlow(MIT)로 그린다. 한 줄(시스템)마다 SVG 하나.
;(function (root) {
  const NK = root.NK;
  const C = NK.music.core;
  const TEXT = '"Noto Sans KR", sans-serif';
  const DUR = { 16: ['w', 0], 12: ['h', 1], 8: ['h', 0], 6: ['q', 1], 4: ['q', 0], 3: ['8', 1], 2: ['8', 0], 1: ['16', 0] };
  const SIZES = [16, 12, 8, 6, 4, 3, 2, 1];
  const DRUM = { 36: 'f/4', 41: 'a/4', 38: 'c/5', 45: 'd/5', 48: 'e/5', 51: 'f/5/x2', 42: 'g/5/x2', 46: 'g/5/x2', 49: 'a/5/x2' };
  const DRUM_ORDER = [36, 41, 38, 45, 48, 51, 42, 46, 49];
  const FLATS = ['c', 'db', 'd', 'eb', 'e', 'f', 'gb', 'g', 'ab', 'a', 'bb', 'b'];
  const SHARPS = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
  const LETTER = { c: 0, d: 1, e: 2, f: 3, g: 4, a: 5, b: 6 };

  // 박이 보이도록 길이를 나눈다(나뉜 조각은 붙임줄로 잇는다)
  function fits(meter, b, x) {
    if (b + x > meter.bar) return false;
    if (meter.beat === 6) {
      if (x === 12) return b === 0;
      const h = b % 6;
      if (x > 6 || h + x > 6) return false;
      return x === 6 ? h === 0 : x === 4 ? h === 0 || h === 2 : x === 3 ? h % 2 === 0 : x === 2 ? h % 2 === 0 : true;
    }
    switch (x) {
      case 16: return b === 0;
      case 12: return b === 0 || (meter.bar === 16 && b === 4);
      case 8: return b === 0 || b === 4 || b === 8;
      case 6: return b % 4 === 0 || b % 8 === 2;
      case 4: return b % 4 === 0 || b % 8 === 2 || meter.bar === 12 && b % 4 === 2;
      case 3: return b % 4 < 2;
      case 2: return b % 4 < 3;
      default: return true;
    }
  }
  function split(meter, s, e) {
    const out = [];
    while (s < e) {
      const b = s % meter.bar;
      const d = SIZES.find((x) => x <= e - s && fits(meter, b, x));
      out.push([s, d]);
      s += d;
    }
    return out;
  }
  function eventsOf(meter, notes, steps) {
    const by = {};
    notes.forEach((n) => { if (n.s < steps) (by[n.s] = by[n.s] || []).push(n); });
    const ss = Object.keys(by).map(Number).sort((a, b) => a - b);
    const ev = [];
    let t = 0;
    const rest = (a, z) => {
      while (a < z) {
        const bar = Math.floor(a / meter.bar) * meter.bar;
        if (a === bar && z >= bar + meter.bar) { ev.push({ s: a, d: meter.bar, rest: true, full: true }); a += meter.bar; continue; }
        const end = Math.min(z, bar + meter.bar);
        split(meter, a, end).forEach(([s, d]) => ev.push({ s, d, rest: true }));
        a = end;
      }
    };
    ss.forEach((s, i) => {
      if (s > t) rest(t, s);
      const e = Math.min(steps, i + 1 < ss.length ? ss[i + 1] : steps, s + Math.max(...by[s].map((n) => n.d)));
      const parts = split(meter, s, e);
      parts.forEach(([a, d], k) => ev.push({ s: a, d, ns: by[s], l: k ? '' : (by[s].find((n) => n.l) || {}).l || '', tie: k < parts.length - 1 }));
      t = e;
    });
    if (t < steps) rest(t, steps);
    return ev;
  }

  function draw(el, o) {
    const V = root.Vex.Flow;
    const meter = C.METERS[o.meter] || C.METERS['4/4'];
    const drum = o.type === 'drums', tp = drum ? 0 : o.tp || 0;
    const key = { pc: C.mod(o.key.pc + (o.tp || 0)), m: o.key.m };
    const keySpec = C.keyName(key), flat = C.keyFlat(key);
    const sixSharp = keySpec === 'F#' || keySpec === 'D#m';
    const steps = o.bars * meter.bar;
    const shift = tp + (o.type === 'bass' || o.type === 'guitar' ? 12 : 0);
    const spell = (p) => {
      if (drum) return DRUM[p] || 'c/5';
      const q = p + shift, pc = C.mod(q);
      const name = sixSharp && pc === 5 ? 'e#' : (flat ? FLATS : SHARPS)[pc];
      return name + '/' + (Math.floor(q / 12) - 1);
    };
    const lineOf = (p) => { const k = spell(p).split('/'); return LETTER[k[0][0]] + 7 * +k[1]; };
    const wide = o.type === 'keys' || o.type === 'synth';
    const low = wide ? o.notes.filter((n) => n.p < 57) : [];
    const staves = low.length
      ? [{ clef: 'treble', ns: o.notes.filter((n) => n.p >= 57) }, { clef: 'bass', ns: low }]
      : [{ clef: drum ? 'percussion' : o.type === 'bass' ? 'bass' : 'treble', ns: o.notes }];
    staves.forEach((s) => { s.ev = eventsOf(meter, s.ns, steps); });

    const barsEv = (s, b) => s.ev.filter((e) => Math.floor(e.s / meter.bar) === b);
    let dense = 1;
    staves.forEach((s) => { for (let b = 0; b < o.bars; b++) dense = Math.max(dense, barsEv(s, b).length); });
    const big = o.big || 13;
    const minW = Math.max(110, dense * Math.max(19, o.type === 'vocal' ? big + 7 : 0) + 30);
    const avail = o.width || Math.max(280, el.clientWidth - 26);
    const headW = drum ? 50 : 58 + Math.abs(new V.KeySignature(keySpec).accList ? new V.KeySignature(keySpec).accList.length : 4) * 11;
    let per = Math.max(1, Math.min(o.maxPer || 4, Math.floor((avail - headW - 30) / minW)));
    if (per === 3) per = 2;
    const W = Math.max(Math.min(avail, o.maxW || 1400), headW + 30 + per * minW);
    el.textContent = '';
    const prev = staves.map(() => null);
    const marks = o.marks || {};

    for (let row = 0; row * per < o.bars; row++) {
      const first = row * per, last = Math.min(o.bars, first + per);
      const time = row === 0;
      const head = headW + (time ? 26 : 0);
      const bw = (W - 8 - head) / per;
      // 이 줄에서 가장 높은·낮은 음에 맞춰 위아래를 비운다
      const pads = staves.map((s) => {
        const ns = s.ns.filter((n) => n.s >= first * meter.bar && n.s < last * meter.bar);
        if (drum) return [40, 14];
        const [hi, lo] = s.clef === 'bass' ? [26, 18] : [38, 30];
        const ls = ns.map((n) => lineOf(n.p));
        return [Math.max(20, ...ls.map((l) => (l - hi) * 5 + 12)), Math.max(12, ...ls.map((l) => (lo - l) * 5 + 10))];
      });
      const anyMark = Object.keys(marks).some((b) => +b >= first && +b < last);
      // 넉넉히 띄워 그린 뒤, 실제로 그려진 음표에 맞춰 글자를 놓고 남는 곳을 자른다
      const tops = [], texts = [];
      let y = 160;
      staves.forEach((s, i) => { tops.push(y); y += 40 + pads[i][1] + (staves[i + 1] ? pads[i + 1][0] : 0); });
      const lyric = o.lyrics !== false && staves[0].ev.some((e) => e.l);
      let hi = tops[0] - 14, lo = tops[tops.length - 1] + 54;
      const box = document.createElement('div');
      box.className = 'sys';
      el.append(box);
      const r = new V.Renderer(box, V.Renderer.Backends.SVG);
      r.resize(W, y + 160);
      const x = r.getContext();
      const svg = box.firstChild;

      for (let b = first; b < last; b++) {
        const ci = b - first;
        const xx = ci ? 4 + head + ci * bw : 4;
        const svs = staves.map((s, i) => {
          const sv = new V.Stave(xx, tops[i] - 40, ci ? bw : bw + head);
          if (!ci) {
            sv.addClef(s.clef);
            if (!drum) sv.addKeySignature(keySpec);
            if (time) sv.addTimeSignature(o.meter);
          }
          if (b === o.bars - 1) sv.setEndBarType(V.Barline.type.END);
          sv.setContext(x).draw();
          return sv;
        });
        if (staves.length > 1) {
          const T = V.StaveConnector.type;
          if (!ci) [T.BRACE, T.SINGLE_LEFT].forEach((t) => new V.StaveConnector(svs[0], svs[1]).setType(t).setContext(x).draw());
          new V.StaveConnector(svs[0], svs[1]).setType(b === o.bars - 1 ? T.BOLD_DOUBLE_RIGHT : T.SINGLE_RIGHT).setContext(x).draw();
        }
        const nx0 = Math.max(...svs.map((sv) => sv.getNoteStartX()));
        svs.forEach((sv) => sv.setNoteStartX(nx0));
        const voices = staves.map((s) => {
          const es = barsEv(s, b);
          const vn = es.map((e) => {
            const [du, dt] = e.full ? ['w', 0] : DUR[e.d];
            let ps = [];
            if (!e.rest) {
              ps = [...new Set(e.ns.map((n) => n.p))].sort((p, q) => (drum ? DRUM_ORDER.indexOf(p) - DRUM_ORDER.indexOf(q) : p - q));
              const seen = {};
              ps = ps.filter((p) => (seen[spell(p)] ? false : (seen[spell(p)] = true)));
            }
            const v = new V.StaveNote({
              clef: s.clef === 'bass' ? 'bass' : 'treble',
              keys: e.rest ? [s.clef === 'bass' ? 'd/3' : 'b/4'] : ps.map(spell),
              duration: du + (dt ? 'd' : '') + (e.rest ? 'r' : ''),
              align_center: !!e.full,
              ...(drum && !e.rest ? { stem_direction: 1 } : { auto_stem: true }),
            });
            if (dt) V.Dot.buildAndAttach([v], { all: true });
            if (drum && !e.rest && ps.includes(46)) v.addModifier(new V.Articulation('ah').setPosition(V.Modifier.Position.ABOVE), ps.indexOf(46));
            e.v = v;
            return v;
          });
          const vo = new V.Voice({ num_beats: meter.num, beat_value: meter.den }).setStrict(false).addTickables(vn);
          if (!drum) V.Accidental.applyAccidentals([vo], keySpec);
          const beams = V.Beam.generateBeams(vn, {
            groups: [meter.beat === 6 ? new V.Fraction(3, 8) : new V.Fraction(1, 4)],
            ...(drum ? { stem_direction: 1, maintain_stem_directions: true } : {}),
          });
          return { vo, es, beams };
        });
        const fm = new V.Formatter();
        voices.forEach((v) => fm.joinVoices([v.vo]));
        fm.format(voices.map((v) => v.vo), Math.max(40, xx + (ci ? bw : bw + head) - nx0 - 16));
        voices.forEach((v, i) => {
          v.vo.draw(x, svs[i]);
          v.beams.forEach((z) => z.setContext(x).draw());
          v.es.forEach((e) => {
            if (!e.rest) {
              const ys = e.v.getYs(), gap = e.tie ? 12 : 7;
              if (e.v.getDuration() !== 'w') { const st = e.v.getStemExtents(); ys.push(st.topY, st.baseY); }
              hi = Math.min(hi, Math.min(...ys) - gap - (drum && e.ns.some((n) => n.p === 46) ? 12 : 0));
              lo = Math.max(lo, Math.max(...ys) + gap);
            }
            const p = prev[i];
            if (p && !e.rest) {
              const idx = e.v.getKeys().map((_, k) => k);
              if (p.row === row) new V.StaveTie({ first_note: p.v, last_note: e.v, first_indices: idx, last_indices: idx }).setContext(x).draw();
              else new V.StaveTie({ last_note: e.v, first_indices: idx, last_indices: idx }).setContext(x).draw();
            }
            prev[i] = e.tie ? { v: e.v, row } : null;
            if (e.tie && e === v.es[v.es.length - 1] && b === last - 1) {
              const idx = e.v.getKeys().map((_, k) => k);
              new V.StaveTie({ first_note: e.v, first_indices: idx, last_indices: idx }).setContext(x).draw();
            }
          });
        });
        // 구간 이름, 코드, 가사
        const left = ci ? xx + 4 : nx0 - 4;
        if (marks[b]) texts.push(() => {
          const top = hi - (o.chords ? 42 : 24);
          x.setFont(TEXT, 13, 'bold');
          const w = x.measureText(marks[b]).width;
          x.setFillStyle('#191919');
          x.fillText(marks[b], left + 7, top + 16);
          const rc = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
          Object.entries({ x: left, y: top + 1.5, width: w + 14, height: 20, rx: 4, fill: 'none', stroke: '#191919', 'stroke-width': 1.2 }).forEach(([k, v]) => rc.setAttribute(k, v));
          svg.append(rc);
        });
        if (o.chords && o.chords[b]) texts.push(() => {
          x.setFont('"Space Grotesk", Arial, sans-serif', 14, 'bold');
          C.moveChord(o.chords[b], o.tp || 0, key).split(' ').forEach((t, k) => {
            let cx = left;
            if (k) {
              const hit = voices[0].es.find((e) => e.s % meter.bar === meter.half && !e.full);
              cx = hit ? hit.v.getAbsoluteX() - 2 : nx0 + (xx + (ci ? bw : bw + head) - nx0) * (meter.half / meter.bar);
            }
            x.fillText(t, cx, hi - 5);
          });
        });
        if (lyric) texts.push(() => {
          x.setFont(TEXT, big, '500');
          voices[0].es.forEach((e) => { if (e.l) x.fillText(e.l, e.v.getAbsoluteX() + 5 - x.measureText(e.l).width / 2, lo + big - 2); });
        });
      }
      x.save();
      texts.forEach((f) => f());
      x.restore();
      const top = hi - (o.chords ? 20 : 2) - (anyMark ? 24 : 0), H = lo + (lyric ? big + 6 : 4) - top;
      svg.setAttribute('viewBox', `0 ${top} ${W} ${H}`);
      if (o.fluid) { svg.removeAttribute('width'); svg.removeAttribute('height'); svg.style.width = '100%'; svg.style.height = 'auto'; }
      else { svg.setAttribute('height', H); svg.style.height = H + 'px'; }
    }
  }

  NK.music.score = { draw };
})(typeof window !== 'undefined' ? window : globalThis);
