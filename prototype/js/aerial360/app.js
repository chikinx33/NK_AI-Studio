// 360 배경 화면(aerial360.html): 그림 올리기 → 자리 맞추기 → 360도 틀(Atlas GPT) 고르기 → GPU 작업 진행 → 360 보기·내려받기.
// 서버는 /api/aerial360/run(functions/api/aerial360). 360 보기는 WebGL2 셰이더 한 장(Aerial360 저장소 web/app.js 와 같은 식).
// 엔케님 규칙(2026-12-11): 이 화면을 고치면 PC판(F:\NKW\App\Aerial360\web)도 함께 고친다. 지시가 한쪽만 말해도 두 판을 같이 맞춘다.
;(function () {
  'use strict';
  const NK = window.NK;
  let en = false;
  try { en = localStorage.getItem('nk_lang') === 'en'; } catch (e) { /* 저장소를 못 쓰면 한국어 */ }
  const L = (ko, e) => (en ? e : ko);
  const $ = (s, e) => (e || document).querySelector(s);
  const $$ = (s, e) => [...(e || document).querySelectorAll(s)];
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const API = '/api/aerial360/run';
  // 작업이 보고하는 7단계(docs/NK연동.md). 2단계(틀)는 사이트가 이미 그려서 바로 지나간다.
  const STEPS = [
    L('캔버스 준비', 'Preparing canvas'),
    L('360도 틀 그리기', 'Drawing the 360° frame'),
    L('틀 확대', 'Upscaling the frame'),
    L('원본 되붙이기', 'Placing your picture back'),
    L('원본 둘레 이어 그리기', 'Painting around your picture'),
    L('머리 위·발밑 다듬기', 'Tidying sky and ground'),
    L('저장', 'Saving'),
  ];
  const STATE = { queued: L('준비 중', 'Starting'), running: L('만드는 중', 'Making'), done: L('완성', 'Done'), error: L('실패', 'Failed'), cancelled: L('멈춤', 'Stopped') };
  // https://lucide.dev/icons/
  const ICON = {
    draft: '<path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z"/>',
    globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
    close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    back: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
    spin: '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>',
    full: '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
    home: '<line x1="2" x2="5" y1="12" y2="12"/><line x1="19" x2="22" y1="12" y2="12"/><line x1="12" x2="12" y1="2" y2="5"/><line x1="12" x2="12" y1="19" y2="22"/><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="3"/>',
    grid: '<rect width="12" height="20" x="6" y="2" rx="2"/><rect width="20" height="12" x="2" y="6" rx="2"/>',
    snap: '<path d="M13.997 4a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 1.759-1.048l.489-.904A2 2 0 0 1 10.004 4z"/><circle cx="12" cy="13" r="3"/>',
    spark: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>',
    stop: '<rect width="14" height="14" x="5" y="5" rx="2"/>',
  };
  const ic = (n) => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">${ICON[n]}</svg>`;

  const S = {
    src: null,          // 올린 그림 { file, full(원본 크기), w, h, name }
    hfov: 70, pitch: -20, notes: '', fixNadir: false,
    run: null,          // 지금 보는 실행(서버 DTO)
    placedKey: '',      // S.run 의 캔버스를 만든 자리 값
    frameSel: '',
    busy: false,
    pollT: 0,
    blobs: new Map(),   // `${runId}:${file}` → objectURL(틀·결과 썸네일)
    shown: '',          // 360 보기에 올린 그림의 키
  };

  /* ── 서버 ── */
  async function call(method, q, body, raw) {
    const headers = { Authorization: 'Bearer ' + NK.auth.getToken() };
    let payload;
    if (raw) { headers['Content-Type'] = raw.type; payload = raw; }
    else if (body) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(API + q, { method, headers, body: payload });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(j.error || 'http ' + res.status), { status: res.status, data: j });
    return j;
  }
  async function fileBlob(runId, name) {
    const res = await fetch(`${API}?id=${encodeURIComponent(runId)}&file=${encodeURIComponent(name)}`, { headers: { Authorization: 'Bearer ' + NK.auth.getToken() } });
    if (!res.ok) throw Object.assign(new Error('file ' + res.status), { status: res.status });
    return res.blob();
  }
  async function fileUrl(runId, name) {
    const key = runId + ':' + name;
    if (!S.blobs.has(key)) S.blobs.set(key, URL.createObjectURL(await fileBlob(runId, name)));
    return S.blobs.get(key);
  }
  const rid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());
  function errText(e) {
    const code = String(e && e.message || '');
    if (e && e.status === 401) return L('로그인이 풀렸어요. 다시 로그인해 주세요', 'Please sign in again');
    if (code === 'credit_insufficient') return L('크레딧이 모자라요', 'Not enough credits');
    if (code === 'aerial360_busy') return L('이미 만드는 360도가 있어요. 끝나면 다시 해 주세요', 'Another panorama is still being made');
    if (code === 'aerial360_too_many_frames') return L('틀은 6장까지예요. 자리를 다시 맞추면 새로 그릴 수 있어요', 'Up to 6 frames. Adjust the placement to start fresh');
    if (code === 'aerial360_upload_too_large') return L('그림이 너무 커요(25MB까지)', 'Picture is too large (25 MB max)');
    if (code === 'aerial360_bad_image_type') return L('PNG·JPG·WEBP 그림만 돼요', 'Use a PNG, JPG or WEBP picture');
    if (/^atlas_/.test(code)) return L('틀을 그리지 못했어요. 장면 설명을 바꿔 다시 해 보세요', 'Could not draw the frame. Try other scene notes');
    if (code === 'aerial360_master_only') return L('아직 준비 중인 화면이에요', 'This page is not open yet');
    return L('잘 안 됐어요. 잠시 뒤 다시 해 주세요', 'Something went wrong. Try again shortly') + (code ? ` (${code.slice(0, 60)})` : '');
  }
  let toastT = 0;
  function toast(m, ms) {
    const t = $('#toast');
    t.textContent = m;
    t.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => { t.hidden = true; }, ms || 3200);
  }

  /* ── 360 보기 ── */
  let gl = null, U = {}, MAXTEX = 4096, tex = {};
  const cam = { yaw: 0, pitch: 0, fov: 90 };
  let mode = 'place', hasPano = 0, hasSrc = 0, band = { top: 0, h: 1 }, spin = false, dirty = true, drag = null;
  const VS = `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }`;
  const FS = `#version 300 es
precision highp float;
uniform sampler2D pano, src;
uniform vec2 res; uniform float yaw, pitch, tfov;
uniform int mode;            // 0 = 360 보기, 1 = 자리 맞추기
uniform float hasPano, hasSrc, sPitch, sTx, sTy, bandTop, bandH;
out vec4 o;
const float PI = 3.14159265;
vec3 fwd(float y, float p){ return vec3(cos(p)*sin(y), sin(p), cos(p)*cos(y)); }
void main(){
  vec2 n = gl_FragCoord.xy / res * 2. - 1.;
  vec3 f = fwd(yaw, pitch), r = vec3(cos(yaw), 0., -sin(yaw)), u = cross(f, r);
  vec3 d = normalize(f + n.x * tfov * res.x / res.y * r + n.y * tfov * u);
  float lon = atan(d.x, d.z), lat = asin(clamp(d.y, -1., 1.));
  vec3 c = vec3(.16);
  if (hasPano > .5) {
    // 띠 틀(위아래가 잘린 2560×1088)은 잘린 곳을 회색으로 둔다
    float v = (.5 - lat / PI - bandTop) / bandH;
    if (v >= 0. && v <= 1.) c = texture(pano, vec2(lon / (2.*PI) + .5, v)).rgb;
  }
  if (mode == 1) {
    c *= hasPano > .5 ? .45 : 1.;
    float g = min(abs(fract(lon / (PI/6.) + .5) - .5) / fwidth(lon / (PI/6.)),
                  abs(fract(lat / (PI/6.) + .5) - .5) / fwidth(lat / (PI/6.)));
    c = mix(c, vec3(.42), (1. - clamp(g - .5, 0., 1.)) * .6);
    if (hasSrc > .5) {
      vec3 sf = fwd(0., sPitch), sr = vec3(1., 0., 0.), su = cross(sf, sr);
      float z = dot(d, sf);
      if (z > 1e-4) {
        vec2 q = vec2(dot(d, sr), dot(d, su)) / z / vec2(sTx, sTy);
        if (abs(q.x) <= 1. && abs(q.y) <= 1.) {
          c = texture(src, vec2((q.x + 1.) * .5, (1. - q.y) * .5)).rgb;
          float e = min(1. - abs(q.x), 1. - abs(q.y)) / max(fwidth(q.x), fwidth(q.y));
          c = mix(vec3(.94, .63, .23), c, clamp(e - 1., 0., 1.));
        }
      }
    }
    float h = abs(lat) / fwidth(lat);
    c = mix(vec3(.25, .71, 1.), c, clamp(h - .75, 0., 1.));
  }
  o = vec4(c, 1.);
}`;
  function initGL() {
    const cv = $('#view');
    gl = cv.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
    if (!gl) { toast(L('이 브라우저는 360 보기를 못 해요', 'This browser cannot show 360° views'), 8000); return; }
    const shader = (type, src) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog); gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    for (const k of ['pano', 'src', 'res', 'yaw', 'pitch', 'tfov', 'mode', 'hasPano', 'hasSrc', 'sPitch', 'sTx', 'sTy', 'bandTop', 'bandH']) U[k] = gl.getUniformLocation(prog, k);
    gl.uniform1i(U.pano, 0); gl.uniform1i(U.src, 1);
    MAXTEX = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const makeTex = (unit, wrap) => {
      const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);   // 밉맵을 쓰면 좌우 이음 자리에 선이 생겨 쓰지 않는다
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };
    tex = { pano: makeTex(0, gl.REPEAT), src: makeTex(1, gl.CLAMP_TO_EDGE) };
    (function loop() { requestAnimationFrame(loop); render(); })();

    cv.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, yaw: cam.yaw, pitch: cam.pitch }; cv.setPointerCapture(e.pointerId); cv.classList.add('drag'); });
    cv.addEventListener('pointerup', () => { drag = null; cv.classList.remove('drag'); });
    cv.addEventListener('pointercancel', () => { drag = null; cv.classList.remove('drag'); });
    cv.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const k = cam.fov / cv.clientHeight;
      cam.yaw = drag.yaw - (e.clientX - drag.x) * k;
      cam.pitch = Math.max(-89.9, Math.min(89.9, drag.pitch + (e.clientY - drag.y) * k));
      dirty = true;
    });
    cv.addEventListener('wheel', (e) => { e.preventDefault(); cam.fov = Math.max(25, Math.min(120, cam.fov * Math.exp(e.deltaY * 0.0012))); dirty = true; }, { passive: false });
    addEventListener('resize', () => { dirty = true; });
  }
  function upload(name, img) {
    if (!gl) return;
    gl.activeTexture(gl.TEXTURE0 + (name === 'pano' ? 0 : 1)); gl.bindTexture(gl.TEXTURE_2D, tex[name]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
    dirty = true;
  }
  function render() {
    const cv = $('#view');
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
    if (!w || !h) return;
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; dirty = true; }
    if (spin && !drag) { cam.yaw += 0.06; dirty = true; }
    if (!dirty) return;
    dirty = false;
    draw(w, h, Math.tan(cam.fov * Math.PI / 360));
  }
  // w×h 에 지금 시점을 그린다. tfov = 세로 반화각의 tan(스냅샷은 틀 높이만큼 좁혀 부른다).
  function draw(w, h, tfov) {
    gl.viewport(0, 0, w, h);
    const sw = S.src ? S.src.w : 16, sh = S.src ? S.src.h : 9;
    const sTx = Math.tan(S.hfov * Math.PI / 360), sTy = sTx * sh / sw;
    gl.uniform2f(U.res, w, h);
    gl.uniform1f(U.yaw, cam.yaw * Math.PI / 180); gl.uniform1f(U.pitch, cam.pitch * Math.PI / 180);
    gl.uniform1f(U.tfov, tfov);
    gl.uniform1i(U.mode, mode === 'place' ? 1 : 0);
    gl.uniform1f(U.hasPano, hasPano); gl.uniform1f(U.hasSrc, hasSrc);
    gl.uniform1f(U.sPitch, S.pitch * Math.PI / 180); gl.uniform1f(U.sTx, sTx); gl.uniform1f(U.sTy, sTy);
    gl.uniform1f(U.bandTop, band.top); gl.uniform1f(U.bandH, band.h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  // 그림 파일(Blob) → 텍스처에 올릴 수 있는 크기의 비트맵
  async function bitmapOf(blob, maxSide) {
    const full = await createImageBitmap(blob);
    const big = Math.max(full.width, full.height);
    if (big <= maxSide) return full;
    const k = maxSide / big;
    const small = await createImageBitmap(full, { resizeWidth: Math.round(full.width * k), resizeHeight: Math.round(full.height * k), resizeQuality: 'high' });
    full.close && full.close();
    return small;
  }
  async function showPano(key, blob, b) {
    if (S.shown === key) return;
    S.shown = key;
    const bmp = await bitmapOf(blob, MAXTEX);
    if (S.shown !== key) return;
    upload('pano', bmp);
    hasPano = 1;
    band = b ? { top: b.top / b.fullHeight, h: b.height / b.fullHeight } : { top: 0, h: 1 };
    dirty = true;
  }
  function setMode(m) {
    mode = m;
    dirty = true;
    if (m === 'place') defaultView();
    update();
  }
  // 기본 뷰: 돌리거나 확대한 시점을 처음으로. 360 보기는 수평 정면 90°, 자리 맞추기는 원본이 다 보이는 시점(PC판 defaultView 와 같다).
  function defaultView() {
    cam.yaw = 0;
    if (mode === 'place') { cam.pitch = S.pitch; cam.fov = Math.min(110, S.hfov + 40); }
    else { cam.pitch = 0; cam.fov = 90; }
    dirty = true;
  }

  // ---------------- 그리드·스냅샷(PC판과 같은 규격) ----------------
  // 그리드: 화면 가운데 고른 비율 틀, 밖은 반투명 검정. 스냅샷: 틀 안을 화면 밖에서 고화질로 다시 그려 클립보드에 복사.
  const RATIOS = { '16:9': [1920, 1080], '9:16': [1080, 1920], '1:1': [1440, 1440] };
  let ratio = '16:9', gridOn = false;
  try { if (RATIOS[localStorage.getItem('nk_a360_ratio')]) ratio = localStorage.getItem('nk_a360_ratio'); } catch (e) { /* 기본 16:9 */ }
  function frameBox() {   // 틀 크기(CSS px). 화면 가운데라 시점 중심이 같다.
    const cv = $('#view'), [rw, rh] = RATIOS[ratio];
    const k = Math.min(cv.clientWidth * 0.86 / rw, cv.clientHeight * 0.80 / rh);
    return [rw * k, rh * k];
  }
  function layoutFrame() {
    const f = $('#frame');
    if (!f) return;
    const [w, h] = frameBox();
    f.style.width = w + 'px'; f.style.height = h + 'px';
    f.hidden = !gridOn;
    $('#grid').setAttribute('aria-pressed', String(gridOn));
    $('#ratios').hidden = !gridOn;
    $$('#ratios button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.r === ratio)));
  }
  async function snapshot() {
    if (!gl) return;
    const cv = $('#view'), [W, H] = RATIOS[ratio], [, fh] = frameBox();
    if (!cv.clientHeight) return;
    const tfov = Math.tan(cam.fov * Math.PI / 360) * fh / cv.clientHeight;   // 틀 높이만큼 좁힌 화각
    gl.activeTexture(gl.TEXTURE2);   // 파노라마·원본(0·1번)을 건드리지 않게 빈 자리에
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    draw(W, H, tfov);
    const px = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(fb); gl.deleteTexture(t);
    dirty = true;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const cx = c.getContext('2d'), img = cx.createImageData(W, H), row = W * 4;
    for (let y = 0; y < H; y++) img.data.set(px.subarray((H - 1 - y) * row, (H - y) * row), y * row);   // GL 은 아래 줄부터 읽힌다
    cx.putImageData(img, 0, 0);
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    const f = $('#frame'); f.hidden = false; f.classList.remove('flash'); void f.offsetWidth; f.classList.add('flash');
    setTimeout(() => { f.classList.remove('flash'); f.hidden = !gridOn; }, 400);
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      toast(L(`스냅샷 복사함 · ${ratio} · ${W}×${H}`, `Snapshot copied · ${ratio} · ${W}×${H}`));
    } catch (e) {   // 복사가 막히면 파일로 받는다
      const base = String((S.run && S.run.name) || (S.src && S.src.name) || 'aerial360').replace(/\.[a-z0-9]+$/i, '').replace(/[\\/:*?"<>|]+/g, '_');
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      a.download = `${base}_${ratio.replace(':', 'x')}.png`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast(L(`복사가 막혀 파일로 받았어요 · ${W}×${H}`, `Copy blocked, saved as a file · ${W}×${H}`));
    }
  }

  /* ── 그림 올리기·자리 맞추기 ── */
  async function pickFile(f) {
    if (!f || !/^image\//.test(f.type)) return toast(L('그림 파일만 올릴 수 있어요', 'Only picture files'));
    try {
      const full = await createImageBitmap(f);
      S.src = { file: f, full, w: full.width, h: full.height, name: String(f.name || 'picture').replace(/\.[^.]+$/, '').slice(0, 60) };
      upload('src', await bitmapOf(f, Math.min(MAXTEX, 4096)));
      hasSrc = 1;
      hasPano = 0;
      S.shown = '';
      S.run = null;
      S.placedKey = '';
      S.frameSel = '';
      clearTimeout(S.pollT);
      history.replaceState(null, '', location.pathname);
      setMode('place');
    } catch (e) {
      toast(L('그림을 읽지 못했어요', 'Could not read that picture'));
    }
  }
  const placeKey = () => [S.src && S.src.file.name, S.src && S.src.file.size, S.hfov, S.pitch].join('|');
  function onPlace() {
    S.pitch = +$('#pitch').value;
    S.hfov = +$('#hfov').value;
    $('#pitchv').textContent = S.pitch + '°';
    $('#hfovv').textContent = S.hfov + '°';
    if (mode !== 'place') setMode('place');
    dirty = true;
    update();
  }
  const toBlob = (canvas) => new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('canvas_blob'))), 'image/png'));
  // 엔진이 받는 원본: 올린 파일 그대로(PNG·JPG·WEBP, 25MB 안). 아니면 PNG 로 바꿔 보낸다.
  async function sourceBlob() {
    const f = S.src.file;
    if (/^image\/(png|jpeg|webp)$/.test(f.type) && f.size <= 25 * 1024 * 1024) return f;
    const c = document.createElement('canvas');
    c.width = S.src.w; c.height = S.src.h;
    c.getContext('2d').drawImage(S.src.full, 0, 0);
    return toBlob(c);
  }

  /* ── 360도 틀 ── */
  async function drawFrame() {
    if (S.busy || !S.src) return;
    S.busy = true;
    update();
    try {
      const key = placeKey();
      if (!S.run || S.run.status !== 'draft' || S.placedKey !== key) {
        const { run } = await call('POST', '', { action: 'create', name: S.src.name, options: { hfov: S.hfov, pitch: S.pitch, notes: S.notes } });
        await new Promise((r) => setTimeout(r, 30));
        const canvas = window.NK_ERP.makeCanvas(S.src.full, S.hfov, S.pitch, 2560);
        const { band: strip } = window.NK_ERP.bandOf(canvas);
        const [cb, bb, sb] = await Promise.all([toBlob(canvas), toBlob(strip), sourceBlob()]);
        await call('POST', `?id=${run.id}&upload=source`, null, sb);
        await call('POST', `?id=${run.id}&upload=canvas`, null, cb);
        await call('POST', `?id=${run.id}&upload=band`, null, bb);
        S.run = run;
        S.placedKey = key;
        history.replaceState(null, '', '?id=' + run.id);
      }
      const r = await call('POST', '', { action: 'frame', runId: S.run.id, notes: S.notes, creditIdempotencyKey: rid() });
      applyRun(r.run);
    } catch (e) {
      toast(errText(e), 5000);
    } finally {
      S.busy = false;
      update();
    }
  }
  async function selectFrame(id) {
    const run = S.run;
    const i = run.frames.findIndex((f) => f.id === id);
    const f = run.frames[i];
    if (!f || f.status !== 'done') return;
    S.frameSel = id;
    update();
    try {
      const blob = await fileBlob(run.id, 'frame-' + (i + 1));
      await showPano(run.id + ':frame-' + (i + 1), blob, f.band);
      if (S.run && S.run.id === run.id && S.frameSel === id) saveThumb(run.id, i + 1, blob).catch(() => {});
      if (mode !== 'view') { mode = 'view'; cam.yaw = 0; cam.pitch = 0; cam.fov = 90; }
      update();
    } catch (e) { toast(errText(e)); }
  }
  // 보관함 썸네일: 지금 고른 틀을 작게 줄여 초안에 붙인다(틀 원본은 한 장에 5MB 라 목록에 그대로 쓰지 않는다).
  const thumbed = new Map();   // 초안 id → 썸네일로 올린 틀 번호
  async function saveThumb(runId, no, blob) {
    if (thumbed.get(runId) === no) return S.blobs.get(runId + ':thumb');
    const bmp = await bitmapOf(blob, 512);
    const c = document.createElement('canvas');
    c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    bmp.close && bmp.close();
    const jpg = await new Promise((ok, no2) => c.toBlob((b) => (b ? ok(b) : no2(new Error('canvas_blob'))), 'image/jpeg', 0.82));
    thumbed.set(runId, no);
    const url = URL.createObjectURL(jpg);
    S.blobs.set(runId + ':thumb', url);
    await call('POST', `?id=${runId}&upload=thumb`, null, jpg).catch(() => thumbed.delete(runId));
    return url;
  }
  // 만들기: 초안은 그대로 남고, 서버가 완성본을 새로 만들어 돌려준다
  async function make() {
    if (S.busy || !S.run || !S.frameSel) return;
    S.busy = true;
    update();
    try {
      const r = await call('POST', '', { action: 'start', runId: S.run.id, frameId: S.frameSel, fixNadir: S.fixNadir, creditIdempotencyKey: rid() });
      S.shown = r.run.id + ':frame-1';   // 보고 있던 틀이 그대로 완성본의 틀이다
      history.replaceState(null, '', '?id=' + r.run.id);
      applyRun(r.run);
    } catch (e) {
      toast(errText(e), 5000);
    } finally {
      S.busy = false;
      update();
    }
  }
  async function cancel() {
    if (!S.run) return;
    try { applyRun((await call('POST', '', { action: 'cancel', runId: S.run.id })).run); } catch (e) { toast(errText(e)); }
  }

  /* ── 상태 ── */
  const active = (r) => r && (r.status === 'queued' || r.status === 'running');
  function poll(ms) {
    clearTimeout(S.pollT);
    S.pollT = setTimeout(refresh, ms);
  }
  async function refresh() {
    if (!S.run) return;
    if (document.hidden) return poll(15000);
    const id = S.run.id;
    try {
      const { run } = await call('GET', '?id=' + encodeURIComponent(id));
      if (S.run && S.run.id === id) applyRun(run);
    } catch (e) {
      if (S.run && S.run.id === id) poll(10000);
    }
  }
  function applyRun(run) {
    const prev = S.run && S.run.id === run.id ? S.run : null;
    S.run = run;
    const done = run.frames.filter((f) => f.status === 'done');
    const fresh = done.find((f) => prev && prev.frames.some((p) => p.id === f.id && p.status === 'processing'));
    if (run.status === 'draft') {
      if (fresh) selectFrame(fresh.id);
      else if (!done.some((f) => f.id === S.frameSel) && done.length) selectFrame(done[done.length - 1].id);
      if (prev && prev.frames.some((p) => p.status === 'processing') && run.frames.some((f) => f.status === 'error' && prev.frames.some((p) => p.id === f.id && p.status === 'processing'))) {
        toast(L('틀을 그리지 못했어요. 다시 그려 주세요', 'The frame failed. Please draw again'), 5000);
      }
    }
    if (run.status === 'done') {
      loadResult(run);
      if (prev && active(prev)) { toast(L('다 만들었어요. 끌어서 둘러보세요', 'Done. Drag to look around')); }
    }
    if (active(run) && !S.shown.startsWith(run.id + ':')) {
      const i = run.frames.findIndex((f) => f.chosen);
      if (i >= 0) fileBlob(run.id, 'frame-' + (i + 1)).then((b) => showPano(run.id + ':frame-' + (i + 1), b, run.frames[i].band)).catch(() => {});
    }
    if (run.frames.some((f) => f.status === 'processing')) poll(4000);
    else if (active(run)) poll(6000);
    update();
  }
  async function loadResult(run) {
    if (mode !== 'view') { mode = 'view'; cam.yaw = 0; cam.pitch = 0; cam.fov = 90; }
    try {
      await showPano(run.id + ':small', await fileBlob(run.id, 'pano_small.jpg'), null);
      const width = Number(run.output && run.output.width) || 8192;
      if (width <= MAXTEX && S.run && S.run.id === run.id) {
        const blob = await fileBlob(run.id, 'pano.jpg');
        if (S.run && S.run.id === run.id) await showPano(run.id + ':full', blob, null);
      }
    } catch (e) { /* 썸네일만이라도 보인다 */ }
    update();
  }
  async function openRun(id) {
    clearTimeout(S.pollT);
    try {
      const { run } = await call('GET', '?id=' + encodeURIComponent(id));
      S.src = null;
      hasSrc = 0;
      S.run = null;
      S.frameSel = '';
      S.placedKey = '';
      history.replaceState(null, '', '?id=' + run.id);
      S.shown = '';
      hasPano = 0;
      mode = 'view';
      cam.yaw = 0; cam.pitch = 0; cam.fov = 90;
      applyRun(run);
      if (run.status === 'draft') await loadSource(run);
    } catch (e) { toast(errText(e)); }
  }
  // 초안은 원본 그림과 자리 값까지 되살려, 이어서 틀을 다시 그리거나 자리를 바꿀 수 있게 한다
  async function loadSource(run) {
    const blob = await fileBlob(run.id, 'source');
    const full = await createImageBitmap(blob);
    const bmp = await bitmapOf(blob, Math.min(MAXTEX, 4096));
    if (!S.run || S.run.id !== run.id || S.src) return;
    S.src = { file: new File([blob], run.name || 'picture', { type: blob.type }), full, w: full.width, h: full.height, name: run.name || 'picture' };
    upload('src', bmp);
    hasSrc = 1;
    const o = run.options || {}, last = run.frames[run.frames.length - 1];
    S.hfov = Number(o.hfov) || 70;
    S.pitch = Number.isFinite(Number(o.pitch)) ? Number(o.pitch) : -20;
    S.notes = String((last && last.notes) || o.notes || '');
    $('#pitch').value = S.pitch; $('#pitchv').textContent = S.pitch + '°';
    $('#hfov').value = S.hfov; $('#hfovv').textContent = S.hfov + '°';
    $('#notes').value = S.notes;
    S.placedKey = placeKey();
    update();
  }

  /* ── 보관함 팝업: 초안(틀까지) / 완성본 ── */
  const lib = { kind: 'made', runs: [], sel: '', more: false, seq: 0, eye: null };
  const LIB = {
    draft: { title: L('초안', 'Drafts'), empty: L('아직 초안이 없어요', 'No drafts yet') },
    made: { title: L('완성본', 'Finished'), empty: L('아직 완성본이 없어요', 'Nothing finished yet') },
  };
  function openLib(kind) {
    lib.kind = kind;
    lib.runs = [];
    lib.sel = '';
    $('#libTitle').textContent = LIB[kind].title;
    $('#libGrid').innerHTML = '';
    if (lib.eye) lib.eye.disconnect();
    // 화면에 들어온 칸만 썸네일을 받는다
    lib.eye = new IntersectionObserver((es) => es.forEach((e) => {
      if (!e.isIntersecting) return;
      lib.eye.unobserve(e.target);
      const run = lib.runs.find((r) => r.id === e.target.dataset.id);
      if (run) thumbUrl(run).then((u) => { if (u) $('.th', e.target).style.backgroundImage = `url(${u})`; }).catch(() => {});
    }), { root: $('#libBody'), rootMargin: '200px' });
    if (!$('#lib').open) $('#lib').showModal();
    loadLib();
  }
  async function thumbUrl(run) {
    if (run.status === 'done') return fileUrl(run.id, 'pano_small.jpg');
    if (S.blobs.has(run.id + ':thumb') || run.hasThumb) return fileUrl(run.id, 'thumb');
    const no = run.frames.map((f) => f.status).lastIndexOf('done') + 1;
    if (!no) return '';
    const blob = await fileBlob(run.id, 'frame-' + no);
    return run.status === 'draft' ? saveThumb(run.id, no, blob) : URL.createObjectURL(blob);
  }
  async function loadLib() {
    const seq = ++lib.seq;
    const msg = $('#libMsg'), more = $('#libMore');
    more.hidden = true;
    msg.hidden = false;
    msg.textContent = L('불러오는 중…', 'Loading…');
    libPick(lib.sel);
    try {
      const j = await call('GET', `?kind=${lib.kind}&offset=${lib.runs.length}`);
      if (seq !== lib.seq) return;
      const fresh = (j.runs || []).filter((r) => !lib.runs.some((o) => o.id === r.id));
      lib.runs.push(...fresh);
      for (const r of fresh) libCard(r);
      msg.hidden = lib.runs.length > 0;
      msg.textContent = LIB[lib.kind].empty;
      more.hidden = !j.more;
    } catch (e) {
      if (seq !== lib.seq) return;
      msg.textContent = errText(e);
      more.hidden = false;
    }
  }
  function libCard(r) {
    const b = document.createElement('button');
    b.className = 'card';
    b.dataset.id = r.id;
    b.setAttribute('aria-pressed', 'false');
    const when = r.createdAt ? new Date(r.createdAt).toLocaleString(en ? 'en-US' : 'ko-KR', { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
    const drawing = r.status === 'draft' && !r.frames.some((f) => f.status === 'done');
    const state = drawing ? L('틀 그리는 중', 'Drawing') : r.status === 'draft' || r.status === 'done' ? '' : STATE[r.status] || '';
    b.innerHTML = `<span class="th">${state ? `<em class="${esc(r.status)}">${esc(state)}</em>` : ''}</span><b>${esc(r.name || L('이름 없음', 'Untitled'))}</b><small>${esc(when)}</small>`;
    b.onclick = () => libPick(r.id);
    b.ondblclick = () => libOpen();
    $('#libGrid').append(b);
    lib.eye.observe(b);
  }
  function libPick(id) {
    lib.sel = id;
    $$('#libGrid .card').forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.id === id)));
    $('#libOpen').disabled = !id;
  }
  function libOpen() {
    if (!lib.sel) return;
    $('#lib').close();
    openRun(lib.sel);
  }

  /* ── 화면 ── */
  const mmss = (sec) => `${Math.floor(sec / 60)}${L('분', 'm')} ${String(Math.floor(sec % 60)).padStart(2, '0')}${L('초', 's')}`;
  function shell() {
    document.body.innerHTML = `<div id="app">
  <aside id="side">
    <header><a href="/app" title="${L('NKStudio로', 'Back to NKStudio')}">${ic('back')}</a><b>${L('360 배경', '360 Background')}</b></header>
    <label id="drop"><input id="file" type="file" accept="image/png,image/jpeg,image/webp" hidden>${ic('upload')}<strong>${L('그림 올리기', 'Upload a picture')}</strong><small>${L('눌러서 고르거나 끌어다 놓기', 'Click or drop here')}</small></label>
    <nav id="menu">
      <button id="openDrafts">${ic('draft')}${L('초안', 'Drafts')}</button>
      <button id="openMade">${ic('globe')}${L('완성본', 'Finished')}</button>
    </nav>
  </aside>
  <main id="stage">
    <canvas id="view"></canvas>
    <div id="empty"><b>${L('그림 한 장으로 360도 배경을 만들어요', 'Turn one picture into a 360° background')}</b><span>${L('왼쪽에서 그림을 올려 주세요', 'Upload a picture on the left')}</span></div>
    <div id="hint" hidden></div>
    <div class="seg" id="modes" hidden><button data-mode="place">${L('자리 맞추기', 'Placement')}</button><button data-mode="view">${L('360 보기', '360 view')}</button></div>
    <div id="frame" hidden></div>
    <div class="seg" id="ratios" hidden><button data-r="16:9">16:9</button><button data-r="9:16">9:16</button><button data-r="1:1">1:1</button></div>
    <div id="tools" hidden>
      <button id="grid" aria-pressed="false" title="${L('화면 비율 틀 보기', 'Show an aspect-ratio frame')}">${ic('grid')}${L('그리드', 'Grid')}</button>
      <button id="snap" title="${L('틀 안을 고화질로 복사', 'Copy the framed area in high quality')}">${ic('snap')}${L('스냅샷', 'Snapshot')}</button>
      <button id="home" title="${L('처음 시점으로(0 키)', 'Back to the starting view (0 key)')}">${ic('home')}${L('기본 뷰', 'Default view')}</button>
      <button id="spin" aria-pressed="false">${ic('spin')}${L('돌기', 'Spin')}</button>
      <button id="full">${ic('full')}${L('전체 화면', 'Full screen')}</button>
    </div>
  </main>
  <section id="panel">
    <section id="s1">
      <h3><i>1</i>${L('자리 맞추기', 'Placement')}</h3>
      <p class="note">${L('그림 속 지평선을 <em>파란 선</em>에 맞춰요', 'Match the horizon to the <em>blue line</em>')}</p>
      <div class="row"><label for="pitch">${L('내려다본 각도', 'Look-down')}</label><input id="pitch" type="range" min="-90" max="60" step="0.5" value="${S.pitch}"><output id="pitchv">${S.pitch}°</output></div>
      <div class="row"><label for="hfov">${L('그림의 화각', 'Field of view')}</label><input id="hfov" type="range" min="20" max="160" step="0.5" value="${S.hfov}"><output id="hfovv">${S.hfov}°</output></div>
      <p class="note">${L('화각은 보통 60~90°', 'Usually 60–90°')}</p>
    </section>
    <section id="s2">
      <h3><i>2</i>${L('360도 틀', '360° frame')}</h3>
      <textarea id="notes" rows="3" maxlength="600" placeholder="${L('장면 설명(선택) 예: 저녁노을 지는 언덕 위 마을', 'Scene notes (optional), e.g. hilltop village at sunset')}"></textarea>
      <button id="draw" class="btn hot wide">${ic('spark')}<span>${L('틀 그리기', 'Draw frame')}</span></button>
      <div id="moved" class="warn" hidden>${L('자리를 바꿨어요. 틀을 새로 그려야 해요', 'Placement changed. Draw a new frame')}</div>
      <div id="pick" hidden>
        <p class="note" style="margin-top:12px">${L('둘러보고 360도로 이어진 틀을 고르세요', 'Look around and pick a frame that wraps all the way')}</p>
        <div class="frames" id="frames"></div>
        <label class="check"><input id="nadir" type="checkbox">${L('발밑 다시 그리기(소용돌이가 보일 때만)', 'Repaint the ground below (only if it swirls)')}</label>
        <button id="make" class="btn hot wide">${L('이걸로 만들기', 'Make with this')}</button>
      </div>
    </section>
    <section id="s3">
      <h3><i>3</i>${L('만들기', 'Making')}</h3>
      <div id="job" hidden>
        <div class="bar"><span id="barv"></span></div>
        <div class="jobline"><b id="step"></b><span id="elapsed"></span></div>
        <p class="note" style="margin-top:8px">${L('보통 7분쯤 걸려요. 창을 닫아도 계속 만들어요', 'Usually about 7 minutes. It keeps going if you close this tab')}</p>
        <button id="cancel" class="btn wide">${ic('stop')}${L('멈추기', 'Stop')}</button>
      </div>
      <div id="madeLine" class="note" hidden></div>
      <div id="err" class="err" hidden></div>
      <button id="toDraft" class="btn wide" hidden>${ic('draft')}${L('초안으로 돌아가기', 'Back to the draft')}</button>
    </section>
    <section id="s4">
      <h3><i>4</i>${L('내려받기', 'Download')}</h3>
      <div class="dl">
        <button id="dlPng" class="btn">${ic('download')}${L('PNG 원본 화질', 'PNG, full quality')}</button>
        <button id="dlJpg" class="btn">${ic('download')}JPG</button>
      </div>
      <p id="dlInfo" class="note" style="margin-top:8px"></p>
    </section>
  </section>
</div>
<dialog id="lib" aria-labelledby="libTitle">
  <header><b id="libTitle"></b><button id="libClose" title="${L('닫기', 'Close')}" aria-label="${L('닫기', 'Close')}">${ic('close')}</button></header>
  <div id="libBody"><p id="libMsg" class="note"></p><div id="libGrid"></div><button id="libMore" class="btn wide" hidden>${L('더 보기', 'Show more')}</button></div>
  <footer><button id="libOpen" class="btn hot" disabled>${L('열기', 'Open')}</button></footer>
</dialog>
<div id="toast" hidden></div>`;
    $('#openDrafts').onclick = () => openLib('draft');
    $('#openMade').onclick = () => openLib('made');
    $('#libClose').onclick = () => $('#lib').close();
    $('#lib').onclick = (e) => { if (e.target.id === 'lib') $('#lib').close(); };   // 바깥을 누르면 닫는다
    $('#libMore').onclick = loadLib;
    $('#libOpen').onclick = libOpen;
    $('#toDraft').onclick = () => { if (S.run && S.run.draftId) openRun(S.run.draftId); };
    $('#file').onchange = (e) => { pickFile(e.target.files[0]); e.target.value = ''; };
    const drop = $('#drop');
    for (const el of [drop, $('#stage')]) {
      el.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
      el.addEventListener('dragleave', () => drop.classList.remove('over'));
      el.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); pickFile(e.dataTransfer.files[0]); });
    }
    $('#pitch').oninput = onPlace;
    $('#hfov').oninput = onPlace;
    $('#notes').oninput = (e) => { S.notes = e.target.value; };
    $('#nadir').onchange = (e) => { S.fixNadir = e.target.checked; };
    $('#draw').onclick = drawFrame;
    $('#make').onclick = make;
    $('#cancel').onclick = cancel;
    $('#dlPng').onclick = () => download('pano.png', 'png');
    $('#dlJpg').onclick = () => download('pano.jpg', 'jpg');
    $$('#modes button').forEach((b) => { b.onclick = () => setMode(b.dataset.mode); });
    $('#home').onclick = defaultView;
    $('#grid').onclick = () => { gridOn = !gridOn; layoutFrame(); };
    $$('#ratios button').forEach((b) => { b.onclick = () => { ratio = b.dataset.r; try { localStorage.setItem('nk_a360_ratio', ratio); } catch (e) { /* 기억 못 해도 그만 */ } layoutFrame(); }; });
    $('#snap').onclick = () => { snapshot().catch((e) => toast(L('스냅샷을 찍지 못했어요', 'Snapshot failed') + ' · ' + (e && e.message || e))); };
    addEventListener('resize', layoutFrame);
    layoutFrame();
    $('#spin').onclick = () => { spin = !spin; $('#spin').setAttribute('aria-pressed', String(spin)); };
    $('#full').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : $('#stage').requestFullscreen());
    addEventListener('keydown', (e) => {
      if (e.target.matches('input, textarea') || $('#lib').open) return;
      if (e.key === 'Home' || e.key === '0') { defaultView(); return; }
      const step = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] }[e.key];
      if (step) { cam.yaw += step[0]; cam.pitch = Math.max(-89.9, Math.min(89.9, cam.pitch + step[1])); dirty = true; }
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && (active(S.run) || (S.run && S.run.frames.some((f) => f.status === 'processing')))) refresh(); });
    setInterval(tick, 1000);
  }
  async function download(name, ext) {
    const r = S.run;
    if (!r || r.status !== 'done') return;
    const btn = name === 'pano.png' ? $('#dlPng') : $('#dlJpg');
    btn.disabled = true;
    try {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await fileBlob(r.id, name));
      a.download = `${r.name || 'panorama'}_360.${ext}`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    } catch (e) { toast(errText(e)); }
    btn.disabled = false;
  }
  function tick() {
    const r = S.run;
    if (!active(r)) return;
    const from = Date.parse(r.startedAt || r.createdAt || '') || Date.now();
    $('#elapsed').textContent = mmss(Math.max(0, (Date.now() - from) / 1000));
  }
  function update() {
    const r = S.run;
    const draft = !r || r.status === 'draft';
    const editing = !!S.src && draft;
    const frames = r && draft ? r.frames : [];
    const drawing = frames.some((f) => f.status === 'processing');
    const moved = !!(r && draft && frames.length && S.placedKey && S.placedKey !== placeKey());
    $('#empty').hidden = !!(S.src || r);
    $('#modes').hidden = !(S.src && draft);
    $('#tools').hidden = !(S.src || r);
    $$('#modes button').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
      if (b.dataset.mode === 'view') b.disabled = !hasPano;
    });
    const hint = $('#hint');
    hint.hidden = !(S.src || r);
    if (mode === 'place') hint.innerHTML = L('그림 속 지평선을 <em>파란 선</em>에 맞춰 주세요', 'Line up the horizon with the <em>blue line</em>');
    else if (draft && S.frameSel) hint.textContent = L(`틀 ${frames.findIndex((f) => f.id === S.frameSel) + 1} 미리보기 · 끌어서 둘러보세요`, `Frame ${frames.findIndex((f) => f.id === S.frameSel) + 1} preview · drag to look around`);
    else hint.textContent = L('끌어서 둘러보기 · 휠로 확대 · 0 키는 기본 뷰', 'Drag to look around · scroll to zoom · 0 for default view');

    const stage = !r || r.status === 'draft' ? (frames.some((f) => f.status === 'done') ? 2 : 1) : r.status === 'done' ? 4 : 3;
    $('#s1').className = editing ? (stage === 1 ? 'now' : '') : 'off';
    $('#s2').className = editing || frames.length ? (stage === 2 || drawing ? 'now' : '') : 'off';
    $('#s3').className = r && !draft ? (stage === 3 ? 'now' : '') : 'off';
    $('#s4').className = r && r.status === 'done' ? 'now' : 'off';

    const draw = $('#draw');
    draw.disabled = !editing || S.busy || drawing;
    $('span', draw).textContent = drawing ? L('틀 그리는 중… 1~2분', 'Drawing… 1–2 min')
      : S.busy ? L('준비 중…', 'Preparing…')
      : frames.length && !moved ? L('다시 그리기', 'Draw again') : L('틀 그리기', 'Draw frame');
    $('#moved').hidden = !moved;
    $('#pick').hidden = !frames.length || moved;
    const box = $('#frames');
    const sig = frames.map((f) => f.id + f.status).join(',') + '|' + S.frameSel;
    if (box.dataset.sig !== sig) {
      box.dataset.sig = sig;
      box.innerHTML = '';
      frames.forEach((f, i) => {
        const b = document.createElement('button');
        b.className = f.status === 'processing' ? 'wait' : f.status === 'error' ? 'bad' : '';
        b.setAttribute('aria-pressed', String(f.id === S.frameSel));
        b.title = f.status === 'error' ? L('그리지 못했어요', 'Failed') : '';
        b.innerHTML = `<span>${i + 1}</span>`;
        b.disabled = f.status !== 'done';
        b.onclick = () => selectFrame(f.id);
        box.append(b);
        if (f.status === 'done') fileUrl(r.id, 'frame-' + (i + 1)).then((u) => { b.style.backgroundImage = `url(${u})`; }).catch(() => {});
      });
    }
    $('#make').disabled = S.busy || !frames.some((f) => f.id === S.frameSel && f.status === 'done');

    $('#job').hidden = !active(r);
    if (active(r)) {
      const st = Number(r.step) || 0, total = Number(r.total) || 7;
      $('#barv').style.width = st ? Math.min(100, ((st - 0.5) / total) * 100) + '%' : '3%';
      $('#step').textContent = st ? `${st}/${total} ${total === 7 && STEPS[st - 1] ? STEPS[st - 1] : r.label}`
        : r.phase === 'load' ? L('모델 불러오는 중', 'Loading models') : L('GPU 준비 중', 'Starting the GPU');
      tick();
    }
    const made = $('#madeLine');
    const secs = r && r.output && r.output.seconds && Number(r.output.seconds.total);
    made.hidden = !(r && r.status === 'done');
    if (r && r.status === 'done') made.textContent = L('다 만들었어요', 'Done') + (secs ? ` · ${mmss(secs)}` : '');
    const err = $('#err');
    err.hidden = !(r && (r.status === 'error' || r.status === 'cancelled'));
    if (r && r.status === 'cancelled') err.textContent = L('멈췄어요', 'Stopped');
    else if (r && r.status === 'error') err.textContent = r.error === 'aerial360_stale' ? L('작업 소식이 끊겼어요. 다시 만들어 주세요', 'Lost contact with the job. Please try again') : L('만들지 못했어요', 'Could not finish') + (r.error ? ` (${r.error.slice(0, 120)})` : '');
    $('#toDraft').hidden = err.hidden || !r.draftId;
    const w = r && r.output && Number(r.output.width);
    $('#dlInfo').textContent = w ? `${w}×${w / 2}` : '';
    dirty = true;
  }

  /* ── 시작 ── */
  function boot() {
    document.documentElement.lang = en ? 'en' : 'ko';
    document.title = L('360 배경', '360 Background') + ' · NKStudio';
    if (!NK.auth.isAuthed()) {
      location.replace('/app?returnTo=' + encodeURIComponent('/aerial360.html' + location.search));
      return;
    }
    // 공개 전에는 서버가 마스터·마스터 자원 공유 계정만 받는다(403 이면 막는다)
    call('GET', '?kind=made').then(() => {
      shell();
      initGL();
      update();
      const id = new URLSearchParams(location.search).get('id');
      if (id) openRun(id);
    }, (e) => {
      document.body.innerHTML = `<div class="gate"><b>${e.status === 403 ? L('아직 준비 중인 화면이에요', 'This page is not open yet') : errText(e)}</b><a class="btn" href="/app">${L('NKStudio로', 'Back to NKStudio')}</a></div>`;
    });
  }
  boot();
})();
