"""뮤직 악기 소리 꾸러미 만들기. 원본은 모두 CC0(저작권 조건 없음). 결과: prototype/sounds/music/*.pack
쓰는 법: python build-music-sounds.py <받아 둘 폴더> <결과 폴더> [악기...]   (환경변수 FFMPEG)
꾸러미 = 머리글 길이(u32 LE) + 머리글 JSON + mp3 이어 붙인 것
"""
import json, os, struct, subprocess, sys, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np

FF = os.environ.get("FFMPEG", "ffmpeg")
SR = 44100
SFZ = "https://raw.githubusercontent.com/sfzinstruments/"
VCSL = "https://raw.githubusercontent.com/sgossner/VCSL/master/"
NN = {n: i for i, n in enumerate("c db d eb e f gb g ab a bb b".split())}
cache, out = Path(sys.argv[1]), Path(sys.argv[2])
cache.mkdir(parents=True, exist_ok=True)
out.mkdir(parents=True, exist_ok=True)


def get(url, limit=None):
    p = cache / urllib.parse.quote(url, safe="").replace("%", "_")[-110:]
    if not p.exists():
        req = urllib.request.Request(urllib.parse.quote(url, safe=":/"), headers={"User-Agent": "Mozilla/5.0"})
        if limit:
            req.add_header("Range", f"bytes=0-{limit}")
        for i in range(4):
            try:
                data = urllib.request.urlopen(req, timeout=60).read()
                break
            except Exception as e:
                if i == 3:
                    raise RuntimeError(url) from e
        p.write_bytes(data)
    return p


def pcm(path, ch):
    raw = subprocess.run([FF, "-v", "quiet", "-i", str(path), "-ac", str(ch), "-ar", str(SR), "-f", "f32le", "-"],
                         capture_output=True).stdout
    return np.frombuffer(raw[:len(raw) // (4 * ch) * 4 * ch], np.float32).reshape(-1, ch).astype(np.float64)


def shape(x, sec, fade):
    env = np.abs(x).max(1)
    on = int(np.argmax(env > env.max() * .02))
    x = x[max(0, on - 64):][:int(sec * SR)].copy()
    n = min(len(x), int(fade * SR))
    x[-n:] *= np.linspace(1, 0, n)[:, None] ** 2
    return x


def f0(x):
    s = x.mean(1)[int(.25 * SR):int(.25 * SR) + 16384]
    s = s - s.mean()
    n = len(s)
    f = np.fft.rfft(s * np.hanning(n), 2 * n)
    r = np.fft.irfft(np.abs(f) ** 2)[:n] / (np.arange(n, 0, -1) / n)
    lo, hi = int(SR / 2200), int(SR / 27)
    seg = r[lo:hi]
    m = seg.max()
    for i in range(1, len(seg) - 1):
        if seg[i] > .85 * m and seg[i] >= seg[i - 1] and seg[i] >= seg[i + 1]:
            a, b, c = seg[i - 1:i + 2]
            return SR / (lo + i + (a - c) / (2 * (a - 2 * b + c)))
    return 440.0


def mp3(x, kbps):
    return subprocess.run([FF, "-v", "quiet", "-f", "f32le", "-ar", str(SR), "-ac", str(x.shape[1]), "-i", "-",
                           "-c:a", "libmp3lame", "-b:a", f"{kbps}k", "-f", "mp3", "-"],
                          input=x.astype(np.float32).tobytes(), capture_output=True).stdout


def write(name, meta, items):
    blob, idx = b"", []
    for it in items:
        d = it.pop("data")
        it["at"], it["len"] = len(blob), len(d)
        blob += d
        idx.append(it)
    h = json.dumps({**meta, "samples": idx}, separators=(",", ":")).encode()
    (out / f"{name}.pack").write_bytes(struct.pack("<I", len(h)) + h + blob)
    print(name, len(items), "개", round((len(h) + len(blob)) / 1e6, 2), "MB", flush=True)


def tonal(name, jobs, ch, sec, kbps, target, src):
    """jobs: (url, 음높이, 세기층, 순번)"""
    def one(j):
        url, want, layer, rr = j
        x = shape(pcm(get(url, 1_700_000), ch), sec, .5)
        g = min(target / np.sqrt((x[:int(.6 * SR)] ** 2).mean()), .95 / np.abs(x).max())
        f = f0(x)
        m = 69 + 12 * np.log2(f / 440)
        m = want + ((m - want + 6) % 12 - 6)  # 옥타브는 파일 이름, 미세 음정은 잰 값
        return {"p": want, "tune": round(float(m - want), 3), "v": layer, "rr": rr, "data": mp3(x * g, kbps), "_f": f}
    with ThreadPoolExecutor(8) as ex:
        r = list(ex.map(one, jobs))
    for it in r:
        f = it.pop("_f")
        if it["rr"] == 0:
            print("  ", it["p"], it["v"], it["tune"], round(f, 1), round(440 * 2 ** ((it["p"] - 69) / 12), 1))
        if abs(it["tune"]) > .3:
            it["tune"] = 0
    write(name, {"src": src, "license": "CC0-1.0"}, r)


def piano():
    j = []
    for o in range(1, 8):
        for n, k in (("C", 0), ("E", 4), ("G#", 8)):
            if o == 7 and n != "C":
                continue
            for vl, v in ((2, 0), (4, 1)):
                j.append((VCSL + f"Chordophones/Zithers/Grand Piano, Steinway B/Sus/JHPiano_Sus_Close_{n}{o}_vl{vl}_rr1.wav",
                          k + 12 * (o + 1), v, 0))
    tonal("piano", j, 2, 4.2, 96, .16, "VCSL Grand Piano, Steinway B (Versilian Studios)")


def guitar():
    j = []
    for n in "e2 gb2 a2 c3 eb3 gb3 a3 c4 eb4 gb4 a4 c5 eb5 gb5 a5 c6".split():
        for layer, dyn, rrs in ((0, "p", 1), (1, "mf", 2), (2, "f", 2)):
            for r in range(rrs):
                j.append((SFZ + f"karoryfer.emilyguitar/master/notes/{n}_{dyn}_rr{r + 1}.wav",
                          NN[n[:-1]] + 12 * (int(n[-1]) + 1), layer, r))
    tonal("guitar", j, 1, 3.6, 64, .16, "Emilyguitar (Karoryfer Lecolds)")


def bass():
    j = []
    for n in "e2 gb2 a2 c3 eb3 gb3 a3 c4 eb4 gb4 a4".split():
        for layer, dyn, rrs in ((0, "p", 2), (1, "f", 3)):
            for r in range(rrs):
                j.append((SFZ + f"karoryfer.growlybass/master/sustain/{n}_{dyn}_rr{r + 1}.wav",
                          NN[n[:-1]] + 12 * int(n[-1]), layer, r))
    tonal("bass", j, 1, 3.2, 64, .22, "Growlybass (Karoryfer Lecolds)")


def drums():
    B = SFZ + "karoryfer.big-rusty-drums/main/Samples/"
    K = [(36, [("kick_24/kick/kick/k", 1), ("kick_24/kick/oh/k", .5)], (6, 10, 13), 1.1, .9),
         (38, [("snare_14/center/top/sn_center", 1), ("snare_14/center/oh/sn_center", .8)], (4, 7, 10), 1.2, .9),
         (42, [("hihat_14/tc/cl/ht_tc", .8), ("hihat_14/tc/oh/ht_tc", .6)], (3, 5, 7), .5, .55),
         (46, [("hihat_14/open/cl/ht_open", .8), ("hihat_14/open/oh/ht_open", .6)], (2, 4, 6), 2.2, .55),
         (48, [("tom_14/center/cl/t14", 1), ("tom_14/center/oh/t14", .6)], (2, 4, 6), 1.6, .9),
         (45, [("tom_15/center/cl/t15", 1), ("tom_15/center/oh/t15", .6)], (3, 5, 7), 1.7, .9),
         (41, [("tom_18/center/cl/t18", 1), ("tom_18/center/oh/t18", .6)], (3, 5, 8), 1.9, .9),
         (49, [("crash_17/cr/oh/cr", 1)], (2, 3, 5), 4.0, .7),
         (51, [("ride_22/rd/oh/rd", 1), ("ride_22/rd/cl/rd", .5)], (3, 6, 9), 2.8, .5)]
    jobs = [(p, parts, vl, li, rr, sec, pk) for p, parts, vls, sec, pk in K for li, vl in enumerate(vls) for rr in range(2)]

    def one(j):
        p, parts, vl, li, rr, sec, pk = j
        mix = np.zeros((int(6 * SR), 2))
        for path, w in parts:
            x = pcm(get(B + f"{path}_vl{vl}_rr{rr + 1}.flac"), 2)[:len(mix)]
            mix[:len(x)] += x / np.abs(x).max() * w
        mix = shape(mix, sec, min(.6, sec * .5))
        return {"p": p, "v": li, "rr": rr, "data": mp3(mix / np.abs(mix).max() * pk, 96)}
    with ThreadPoolExecutor(8) as ex:
        r = list(ex.map(one, jobs))
    write("drums", {"src": "Big Rusty Drums (Karoryfer Samples)", "license": "CC0-1.0"}, r)


for fn in sys.argv[3:] or ["piano", "guitar", "bass", "drums"]:
    globals()[fn]()
