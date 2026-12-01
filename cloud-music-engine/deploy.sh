#!/usr/bin/env bash
# 뮤직 엔진 굽기·배포: bash cloud-music-engine/deploy.sh (가중치를 채울 때만 --models 를 붙인다)
# L4 GPU 는 싱가포르를 쓴다(서울에는 없고, us-central1 은 이 프로젝트에 할당이 없다. 2026-12-02 확인). 작업이 떠 있는 동안만 과금되고 쉴 때는 0 이다.
set -euo pipefail
PROJECT=arboreal-lane-477616-d4
REGION=asia-southeast1
REPO=nk-music
JOB=nk-music-engine
BUCKET="nk-music-models-sg-${PROJECT}"
SA="nk-music-engine@${PROJECT}.iam.gserviceaccount.com"
DIR="$(cd "$(dirname "$0")" && pwd)"
TAG="$(git -C "$DIR" rev-parse --short HEAD)-$(date +%Y%m%d%H%M%S)"
IMAGE="${REGION}-docker.pkg.dev/${PROJECT}/${REPO}/engine:${TAG}"

gcloud artifacts repositories describe "$REPO" --project "$PROJECT" --location "$REGION" >/dev/null 2>&1 \
  || gcloud artifacts repositories create "$REPO" --project "$PROJECT" --location "$REGION" --repository-format docker
gcloud iam service-accounts describe "$SA" --project "$PROJECT" >/dev/null 2>&1 \
  || gcloud iam service-accounts create nk-music-engine --project "$PROJECT"
gcloud storage buckets describe "gs://$BUCKET" --project "$PROJECT" >/dev/null 2>&1 \
  || gcloud storage buckets create "gs://$BUCKET" --project "$PROJECT" --location "$REGION" --uniform-bucket-level-access --public-access-prevention
# 엔진 계정은 가중치 읽기만 한다. 곡은 사이트가 준 서명 주소로만 저장한다.
gcloud storage buckets add-iam-policy-binding "gs://$BUCKET" --member "serviceAccount:$SA" --role roles/storage.objectViewer >/dev/null

if [ "${1:-}" = "--models" ]; then
  gcloud builds submit --no-source --project "$PROJECT" --region "$REGION" --config "$DIR/models.cloudbuild.yaml" --substitutions "_BUCKET=$BUCKET"
fi

gcloud builds submit "$DIR" --project "$PROJECT" --region "$REGION" --tag "$IMAGE" --timeout 3600
# Git Bash 가 /models 를 윈도우 경로로 바꾸지 않게 이 인자만 뺀다
MSYS2_ARG_CONV_EXCL="volume=" gcloud run jobs deploy "$JOB" --project "$PROJECT" --region "$REGION" --image "$IMAGE" \
  --gpu 1 --gpu-type nvidia-l4 --no-gpu-zonal-redundancy --cpu 4 --memory 16Gi \
  --tasks 1 --parallelism 1 --max-retries 0 --task-timeout 1200 --service-account "$SA" --set-env-vars "NK_MODELS_BUCKET=$BUCKET" \
  --add-volume "name=models,type=cloud-storage,bucket=$BUCKET,readonly=true" --add-volume-mount "volume=models,mount-path=/models"
# 사이트 계정은 이 작업만 '재정의해 실행'할 수 있다
gcloud run jobs add-iam-policy-binding "$JOB" --project "$PROJECT" --region "$REGION" \
  --member="serviceAccount:imagen-worker@${PROJECT}.iam.gserviceaccount.com" --role=roles/run.jobsExecutorWithOverrides >/dev/null
for digest in $(gcloud artifacts docker images list "${REGION}-docker.pkg.dev/${PROJECT}/${REPO}/engine" --project "$PROJECT" --include-tags --format="value(version)" --filter="-tags:${TAG}"); do
  gcloud artifacts docker images delete "${REGION}-docker.pkg.dev/${PROJECT}/${REPO}/engine@${digest}" --project "$PROJECT" --delete-tags --quiet || true
done
echo "배포 완료: $IMAGE"
