// 뮤직 작곡 화면의 소리. 실제 악기 녹음(/sounds/music/*.pack, CC0)을 높이·세기에 맞춰 골라 낸다.
// ctx 를 받아 만들므로 OfflineAudioContext 로도 쓸 수 있다.
;(function (root) {
  const music = root.NK.music;
  const VER = 1;
  const PACK = { guitar: 'guitar', keys: 'piano', bass: 'bass', drums: 'drums' };
  const DECODE_RATE = 32000;
  const LEVEL = { guitar: 0.9, keys: 0.85, bass: 1.2, drums: 0.85, vocal: 0.28, synth: 0.075 };
  const RELEASE = { guitar: 0.12, keys: 0.22, bass: 0.09 };
  const CHOKE = { 42: 46, 46: 46 };
  const loading = {};

  // 꾸러미를 받아 푼다. 한 번 푼 것은 다시 쓰고, 실패하면 다음에 다시 받는다.
  function load(type) {
    const name = PACK[type];
    if (!name) return Promise.resolve(null);
    if (!loading[name]) {
      loading[name] = (async () => {
        const res = await fetch(`/sounds/music/${name}.pack?v=${VER}`);
        if (!res.ok) throw new Error('sound ' + res.status);
        const ab = await res.arrayBuffer();
        const n = new DataView(ab).getUint32(0, true);
        const head = JSON.parse(new TextDecoder().decode(new Uint8Array(ab, 4, n)));
        const off = new OfflineAudioContext(1, 1, DECODE_RATE);
        const layers = [];
        await Promise.all(head.samples.map(async (s) => {
          const buf = await off.decodeAudioData(ab.slice(4 + n + s.at, 4 + n + s.at + s.len));
          // mp3 앞의 빈 소리를 건너뛰어 박자를 맞춘다
          const x = buf.getChannelData(0);
          let at = 0;
          while (at < x.length && at < DECODE_RATE * 0.1 && Math.abs(x[at]) < 0.004) at++;
          (layers[s.v] || (layers[s.v] = [])).push({ p: s.p, tune: s.tune || 0, rr: s.rr, buf, at: Math.max(0, at / DECODE_RATE - 0.001) });
        }));
        return layers;
      })();
      loading[name].then((l) => { ready[name] = l; }, () => { delete loading[name]; });
    }
    return loading[name];
  }
  const ready = {};

  function createEngine(ctx) {
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.16;
    const master = ctx.createGain();
    master.gain.value = 0.8;
    master.connect(comp);
    // 소리가 겹쳐도 깨지지 않게 마지막에 한 번 더 누른다
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -5; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.001; lim.release.value = 0.1;
    comp.connect(lim);
    lim.connect(ctx.destination);
    const verb = ctx.createConvolver();
    const L = Math.floor(ctx.sampleRate * 1.7);
    const ir = ctx.createBuffer(2, L, ctx.sampleRate);
    for (let q = 0; q < 2; q++) {
      const x = ir.getChannelData(q);
      let lp = 0;
      for (let i = 0; i < L; i++) { lp += (Math.random() * 2 - 1 - lp) * (0.75 - 0.55 * (i / L)); x[i] = lp * (1 - i / L) ** 3; }
    }
    verb.buffer = ir;
    const wet = ctx.createGain();
    wet.gain.value = 0.9;
    verb.connect(wet);
    wet.connect(master);

    const buses = new Map();
    const live = new Set();
    const rr = {};
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) curve[i] = Math.tanh((i / 511.5 - 1) * 2.2) / Math.tanh(2.2);

    function bus(t) {
      let b = buses.get(t.id);
      if (b) return b;
      b = { in: ctx.createGain(), f: ctx.createBiquadFilter(), g: ctx.createGain(), p: ctx.createStereoPanner(), r: ctx.createGain() };
      b.f.type = 'lowpass';
      if (t.type === 'guitar') {
        // 앰프 흉내: 살짝 찌그러뜨리고 스피커처럼 위아래를 깎는다
        const sh = ctx.createWaveShaper(), hp = ctx.createBiquadFilter(), lp = ctx.createBiquadFilter(), post = ctx.createGain();
        b.in.gain.value = 0.85;
        sh.curve = curve; sh.oversample = '2x';
        hp.type = 'highpass'; hp.frequency.value = 90;
        lp.type = 'lowpass'; lp.frequency.value = 5200;
        post.gain.value = 0.62;
        b.in.connect(sh); sh.connect(hp); hp.connect(lp); lp.connect(post); post.connect(b.f);
      } else b.in.connect(b.f);
      b.f.connect(b.g); b.g.connect(b.p); b.p.connect(master); b.p.connect(b.r); b.r.connect(verb);
      buses.set(t.id, b);
      return b;
    }
    // 음량·좌우·울림·밝기·음소거를 한꺼번에 맞춘다
    function mix(tracks) {
      const solo = tracks.some((x) => x.s);
      const now = ctx.currentTime;
      tracks.forEach((t) => {
        const b = bus(t);
        b.g.gain.setTargetAtTime((solo ? t.s : !t.m) ? t.vol : 0, now, 0.012);
        b.p.pan.setTargetAtTime(t.pan, now, 0.012);
        b.r.gain.setTargetAtTime(t.rev, now, 0.012);
        b.f.frequency.setTargetAtTime(Math.min(ctx.sampleRate * 0.48, 500 * 2 ** (t.tone * 5.3)), now, 0.012);
      });
      buses.forEach((b, id) => {
        if (tracks.some((t) => t.id === id)) return;
        b.p.disconnect(); b.r.disconnect();
        buses.delete(id);
      });
    }
    const keep = (v) => { live.add(v); v.node.onended = () => live.delete(v); return v; };
    function release(v, at, rel) {
      if (!v || v.ended) return;
      v.ended = true;
      const t = Math.max(at == null ? ctx.currentTime : at, v.start + 0.02);
      const g = v.gain.gain;
      if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(t); else { g.cancelScheduledValues(t); g.setValueAtTime(v.level, t); }
      g.setTargetAtTime(0, t, (rel || v.rel) / 3);
      try { v.node.stop(t + (rel || v.rel) * 2 + 0.05); } catch (e) { /* 이미 멈춤 */ }
      (v.more || []).forEach((n) => { try { n.stop(t + (rel || v.rel) * 2 + 0.05); } catch (e) { /* 이미 멈춤 */ } });
    }

    function sample(t, p, at, d, v) {
      const layers = ready[PACK[t.type]];
      if (!layers) return null;
      const list = layers[Math.min(layers.length - 1, Math.floor(v * layers.length))];
      const drums = t.type === 'drums';
      let best = 99;
      list.forEach((s) => { const k = Math.abs(s.p - p); if (k < best) best = k; });
      if (drums && best) return null;
      const near = list.filter((s) => Math.abs(s.p - p) === best);
      const pick0 = near[0].p;
      const same = near.filter((s) => s.p === pick0);
      const key = t.type + pick0;
      rr[key] = ((rr[key] || 0) + 1) % same.length;
      const s = same[rr[key]];
      const node = ctx.createBufferSource(), gain = ctx.createGain();
      node.buffer = s.buf;
      if (!drums) node.playbackRate.value = 2 ** ((p - s.p - s.tune) / 12);
      const level = LEVEL[t.type] * (0.25 + 0.75 * v * v);
      gain.gain.setValueAtTime(level, at);
      node.connect(gain);
      gain.connect(bus(t).in);
      node.start(at, s.at);
      const voice = keep({ node, gain, level, start: at, rel: RELEASE[t.type] || 0.1, id: t.id, p });
      if (drums) {
        if (CHOKE[p]) live.forEach((o) => { if (o !== voice && o.id === t.id && CHOKE[o.p] && o.start < at) release(o, at, 0.06); });
        voice.drum = true;
      } else if (d != null) release(voice, at + d);
      return voice;
    }
    // 보컬은 목소리가 아니라 멜로디를 알려 주는 안내음, 패드는 전자음
    function synth(t, p, at, d, v) {
      const hz = 440 * 2 ** ((p - 69) / 12), vocal = t.type === 'vocal';
      const gain = ctx.createGain(), node = ctx.createOscillator();
      const level = LEVEL[t.type] * (0.3 + 0.7 * v), atk = vocal ? 0.045 : 0.2;
      node.type = 'sawtooth';
      node.frequency.value = hz;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(level, at + atk);
      const more = [];
      if (vocal) {
        // 목 울림을 닮은 띠 셋("아")
        [[780, 6, 1], [1180, 7, 0.7], [2700, 9, 0.25]].forEach(([f, q, a]) => {
          const bp = ctx.createBiquadFilter(), ag = ctx.createGain();
          bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q; ag.gain.value = a * 2.4;
          node.connect(bp); bp.connect(ag); ag.connect(gain);
        });
        const lo = ctx.createBiquadFilter(), lg = ctx.createGain();
        lo.type = 'lowpass'; lo.frequency.value = Math.max(700, hz * 1.6); lg.gain.value = 0.8;
        node.connect(lo); lo.connect(lg); lg.connect(gain);
        const vib = ctx.createOscillator(), vg = ctx.createGain();
        vib.frequency.value = 5.3;
        vg.gain.setValueAtTime(0, at + 0.15);
        vg.gain.linearRampToValueAtTime(hz * 0.007, at + 0.5);
        vib.connect(vg); vg.connect(node.frequency);
        vib.start(at);
        more.push(vib);
      } else {
        const f = ctx.createBiquadFilter(), o2 = ctx.createOscillator();
        f.type = 'lowpass'; f.frequency.value = 1400; f.Q.value = 0.8;
        o2.type = 'sawtooth'; o2.frequency.value = hz; o2.detune.value = 9; node.detune.value = -9;
        node.connect(f); o2.connect(f); f.connect(gain);
        o2.start(at);
        more.push(o2);
      }
      gain.connect(bus(t).in);
      node.start(at);
      const voice = keep({ node, gain, level, start: at, rel: vocal ? 0.1 : 0.35, id: t.id, p, more });
      if (d != null) release(voice, at + Math.max(d, 0.06));
      return voice;
    }
    // 소리 하나. d 를 주지 않으면 release 할 때까지 울린다.
    function play(t, p, at, d, v) {
      const when = Math.max(at, ctx.currentTime);
      return PACK[t.type] ? sample(t, p, when, d, v == null ? 0.8 : v) : synth(t, p, when, d, v == null ? 0.8 : v);
    }
    function click(at, strong) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = strong ? 1600 : 1100;
      g.gain.setValueAtTime(0.28, at);
      g.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
      o.connect(g); g.connect(comp);
      o.start(at); o.stop(at + 0.06);
      keep({ node: o, gain: g, level: 0.28, start: at, rel: 0.02, p: -1 });
    }
    // 예약된 소리까지 모두 끊는다
    function silence() {
      const now = ctx.currentTime;
      live.forEach((v) => {
        const g = v.gain.gain;
        g.cancelScheduledValues(0);
        g.setTargetAtTime(0, now, 0.015);
        [v.node].concat(v.more || []).forEach((n) => { try { n.stop(now + 0.1); } catch (e) { /* 이미 멈춤 */ } });
      });
      live.clear();
    }
    return { ctx, play, release, click, mix, silence, master };
  }

  music.sound = { load, createEngine, isReady: (type) => !PACK[type] || !!ready[PACK[type]] };
})(typeof window !== 'undefined' ? window : globalThis);
