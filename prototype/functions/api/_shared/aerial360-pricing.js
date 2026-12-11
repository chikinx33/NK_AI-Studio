// Aerial360(그림 한 장 → 360도 파노라마) 원가. 의존성 없음 — credit-rates.js·aerial360/_engine.ts·테스트가 함께 쓴다.
//
// 1) 360도 틀: Atlas openai/gpt-image-2/edit, quality high, 2560×1280.
//    실제 차감은 보낸 요청 그대로 받은 Atlas 공식 견적(calculate)으로 한다. 2026-12-11 견적 $0.19953(2560×1088 띠는 $0.155462).
//    예약은 입력 이미지 크기에 따른 차이를 넉넉히 덮도록 $0.30 으로 잡는다.
// 2) GPU 작업: Cloud Run Jobs nk-aerial360(asia-southeast1), L4 1개 + CPU 8 + 메모리 32GiB, 제한 15분(2026-12-12 엔케님 지시로 30분→15분, 사이트가 실행 때 timeout 으로 넘긴다).
//    공식 요금표(1등급 지역, 인스턴스 과금): L4(영역 중복 없음) $0.0001867/초, vCPU $0.000018/초, 메모리 $0.000002/GiB초.
//    싱가포르는 2등급 지역이라 더 비싸다. 2등급 단가를 공식 표에서 확인하지 못해 1.4배로 잡았다(추론).
//    실제 청구서가 나오면 TIER2_FACTOR 하나만 고친다.

export const AERIAL360_FRAME_MODEL = "openai/gpt-image-2/edit";
export const AERIAL360_FRAME_BOUND_USD = 0.3;

export const AERIAL360_GPU = Object.freeze({
  l4PerSec: 0.0001867,
  vcpuPerSec: 0.000018,
  gibPerSec: 0.000002,
  vcpu: 8,
  memGiB: 32,
  tier2Factor: 1.4,
  // 컨테이너가 뜨고 작업이 시간을 재기 시작하기 전까지도 과금된다(2026-12-11 실측 약 15초).
  startSec: 20,
  maxSec: 15 * 60,
});

/** GPU 작업 원가(USD). seconds 는 작업이 보고한 output.seconds.total. 0~제한 시간으로 자른다. */
export function aerial360GpuUsd(seconds) {
  const g = AERIAL360_GPU;
  const s = Math.min(g.maxSec, Math.max(0, Number(seconds) || 0)) + g.startSec;
  const perSec = (g.l4PerSec + g.vcpu * g.vcpuPerSec + g.memGiB * g.gibPerSec) * g.tier2Factor;
  return Math.round(perSec * s * 1e6) / 1e6;
}

/** 작업 한 번의 예약액(최대 원가): 제한 시간(15분)을 다 쓴 경우. */
export function aerial360GpuBoundUsd() {
  return aerial360GpuUsd(AERIAL360_GPU.maxSec);
}
