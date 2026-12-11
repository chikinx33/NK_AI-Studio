// 원본 그림을 360도(ERP 2:1) 캔버스 제자리에 펼친다. 나머지는 회색(128). Atlas GPT 에 보낼 캔버스다.
// Aerial360 저장소 web/erp-canvas.js(= aerial360/views.py 의 persp_to_pano)와 같은 식. 저쪽이 바뀌면 함께 바꾼다.
// 모듈 대신 window.NK_ERP 로 내보낸다(이 사이트의 다른 화면처럼 일반 스크립트로 읽는다).
;(function () {
  function mk(w, h) {
    if (typeof document !== 'undefined') { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
    return new OffscreenCanvas(w, h);
  }

  // img: 다 읽힌 그림(HTMLImageElement·ImageBitmap·canvas), hfov: 가로 화각(도), pitch: 위가 +(도), W: 캔버스 폭(높이는 W/2)
  function makeCanvas(img, hfov, pitch, W) {
    W = W || 2560;
    const H = W / 2;
    const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    const srcCanvas = mk(w, h);
    const sctx = srcCanvas.getContext('2d');
    sctx.drawImage(img, 0, 0, w, h);
    const src = sctx.getImageData(0, 0, w, h).data;

    const out = mk(W, H);
    const octx = out.getContext('2d');
    const dst = octx.createImageData(W, H);
    const d = dst.data;

    const tx = Math.tan((hfov * Math.PI) / 360), ty = (tx * h) / w;
    const p = (pitch * Math.PI) / 180;
    // basis(yaw=0, pitch): f = 앞, r = 오른쪽, u = f×r(위)
    const f = [0, Math.sin(p), Math.cos(p)], r = [1, 0, 0];
    const u = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]];

    for (let y = 0; y < H; y++) {
      const lat = (0.5 - (y + 0.5) / H) * Math.PI;
      const cl = Math.cos(lat), sl = Math.sin(lat);
      for (let x = 0; x < W; x++) {
        const lon = ((x + 0.5) / W - 0.5) * 2 * Math.PI;
        const dx = cl * Math.sin(lon), dy = sl, dz = cl * Math.cos(lon);
        const xc = dx * r[0] + dy * r[1] + dz * r[2];
        const yc = dx * u[0] + dy * u[1] + dz * u[2];
        const zc = dx * f[0] + dy * f[1] + dz * f[2];
        const o = (y * W + x) * 4;
        d[o + 3] = 255;
        let ok = zc > 1e-6, px = 0, py = 0;
        if (ok) { px = xc / zc / tx; py = yc / zc / ty; ok = Math.abs(px) <= 1 && Math.abs(py) <= 1; }
        if (!ok) { d[o] = d[o + 1] = d[o + 2] = 128; continue; }
        // 쌍선형 표본(views.bilinear 와 같은 가장자리 처리)
        let ix = ((px + 1) / 2) * w - 0.5, iy = ((1 - py) / 2) * h - 0.5;
        ix = Math.min(Math.max(ix, 0), w - 1.001); iy = Math.min(Math.max(iy, 0), h - 1.001);
        const x0 = Math.floor(ix), y0 = Math.floor(iy), fx = ix - x0, fy = iy - y0;
        const a = (y0 * w + x0) * 4, b = a + 4, c = a + w * 4, e = c + 4;
        for (let k = 0; k < 3; k++) {
          d[o + k] = src[a + k] * (1 - fx) * (1 - fy) + src[b + k] * fx * (1 - fy) + src[c + k] * (1 - fx) * fy + src[e + k] * fx * fy;
        }
      }
    }
    octx.putImageData(dst, 0, 0);
    return out;
  }

  // Atlas 가 2:1 을 받지 않을 때 보낼 가운데 띠(2560 폭 기준 96~1184줄 → 2560×1088). 서버의 FRAME_BAND 와 같다.
  function bandOf(canvas) {
    const W = canvas.width, top = Math.round((W * 96) / 2560), height = Math.round((W * 1088) / 2560);
    const band = mk(W, height);
    band.getContext('2d').drawImage(canvas, 0, top, W, height, 0, 0, W, height);
    return { band, frameBand: { top, height, fullHeight: W / 2 } };
  }

  window.NK_ERP = { makeCanvas, bandOf };
})();
