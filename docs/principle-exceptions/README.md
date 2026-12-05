# 원칙 예외 기록

> 마지막 갱신: 2026-09-05
> 수정 이력은 이 파일을 고쳐 적지 말고 `git log`로 확인한다.

`CLAUDE.md`의 **★ 핵심 원칙**은 원칙이다. 반드시 지켜야 하는 법칙과는 다르지만, 가능한 한
따라야 하는 기준선이며 기본값은 항상 "지킨다"이다.

다만 특수한 경우에 한해 원칙을 위반할 수 있다. 그런 위반은 **기억에서 사라지면 안 되므로**
이 폴더에 기록으로 남긴다.

## 예외가 될 수 있는 경우

다음 중 하나에 해당해야 한다.

- 다른 대안이 없어 불가피한 경우
- 원칙을 지키는 방법보다 예외의 방법이 지나치게 압도적으로 이득이 큰 경우 (그 판단은 사람이 한다)
- 원칙을 지키는 방법보다 예외의 방법이 기능을 구현하는 가장 근본적으로 정확한 방법인 경우

세 가지 모두 **사람이 판단한다.** 에이전트나 기여자가 "이득이 크다"거나 "이쪽이 더 정확하다"고
스스로 결론내어 원칙을 비켜가지 않는다. 판단의 근거를 갖추어 사람에게 가져가는 것까지가
에이전트의 일이다.

## 위반할 때 지켜야 하는 절차

1. **사용자의 직접적인 판단을 반드시 득한다.** 에이전트나 기여자가 스스로 판단해 원칙을
   위반하지 않는다.
2. **왜 그 판단을 했는지 이 폴더에 문서로 남긴다.** 커밋 대상이며, 파일명에 **이슈 또는 PR
   번호를 반드시 포함**한다. 문서 상단에는 마지막 갱신일시와, 수정 이력은 git으로 확인하라는
   문구를 넣는다.
3. **`CLAUDE.md`의 해당 원칙 바로 아래에 불렛포인트로 그 문서를 링크한다.** 원칙을 읽는
   사람이 예외의 존재를 같은 자리에서 보게 하기 위함이다.

## 파일명 규칙

```
NNN-짧은-주제.md      NNN = 이슈 또는 PR 번호
```

## 기록된 예외

- [363-mcp-status-control-request.md](./363-mcp-status-control-request.md) —
  MCP 서버 목록 조회에 미문서화 `control_request{subtype:"mcp_status"}`를 1순위로 사용
- [356-rewind-and-fork-hidden-cli-flags.md](./356-rewind-and-fork-hidden-cli-flags.md) —
  리와인드와 포크를 `--help`에 없는 CLI 플래그(`--rewind-files`, `--resume-session-at`)로 구현
- [474-effort-apply-flag-settings.md](./474-effort-apply-flag-settings.md) —
  실행 중인 CLI의 effort 변경에 미문서화 `control_request{subtype:"apply_flag_settings"}`를 먼저 사용
- [562-generate-session-title.md](./562-generate-session-title.md) —
  새 세션의 제목 생성에 미문서화 `control_request{subtype:"generate_session_title"}`를, 이름 변경에 `rename_session`을 사용
- [584-artifact-env-for-slides.md](./584-artifact-env-for-slides.md) —
  CLI를 띄울 때 문서화되지 않은 환경변수 `CLAUDE_CODE_ARTIFACT=1`을 주어 터미널처럼 `/slides`와 `Artifact` 도구를 받는다. 게시할 수 없는 환경(게이트웨이·클라우드 공급자·사용자가 끈 경우)에는 주지 않는다
- [593-attachments-env-for-sendfile.md](./593-attachments-env-for-sendfile.md) —
  CLI를 띄울 때 문서화되지 않은 환경변수 `CLAUDE_CODE_ATTACHMENTS_BY_PATH=1`을 주어 터미널처럼 `SendUserFile` 도구를 받는다
- [647-entrypoint-for-desktop-import.md](./647-entrypoint-for-desktop-import.md) —
  CLI를 띄울 때 문서화되지 않은 환경변수 `CLAUDE_CODE_ENTRYPOINT`에 우리 이름을 주어, 데스크탑의 "Claude Code CLI 세션 가져오기"가 플러그인 세션을 잡게 한다. 이미 쌓인 세션 기록의 `sdk-cli`도 사용자가 누를 때만 같은 이름으로 바꾼다
- [608-read-aloud-speech-endpoint.md](./608-read-aloud-speech-endpoint.md) —
  답변을 소리로 읽을 때 미문서화 음성 합성 엔드포인트 `wss://api.anthropic.com/api/ws/text_to_speech/text_stream`을 확장킷(`swttch-ext tts`)으로 부른다. 토큰은 확장킷 안에서만 쓰이고 플러그인은 소리만 받는다
- [697-cancel-async-message.md](./697-cancel-async-message.md) —
  아직 CLI가 읽지 않은 메시지의 「취소」에 `control_request{subtype:"cancel_async_message", message_uuid}`를 쓴다. 이미 CLI의 대기열에 있는 메시지를 뺄 공식 방법이 없어 폴백이 없고, CLI가 모르면 취소 아이콘만 거둔다
- [810-mcp-elicitation.md](./810-mcp-elicitation.md) —
  MCP 서버의 입력 요청에 `control_request{subtype:"elicitation"}`로 답한다
- [766-securestorage-dir-for-project-accounts.md](./766-securestorage-dir-for-project-accounts.md) —
  프로젝트별 계정의 로그인 저장 위치를 문서화되지 않은 환경변수 `CLAUDE_SECURESTORAGE_CONFIG_DIR`로 나눈다
