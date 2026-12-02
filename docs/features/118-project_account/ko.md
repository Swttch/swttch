# 프로젝트마다 Claude 계정 따로 쓰기

> 언어: [English](./en.md) · **한국어**

## 달라진 점

지금까지는 컴퓨터의 모든 프로젝트가 같은 계정, 곧 지금 로그인한 계정으로 Claude와 이야기했습니다. 회사 두 곳에서 일하거나 개인 계정과 회사 계정을 함께 쓰는 사람은 프로젝트를 바꿀 때마다 계정을 전환해야 했고, 두 프로젝트의 IDE 창을 동시에 열어도 두 계정을 같이 쓸 수 없었습니다 ([#766](https://github.com/Swttch/swttch/issues/766)).

이제 프로젝트에 전용 계정을 줄 수 있습니다. 그 프로젝트의 대화는 전용 계정으로 진행되고, 다른 프로젝트의 대화는 지금처럼 로그인한 계정을 씁니다. 나눠지는 것은 계정뿐입니다. 설정과 지난 대화는 하나의 Claude 폴더에 그대로 모여 있습니다.

## 프로젝트에 전용 계정 주기

방법은 두 곳에 있고 하는 일은 같습니다.

**채팅 상단의 계정 버튼**(상단바 오른쪽의 동그란 그림)을 누르면 열리는 메뉴의 아래쪽에 **이 프로젝트 전용 계정 연결…** 이 생겼습니다.

**설정 → 계정 및 풀**에는 저장된 계정 목록 위에 **이 프로젝트의 계정** 상자가 있습니다.

![설정의 계정 및 풀 화면 맨 위에 있는 "Account for this project" 상자와 단추 하나, "Connect an account for this project…".](./assets/settings-without-account.png)

1. **이 프로젝트 전용 계정 연결…** 을 누르고 계정 이름을 정합니다. 폴더 이름이 기본값으로 들어가며, 로그인이 이메일을 앱에 알려 주지 않기 때문에 이름은 사용자가 알아보려고 붙이는 이름표일 뿐입니다.
2. **브라우저에서 로그인** 을 누릅니다. 브라우저 창이 열리면 이 프로젝트에서 쓸 Claude 계정으로 로그인해 승인합니다. 터미널은 필요 없습니다.
3. 창이 저절로 닫히고, 프로젝트에 전용 계정이 생깁니다.

![대화 상자 "Account for this project". "Sign in with the Claude account this project should use. A browser window opens; no terminal is needed." 문구, "Work"가 들어 있는 "Account name" 칸, "Open the browser to sign in" 단추.](./assets/connect-dialog.png)

브라우저가 플러그인이 도는 컴퓨터와 다른 컴퓨터에 있으면(원격 환경) 대화 상자에 로그인 주소와, 브라우저가 보여 주는 코드를 넣는 칸도 함께 나옵니다.

## 연결한 뒤의 모습

계정 버튼에는 로그인한 계정이 아니라 전용 계정 이름의 첫 글자가 나오고, 메뉴에는 이름과 "이 프로젝트에만 적용된다"는 표시가 나옵니다.

![계정 메뉴의 윗부분. 링크 아이콘, "Work", "This project only" 표시, "This project uses its own account, so the saved accounts below are not used here." 문장.](./assets/menu-project-account.png)

그 아래 저장된 계정들은 보이기만 하고 여기서는 고를 수 없습니다. 고르면 다른 프로젝트가 쓰는 로그인이 바뀌는데, 전용 계정을 둔 프로젝트에서 그럴 일은 없기 때문입니다. **계정 추가** 와 **계정 관리** 는 그대로 쓸 수 있고, 여전히 로그인한 계정을 대상으로 합니다.

![계정 메뉴의 아래쪽 줄들. "Reconnect this project's account…", "Disconnect this project's account", "Add account", "Manage accounts".](./assets/menu-actions.png)

설정에서는 상자에 계정과 단추 두 개가 나옵니다.

![링크 아이콘, "Work", "This project only" 표시, "Reconnect this project's account…"와 "Disconnect this project's account" 단추가 있는 "Account for this project" 상자.](./assets/settings-with-account.png)

**전용 계정 해제** 를 누르면 프로젝트가 다시 로그인한 계정을 따릅니다. 이미 진행 중인 대화는 시작할 때의 계정을 유지하고, 바뀐 계정은 다음 대화부터 적용됩니다.

## 이 컴퓨터에서 로그인 화면을 못 띄울 때

브라우저 로그인은 플러그인이 Claude Code의 로그인 화면을 보이지 않는 작은 터미널에서 띄워야 가능합니다. 이것을 거부하는 컴퓨터가 있습니다. Windows의 스마트 앱 컨트롤이 켜져 있으면 서명되지 않은 보조 파일을 막는데, 우리가 확인한 경우가 이것입니다. 이때는 대화 상자가 토큰을 묻는 화면으로 바뀝니다.

![토큰을 묻는 "Account for this project" 대화 상자. "This computer cannot start the sign-in screen from here. Run `claude setup-token` in a terminal once and paste the token below." 문구, "Account name"과 "Token" 칸, "Save" 단추.](./assets/connect-dialog-token.png)

아무 터미널에서 `claude setup-token` 을 한 번 실행하고 브라우저에서 승인한 뒤, 출력되는 토큰을 붙여 넣으면 됩니다. 앱은 Claude 토큰의 모양인지 확인한 뒤 같은 방식으로 저장합니다. 터미널이 필요한 경우는 이것 하나뿐입니다.

## 토큰은 어디에 보관되나

토큰은 `~/.claude-code-gui/project-accounts.json` 에 저장됩니다(`CCG_HOME` 을 지정했으면 그 폴더). macOS와 Linux에서는 본인만 읽을 수 있습니다. 프로젝트 폴더에는 저장되지 않아서 실수로 커밋할 수 없고, 화면에도 전달되지 않습니다. 이 토큰은 1년간 유효한 Claude Code용 장기 토큰입니다.

## 한계

- **사용량 수치.** 이 종류의 토큰은 대화는 되지만 요금제 사용량은 읽지 못합니다. Claude Code에서 `/usage` 를 실행해도 이 토큰으로는 수치가 나오지 않습니다. 프로젝트 전용 계정의 사용량 수치는 비어 있을 수 있습니다.
- **쓸 수 없게 된 토큰.** [claude.ai/settings/claude-code](https://claude.ai/settings/claude-code)에서 토큰을 폐기했거나 만료되면, 로그인한 계정이 있을 때 Claude Code가 조용히 그 계정으로 되돌아갈 수 있습니다. 그러면 프로젝트는 알리지 않고 로그인한 계정으로 답합니다. 계정 이름표와 실제 답하는 계정이 맞지 않는 것 같으면 **전용 계정 다시 연결…** 을 쓰세요.
- **이름은 사용자가 정한 것.** 로그인이 계정 이메일을 앱에 알려 주지 않으므로 메뉴의 이름은 입력한 그대로입니다.
- **세션·설정·기록은 공유.** 이것이 이 기능의 목적이지만, 두 계정의 대화가 같은 Claude 폴더에 함께 쌓인다는 뜻이기도 합니다.

## 확인한 방법

개발용 브라우저에서 프로젝트 하나에 전용 계정을 주고 다른 프로젝트는 그대로 두었더니, 다른 프로젝트는 저장된 로그인으로, 첫 프로젝트는 전용 토큰으로 답했습니다. 해제하자 첫 프로젝트가 로그인한 계정으로 돌아왔고("이 프로젝트가 전역 로그인을 따릅니다" 안내), Claude 토큰이 아닌 값은 "Claude 토큰 형식이 아닙니다." 로 거절되었습니다. 보조 파일이 막힌 컴퓨터에서 토큰 입력 화면도 같은 확인을 통과했습니다.
