"""뮤직 엔진 작업 하나(Cloud Run Jobs). 사이트가 NK_RUN_ID·NK_SESSION_TOKEN·NK_SITE_ORIGIN 을 넘겨 실행한다.

입력 받기 -> 모델 올리기 -> 곡 만들기 -> 서명 주소로 저장 -> 완료 보고. 실패하면 이유를 보고하고 1 로 끝난다.
"""
import json
import os
import pathlib
import shutil
import sys
import threading
import time
import urllib.error
import urllib.request

ORIGIN = os.environ.get("NK_SITE_ORIGIN", "https://nkstudio.org").rstrip("/")
RUN_ID = os.environ.get("NK_RUN_ID", "")
TOKEN = os.environ.get("NK_SESSION_TOKEN", "")
MODELS = pathlib.Path(os.environ.get("NK_MODELS_DIR", "/models"))
CHECKPOINTS = pathlib.Path(os.environ.get("ACESTEP_CHECKPOINTS_DIR", "/tmp/checkpoints"))
WORK = pathlib.Path("/tmp/work")
API = "/api/music-studio/run"
MODEL_DIRS = {"turbo": "acestep-v15-turbo", "base": "acestep-v15-base"}
BASE_ONLY = {"extract", "lego", "complete"}
TASKS = {"text2music", "cover", "repaint"} | BASE_ONLY
# 이보다 큰 파일(가중치)만 버킷을 바로 읽고, 나머지는 복사한다(엔진이 모델 코드 파일을 고쳐 쓴다).
LINK_OVER = 20_000_000
state = {"status": "running", "phase": "start"}


def call(method, path, body=None, timeout=30):
    req = urllib.request.Request(
        ORIGIN + path, method=method,
        data=None if body is None else json.dumps(body).encode(),
        headers={"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json", "User-Agent": "nk-music-engine"})
    with urllib.request.urlopen(req, timeout=timeout) as res:
        return json.load(res)


def report(**patch):
    state.update(patch)
    for attempt in range(3):
        try:
            call("POST", API, {"action": "report", "runId": RUN_ID, **state})
            return
        except urllib.error.HTTPError as error:
            if error.code in (404, 409):
                return
            print("report failed:", error.code)
        except Exception as error:  # 보고 한 번이 실패해도 작업은 이어간다
            print("report failed:", error)
        time.sleep(2 * (attempt + 1))


def link_models():
    for src in MODELS.rglob("*"):
        if not src.is_file():
            continue
        dst = CHECKPOINTS / src.relative_to(MODELS)
        dst.parent.mkdir(parents=True, exist_ok=True)
        if src.stat().st_size > LINK_OVER:
            dst.symlink_to(src)
        else:
            shutil.copyfile(src, dst)


def build_params(task, opts, src):
    """사이트가 준 값을 엔진 값으로 바꾼다. 모르는 이름은 넘기지 않는다."""
    if task not in TASKS:
        raise ValueError(f"unknown task: {task}")
    if task != "text2music" and not src:
        raise ValueError("source audio required")
    model = "base" if task in BASE_ONLY or opts.get("model") == "base" else "turbo"
    out = {
        "task_type": task, "src_audio": src,
        "caption": str(opts.get("caption") or "")[:512],
        "lyrics": str(opts.get("lyrics") or "")[:4096],
        "instrumental": bool(opts.get("instrumental")),
        "vocal_language": str(opts.get("language") or "ko"),
        "thinking": task == "text2music",
        "use_cot_caption": False, "use_cot_language": False,
        "inference_steps": 8 if model == "turbo" else 50,
    }
    if opts.get("bpm"):
        out["bpm"] = max(30, min(300, int(opts["bpm"])))
    if opts.get("key"):
        out["keyscale"] = str(opts["key"])[:20]
    if task == "text2music":
        out["duration"] = max(10.0, min(300.0, float(opts.get("durationSec") or 120)))
    if task == "cover":
        out["audio_cover_strength"] = max(0.0, min(1.0, float(opts.get("coverStrength", 1.0))))
    if task == "repaint":
        start, end = float(opts.get("start", 0)), float(opts.get("end", -1))
        if end != -1 and end <= start:
            raise ValueError("repaint range is empty")
        out.update(repainting_start=start, repainting_end=end)
    if opts.get("instruction"):
        out["instruction"] = str(opts["instruction"])[:300]
    return model, out


def main():
    job = call("GET", f"{API}?id={RUN_ID}&job=1")
    opts = job.get("options") or {}
    WORK.mkdir(parents=True, exist_ok=True)
    src = None
    if job.get("sourceUrl"):
        src = str(WORK / "source.wav")
        with urllib.request.urlopen(job["sourceUrl"], timeout=120) as res, open(src, "wb") as f:
            shutil.copyfileobj(res, f)
    model, params = build_params(str(job["task"]), opts, src)

    report(phase="load")
    t0 = time.time()
    link_models()
    import torch
    from acestep.handler import AceStepHandler
    from acestep.inference import GenerationConfig, GenerationParams, generate_music
    from acestep.llm_inference import LLMHandler
    if not torch.cuda.is_available():
        raise RuntimeError("GPU not available")
    dit = AceStepHandler()
    msg, ok = dit.initialize_service(project_root="/app", config_path=MODEL_DIRS[model], device="cuda")
    if not ok:
        raise RuntimeError(f"model load failed: {msg}")
    llm = LLMHandler()
    if params["thinking"]:
        msg, ok = llm.initialize(checkpoint_dir=str(CHECKPOINTS), lm_model_path="acestep-5Hz-lm-1.7B", backend="pt", device="cuda")
        if not ok:
            raise RuntimeError(f"LM load failed: {msg}")
    load_sec = round(time.time() - t0, 1)

    report(phase="generate")
    t0 = time.time()
    seed = opts.get("seed")
    config = GenerationConfig(batch_size=1, audio_format="wav", use_random_seed=seed is None,
                              seeds=None if seed is None else [int(seed)])
    result = generate_music(dit, llm, params=GenerationParams(**params), config=config, save_dir=str(WORK / "out"))
    if not result.success or not result.audios:
        raise RuntimeError(result.error or result.status_message or "no audio returned")
    audio = pathlib.Path(result.audios[0]["path"]).read_bytes()
    gen_sec = round(time.time() - t0, 1)

    report(phase="save")
    put = urllib.request.Request(job["uploadUrl"], data=audio, method="PUT", headers={"Content-Type": "audio/wav"})
    urllib.request.urlopen(put, timeout=180).close()
    return {"loadSec": load_sec, "generateSec": gen_sec, "bytes": len(audio), "model": model,
            "vramGb": round(torch.cuda.max_memory_allocated() / 1e9, 1)}


def heartbeat(stop):
    while not stop.wait(30):
        report()


def run():
    stop = threading.Event()
    thread = threading.Thread(target=heartbeat, args=(stop,), daemon=True)
    thread.start()
    try:
        final = {"status": "done", "output": main()}
        print("done", final["output"])
    except Exception as error:
        import traceback
        traceback.print_exc()
        final = {"status": "error", "error": f"{type(error).__name__}: {error}"[:1500]}
    # 늦게 나간 '진행 중' 보고가 마지막 보고를 덮지 않게 먼저 멈춘다
    stop.set()
    thread.join(timeout=100)
    report(**final)
    return 0 if final["status"] == "done" else 1


if __name__ == "__main__":
    sys.exit(run())
