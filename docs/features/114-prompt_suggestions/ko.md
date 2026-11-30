# 프롬프트 제안: Claude가 짐작한 다음 말을 키 하나로 받기

> 언어: [English](./en.md) · **한국어**

## 무엇이 달라졌나

Claude가 답한 뒤 입력창에 **다음에 보낼 말의 제안**이 흐린 글씨로 나타날 수 있습니다. 키 하나를 누르면 제안이 보통 글이 되고, 그대로 보내거나 고쳐서 보냅니다. 터미널의 `claude` 명령에 있는 [prompt suggestions](https://code.claude.com/docs/en/interactive-mode#prompt-suggestions) 기능이며, 설정도 같은 것을 씁니다.

- 제안 문장은 Claude Code가 만듭니다. 플러그인은 제안을 요청해서 보여 줍니다.
- `/rename ` 뒤에 흐리게 보이던 제목도 같은 방식으로 바뀌었고, 방향키로도 받을 수 있게 됐습니다.
- 클래식 보기와 일반·생각·자세히 보기에서 모두 동작합니다.

## 제안 받기

![답변 아래의 입력창에 흐린 글씨 "apply that change to math.ts"와 "(Tab to accept)"가 보인다.](./assets/suggestion.png)

**Tab** 또는 **오른쪽 방향키**(화면이 오른쪽에서 왼쪽으로 쓰는 언어면 왼쪽 방향키)를 누릅니다. 흐린 글씨가 보통 글이 되고 커서는 글 끝에 놓입니다. **Enter**로 보내거나, 먼저 고칩니다.

![Tab을 누른 뒤의 입력창. "apply that change to math.ts"가 커서가 있는 보통 글이 됐고 보내기 버튼이 나타났다.](./assets/accepted.png)

- **Enter는 제안을 받지 않습니다.** 직접 받지 않은 글은 보내지지 않습니다.
- 키는 커서가 글 끝에 있고 Shift, Ctrl, Option/Alt, Cmd를 함께 누르지 않을 때 동작합니다. 함께 누르면 원래 하던 일을 합니다.
- 받은 제안은 **실행 취소**로 되돌립니다.
- 긴 제안은 다음 줄로 넘어가고, 직접 입력한 글처럼 입력창이 커집니다.

## 휴대폰과 태블릿

터치 화면에는 Tab 키가 없으므로 마이크 옆에 화살표 버튼이 나타납니다. 누르면 제안을 받습니다.

![휴대폰 화면. 흐린 제안 "apply that change to math.ts"가 두 줄로 넘어가 있고, 아랫줄에 더하기 버튼, 화살표 버튼, 마이크 버튼이 있다.](./assets/phone.png)

## 숨었다가 다시 나타나는 때

- **글을 입력하면** 제안이 숨습니다.
- **입력한 글을 지우면** 다시 보입니다.
- **메시지를 보내면** 사라집니다. 다음 답변 뒤에 새 제안이 올 수 있습니다.
- **새로고침하거나** 같은 세션을 다른 탭에서 열어도 마지막 제안이 남아 있습니다. 플러그인의 백엔드가 다시 시작되면 사라집니다.
- 받아쓰기를 하는 동안에는 보이지 않습니다.

## 어떤 답변에는 제안이 없는 이유

답변마다 제안을 만들지 Claude Code가 정하므로 **제안이 없는 답변이 있습니다.** [공식 문서](https://code.claude.com/docs/en/interactive-mode#prompt-suggestions)에는 오류 뒤, 계획 모드, 사용 한도에 가까울 때처럼 건너뛰는 경우가 적혀 있습니다. 제안은 답변이 끝나고 잠시 뒤에 도착합니다.

## 끄기

**설정 → 일반 → 입력창 → 프롬프트 제안.** 기본값은 켜짐입니다.

![설정 항목 "Prompt suggestions": "Show a suggested next prompt in the message box after Claude replies. Suggestions add a little to your usage. Key: promptSuggestionEnabled", 스위치가 켜져 있다.](./assets/settings.png)

- Claude Code의 `promptSuggestionEnabled` 설정 그대로입니다. 터미널에서 끄면 여기서도 꺼지고, 여기서 끄면 터미널에서도 꺼집니다.
- 사용자 전체에 적용하거나, **프로젝트 설정** 탭에서 프로젝트 하나에만 적용할 수 있습니다.
- **끄면 화면에는 바로 적용됩니다.** 보이던 제안이 사라집니다.
- 이미 실행 중인 대화는 **다음 메시지**부터 바뀐 설정을 따릅니다. 플러그인이 해당 대화의 Claude Code를 다시 띄우고 대화는 이어집니다. Claude가 아직 답하는 중이거나, 사용자의 답을 기다리는 중이거나, 예약 작업이나 백그라운드 작업이 있으면 다시 띄우기는 더 나중의 메시지로 미뤄집니다.

제안은 작은 요청을 하나 더 보내므로 사용량이 조금 늘어납니다. 설정을 끄면 요청도 멈춥니다.

## `/rename` 뒤의 제목

`/rename `을 입력하면 현재 세션 제목이 흐리게 나타납니다. **Tab**이나 방향키로 받은 뒤 고칩니다.

![입력창의 "/rename " 뒤에 흐린 세션 제목 "Math.ts add non-number validation"과 "(Tab to accept)"가 보인다.](./assets/rename.png)

## 하지 않는 것

- **제안을 직접 요청할 수 없습니다.** 커맨드 메뉴에는 켜고 끄는 스위치가 없습니다.
- 제안은 대화 기록에 **저장되지 않습니다.**
- `--prompt-suggestions` 옵션을 모르는 **옛 Claude Code**에서는 제안이 나오지 않습니다. 다른 기능은 전과 같습니다.
- **`CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION`**: Claude Code는 이 환경변수가 설정보다 우선합니다. 플러그인은 설정이 꺼져 있으면, 환경변수가 제안을 켜도 보여 주지 않습니다.
