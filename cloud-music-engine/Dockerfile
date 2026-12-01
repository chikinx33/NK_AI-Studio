# 뮤직 엔진(Cloud Run Jobs nk-music-engine, L4 GPU). ACE-Step 1.5(MIT) 코드만 굽고, 가중치는 버킷을 읽기 전용으로 붙여 쓴다.
# CUDA 는 파이썬 torch 묶음에, 드라이버는 Cloud Run 에 들어 있다
FROM ubuntu:22.04
ARG ACESTEP_COMMIT=ca1e85fe9430179831e6bc6be790c332190a3866

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git build-essential libsndfile1 ffmpeg \
 && rm -rf /var/lib/apt/lists/*
COPY --from=ghcr.io/astral-sh/uv:0.7.22 /uv /bin/uv

WORKDIR /app
RUN git init -q . \
 && git fetch -q --depth 1 https://github.com/ACE-Step/ACE-Step-1.5.git "$ACESTEP_COMMIT" \
 && git checkout -q FETCH_HEAD && rm -rf .git
ENV UV_LINK_MODE=copy UV_NO_CACHE=1 UV_PYTHON_INSTALL_DIR=/opt/python
RUN uv python install 3.11 && uv sync --frozen --no-dev --python 3.11

COPY job.py /app/job.py
ENV ACESTEP_CHECKPOINTS_DIR=/tmp/checkpoints NK_MODELS_DIR=/models \
    HF_HUB_OFFLINE=1 TOKENIZERS_PARALLELISM=false PYTHONUNBUFFERED=1
CMD ["/app/.venv/bin/python", "/app/job.py"]
