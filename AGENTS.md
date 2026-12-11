# NK_Studio Agent Instructions

Before starting work in this repository, read these files first:

- `.trae/rules/nk-ai-studio.md`
- `.trae/rules/prompt-rules.md`
- `director/HANDOVER.md` — NK 디렉터(Cloud Run nk-director + Claude Managed Agents) 구조·운영·남은 작업. 디렉터·영상 생성·편집기 타임라인·Claude 인증·크레딧 관련 작업 전에 읽는다.

Working rules for this repository:

- Treat `AGENTS.md` itself as the first repository-specific instruction file, then read the files listed above.
- Treat `.trae/rules/nk-ai-studio.md` as the primary project rule document.
- Check for UTF-8 encoding issues and Korean text corruption before making or evaluating changes.
- If text appears garbled, call that out explicitly and avoid assuming the source content is correct.
- When reading Korean text files in the terminal, prefer explicit UTF-8 decoding instead of relying on the shell default.
- On Windows/PowerShell, assume `Get-Content` default output can misrender UTF-8 without BOM; verify with `-Encoding utf8` or byte-level inspection before concluding the file is corrupted.
- If a file displays garbled Korean but raw bytes are valid UTF-8, treat it as a decoding problem first and fix the repository/editor settings before editing content.
- When creating or normalizing Korean text files, prefer UTF-8 with BOM in this repository unless an existing file is already consistently managed another way.
- After any code change, update the app version as required by the project rules.
- After repository work, commit, push, and deploy the latest testable state without asking for separate approval. The user has granted standing authorization for this project's development releases, including related source, tests, documentation, version/cache updates, and generated build assets, regardless of file count.
- Use the existing production release path: push `main` to GitHub, then verify the resulting Cloudflare Pages deployment at `https://nkstudio.org`. Do not report deployment complete until the live version and changed assets are verified.
- If tests, authentication, deployment, or automatic approval review actually block release, resolve the blocker where possible and report the exact remaining blocker. Do not interpret a prior file count as a limit on this standing authorization.
- Prefer understanding the root cause of issues before applying localized fixes.
- 360 배경(Aerial360, `prototype/aerial360.html`, `prototype/js/aerial360/`, `/api/aerial360/run`)은 회원에게 열려 있다(2026-12-11 엔케님 「56C로 공개」, 끄려면 `run.ts`의 `OPEN_TO_MEMBERS`). 연결 약속의 원본은 `F:\NKW\App\Aerial360\docs\NK연동.md`(엔진·Cloud Run 작업 `nk-aerial360`은 그 저장소가 맡는다). 틀 프롬프트는 엔진의 `ENGINE_PROMPT`와 같아야 하고(시험이 비교). GPU 단가는 `_shared/aerial360-pricing.js` 한 곳. **이 화면을 고치면 PC판(`F:\NKW\App\Aerial360\web`)도 함께 고친다**(엔케님 2026-12-11 지시, 지시가 한쪽만 말해도 두 판을 같이 맞춘다).
- AI 뮤직(`prototype/ai-music.html`, `prototype/js/music/`, `/api/music-studio/songs`, 마스터 전용 `/ai-music`)은 1단계 초안이며 이 저장소에서 계속 개발 중이다. 클라우드 노래 엔진(`cloud-music-engine/`)은 아직 작곡 화면에 연결되지 않았고, 유료 생성·새 라이브러리 도입은 사용자 승인 뒤에 한다.

## Imported Claude Cowork project instructions

### 역할 분담
- Cowork: 기획, 웹페이지 일감, Code 에게 전달할 작업 요청서 작성.
  요청서는 한 번에 복사·붙여넣기 가능한 하나의 블록으로 작성한다.
  Cowork 는 저장소 코드를 직접 수정하지 않는다.
- NK(사용자): 컨펌, 승인, 로그인 등 결정적 권한.
- Code: 코딩.
