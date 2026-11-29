# 프로젝트에서 도구 허용하기, 명령 규칙 고르기, 허용한 규칙 지우기

> Languages: [English](./en.md) · **한국어**
>
> 이슈: [#777](https://github.com/Swttch/swttch/issues/777)

## 무엇이 바뀌었나

Claude가 권한을 물을 때 **"이 프로젝트에서 허용"** 으로 답할 수 있습니다. 답은 프로젝트의 설정 파일에 저장되므로, 다음 세션에서도 같은 것을 다시 묻지 않습니다. 이전에는 대부분의 도구에서 가장 오래가는 답이 세션이 끝날 때까지였습니다.

- 권한 카드(일반·생각·자세히 보기)와 클래식 보기의 확인창이 모두 이 답을 제공합니다.
- 셸 명령은 **어디까지 허용할지** 고를 수 있습니다. 제안된 규칙, 그 도구의 모든 명령어, 또는 직접 쓴 규칙입니다.
- **설정 → 권한** 에서 허용한 규칙을 모두 보고 지울 수 있습니다.

## 이 프로젝트에서 도구 허용하기

카드의 **▾** 메뉴를 엽니다. **이번 세션에서 모든 … 허용** 아래에 **이 프로젝트에서 모든 … 허용** 이 있고, 어디에 저장되는지가 함께 적혀 있습니다.

![MCP 도구 권한 카드의 메뉴. "Allow once", "Allow all Demo Notes [echo_value] this session", "Allow all Demo Notes [echo_value] in this project"(아래에 "Saves to local project settings"), "Allow and switch to Auto"가 있습니다.](./assets/tool-menu.png)

**항상 허용** 이 카드의 첫 번째 버튼일 때는, 버튼에 마우스를 올리면 무엇이 어디에 저장되는지 정확히 볼 수 있습니다.

!["Allow Claude to use Demo Notes [echo_value]?" 카드의 "Always allow" 버튼 위에 "Yes, allow all Demo Notes [echo_value] in this project", "Saves to local project settings"라는 설명 말풍선이 떠 있습니다.](./assets/always-allow-tooltip.png)

이 줄은 **Claude Code가 저장할 규칙을 제안할 때** 나옵니다. 규칙이 덮는 범위는 요청에 따라 다릅니다.

| 요청 | 저장되는 것 |
|---|---|
| MCP 서버의 도구 | 그 도구 하나, 모든 사용 |
| 웹 검색 | 웹 검색, 모든 사용 |
| 웹 페이지 | 그 사이트(도메인)의 페이지 |
| 셸 명령 | 그 명령, 또는 직접 고른 범위(아래 참고) |

규칙은 프로젝트 폴더의 `.claude/settings.local.json` 에 저장됩니다. 터미널의 `claude` 명령이 쓰는 파일과 같으므로, 여기서 저장한 규칙은 터미널에서도 지켜지고 터미널에서 저장한 규칙도 여기서 지켜집니다. 이 파일은 개인용이라 보통 git에 올리지 않습니다.

CLI가 사용자 설정에 저장하자고 제안하는 경우에는 줄에 **모든 프로젝트에서** 라고 표시됩니다.

## 명령은 어디까지 허용할지 고르기

**Bash** 와 **PowerShell** 은 줄 안의 규칙 이름이 버튼입니다.

![명령 권한 카드의 메뉴. "Allow Bash(touch demo-note.txt) in this project" 줄에서 규칙 이름이 드롭다운 버튼입니다.](./assets/command-menu.png)

누르면 세 가지가 나옵니다.

- **제안된 규칙.** Claude Code가 제안한 것이며, 흔히 그 명령 그대로입니다.
- **모든 Bash(또는 PowerShell) 명령어.**
- **사용자 정의…** 직접 쓰는 규칙입니다.

![규칙 이름 아래에 열린 목록. "Close", 체크 표시가 있는 "Bash(touch demo-note.txt)", "all Bash commands", "Custom…"이 있습니다.](./assets/rule-list.png)

**← 닫기** 는 아무것도 바꾸지 않고 돌아갑니다.

### 직접 규칙 쓰기

**사용자 정의…** 를 고르면 `Bash(` 와 `)` 사이에 입력칸이 열리고, 줄여 쓰기 쉽도록 제안된 규칙이 채워져 있습니다. `*` 는 아무 글자나 뜻하므로 `touch *` 는 모든 `touch` 명령을 허용합니다. **적용** 을 누른 다음, 줄을 선택해 답합니다.

![직접 규칙 입력칸 "Bash( touch * )"와 "Apply" 버튼, 안내 "* stands for any text. Example: touch *"가 있습니다.](./assets/custom-rule.png)

- 빈 규칙이나 `*` 하나만 쓴 규칙은 적용할 수 없습니다. Claude Code가 둘 다 저장하지 않기 때문입니다. 전부 허용하려면 목록에서 **모든 명령어** 를 고릅니다.
- 긴 규칙은 줄에서 잘려 보입니다. 마우스를 올리거나 목록을 열면 전부 읽을 수 있고, 입력칸에서는 줄이 바뀝니다.

### 모든 명령어 허용은 한 번 더 묻습니다

!["Always allow every Bash command?" 확인창. 파일을 지우거나 바꾸는 명령까지 묻지 않고 실행된다는 것, 로컬 프로젝트 설정에 저장된다는 것, "Settings > Permissions"에서 지울 수 있다는 것이 적혀 있고 "Cancel"과 "Allow" 버튼이 있습니다.](./assets/every-command-confirm.png)

**취소** 는 카드로 돌아갑니다. 아무것도 답하거나 저장하지 않습니다.

## 클래식 보기

클래식 확인창에서는 같은 답이 세션 선택지 다음의 **세 번째 항목** 입니다. 숫자 키는 전처럼 동작합니다.

![클래식 확인창 "Run this command?". "1 Yes", "2 Yes, allow all commands this session", "3 Yes, allow Bash(cp README.md demo-copy.m…) in this project", "4 No"가 있습니다.](./assets/classic-prompt.png)

명령의 경우 규칙 이름을 누르면 그 줄 안에서 같은 목록이 열립니다. 목록이나 입력칸이 열려 있는 동안에는 숫자 키와 **Enter** 가 확인창에 답하지 않으며, **Esc** 는 먼저 목록을 닫습니다. **Esc** 를 한 번 더 누르면 거부합니다.

## 허용한 규칙 보고 지우기

**설정 → 권한 → 허용된 도구** 에 규칙이 저장된 파일별로 나옵니다. 줄의 휴지통 버튼을 누르고 확인하면 지워지고, Claude가 다음에 그 도구를 쓸 때 다시 묻습니다.

![허용된 도구 목록. 로컬 프로젝트 설정 아래에 "mcp__demo_notes__echo_value"와 "Bash(touch *)", 사용자 설정 아래에 "Bash(npm:*)"와 "Bash(pnpm:*)"가 있고 줄마다 휴지통 버튼이 있습니다.](./assets/settings-allowed-tools.png)

- **프로젝트 설정** 탭은 그 프로젝트에 적용되는 모든 파일을 보여 줍니다. 로컬 프로젝트 파일, 프로젝트 파일, 사용자 파일입니다.
- **사용자 설정** 탭은 사용자 파일만 보여 줍니다.
- 파일을 읽을 수 없으면 이유를 알려 줍니다.

터미널 `/permissions` 의 **Allow** 탭과 같은 목록입니다.

## 눌러도 소용없는 선택지는 숨깁니다

세션 동안 허용해도 다시 묻는 요청이 있습니다. Claude Code가 보호하는 파일(`.vscode`, `.mcp.json` 등), 직접 만든 **ask** 규칙에 걸린 요청, 훅이 묻게 한 요청입니다. 이런 요청에는 카드, 클래식 확인창, 변경 내용 검토 창의 **모든 편집 허용** 어디에도 세션 선택지가 나오지 않습니다. 한 번씩 답합니다. `.claude` 폴더의 파일은 전용 선택지인 [이번 세션에서 그 폴더 편집 허용](../106-desktop_style_permission_cards/ko.md)을 그대로 제공합니다.

## 하지 않는 것

- **설정 → 권한에서는 규칙을 지우기만 합니다.** 추가하거나 고칠 수는 없습니다. 규칙은 권한 요청에서 추가하거나, 터미널의 `/permissions` 또는 설정 파일을 직접 편집해 추가합니다.
- **직접 쓴 규칙은 쓴 그대로 저장됩니다.** Claude Code는 그 규칙이 실제로 걸릴 수 있는지 확인하지 않습니다. 괄호의 짝이 맞지 않는 규칙은 저장되지만 아무것도 허용하지 않습니다.
- **`&&` 로 이은 명령.** 이어 쓴 줄 전체를 규칙으로 하면 정확히 그 줄만 허용됩니다. `touch a.txt && touch *` 처럼 일부만 넓히는 것은 동작하지 않습니다. `touch *` 하나는 `touch` 명령끼리 이은 명령의 각 부분을 덮습니다.
- **파일 편집** 은 기존 선택지(편집 수락 모드, 이번 세션에서 모든 편집 허용)를 그대로 씁니다. Claude Code가 규칙을 제안하지 않으면 "이 프로젝트에서" 줄은 없습니다.
- Claude Code가 항상 물어야 한다고 표시한 도구에는 "이 프로젝트에서" 줄이 없습니다.
