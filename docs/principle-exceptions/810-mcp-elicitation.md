# MCP 서버의 입력 요청에 미문서화 `control_request{subtype:"elicitation"}`로 답한다

> 마지막 갱신: 2026-12-05
> 수정 이력은 이 파일을 고쳐 적지 말고 `git log -- docs/principle-exceptions/810-mcp-elicitation.md`로 확인한다.

- 관련 이슈: [#810](https://github.com/Swttch/swttch/issues/810)

## 어떤 원칙을 위반하는가

`CLAUDE.md`의 **★ 핵심 원칙** 중 **2번 「공식 지원 비의존」**이다. 요청과 응답의 모양은 `claude --help`에 없다.

## 무엇이 문제였나

MCP 서버는 도구를 실행하는 도중 사용자에게 입력을 물을 수 있다(`elicitation/create`). CLI는 `-p` 세션에서 이것을 호스트에게 `control_request`로 넘기고 답을 기다린다. 플러그인에는 답하는 코드가 없어서 턴이 끝나지 않고 `Working` 타이머만 돌았다.

CLI 2.1.334를 직접 실행해 확인했다. 도구 권한을 허용한 직후 요청이 왔고, 답하지 않으면 30초 동안 아무 출력도 없었다.

## 주고받는 모양 (CLI 2.1.334 실측)

- 요청(CLI → 호스트): `{subtype:"elicitation", mcp_server_name, message, mode:"form"|"url", requested_schema?, property_order?, url?, elicitation_id?}`
- 응답(호스트 → CLI): `control_response`의 `response`에 `{action:"accept"|"decline"|"cancel", content?}`
- 서버가 다른 경로로 입력을 받았을 때(CLI → 호스트): `{type:"system", subtype:"elicitation_complete", mcp_server_name, elicitation_id}`
- 호스트가 `subtype:"error"`로 답하면 CLI는 서버에 `cancel`을 전달한다.

## 선택지

| 방법 | 결과 |
|---|---|
| 답하지 않음 | 턴이 영원히 끝나지 않는다 |
| 항상 `error`로 거절 | 멈추지는 않지만 입력이 필요한 도구를 GUI에서 쓸 수 없다 |
| 공식 `Elicitation` 훅 | 설정 파일의 명령이 대신 답하는 장치다. 사용자에게 화면으로 묻는 용도가 아니다(시험하지는 않았다) |
| 이 요청에 답한다 | 터미널처럼 사용자가 직접 답한다. **예외** |

## 어느 기준으로 예외가 되는가

[README](./README.md)의 **기준 1(다른 대안이 없어 불가피한 경우)**. 판단은 사람이 했다.

## 범위

- 읽는 요청은 위의 모양뿐이고, 답은 사용자가 누른 것만 보낸다.
- 이 앱이 답할 줄 모르는 다른 `control_request`는 곧바로 `error`로 거절한다. 같은 모양의 멈춤을 막기 위한 것이다.
- 요청이 CLI에서 사라지면 입력 카드가 뜨지 않을 뿐 다른 기능은 그대로다.

## 이 예외가 정당하지 않게 되는 조건

- 호스트가 입력 요청에 답하는 문서화된 공식 방법이 생기는 경우.

## 사용자 판단

2026-12-05, [#810](https://github.com/Swttch/swttch/issues/810) 작업에서 원칙 예외 기록을 포함한 계획을 개발자(@yhk1038)에게 보고했고, 진행하라는 답을 받았다.
