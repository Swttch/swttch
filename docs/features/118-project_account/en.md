# Give a project its own Claude account

> Language: **English** · [한국어](./ko.md)

## What's new

Until now every project on the computer talked to Claude as the same account: the one you were logged in as. Someone who works for two companies, or keeps a personal and a work account, had to switch accounts each time they changed project, and two IDE windows open on two projects could not use two accounts at once ([#766](https://github.com/Swttch/swttch/issues/766)).

Now a project can have an account of its own. Chats in that project use it, chats in every other project keep using your login, and nothing else is split: your settings and your past conversations stay together in the one Claude folder.

## Give a project its own account

There are two places, and they do the same thing.

**The account button in the chat header** (the round picture at the right of the top bar) opens a menu. The last rows now include **Connect an account for this project…**.

**Settings → Account & Pool** has a box named **Account for this project** above the list of saved accounts.

![The box "Account for this project" at the top of Settings, Account and Pool, with one button, "Connect an account for this project…".](./assets/settings-without-account.png)

1. Press **Connect an account for this project…**. Give the account a name (the folder name is offered; this is only a label for you, since the sign-in does not tell the app the email).
2. Press **Open the browser to sign in**. A browser window opens. Sign in with the Claude account this project should use and approve. No terminal is needed.
3. The window closes by itself, and the project now has its own account.

![The dialog "Account for this project": "Sign in with the Claude account this project should use. A browser window opens; no terminal is needed.", a field "Account name" holding "Work", and the button "Open the browser to sign in".](./assets/connect-dialog.png)

If the browser is on a different computer than the one running the plugin (a remote setup), the dialog also shows the sign-in address and a field for the code the browser displays.

## What it looks like afterwards

The account button shows the first letters of the project's account name instead of your login, and the menu names it and says it applies to this project only.

![The top of the account menu: a link icon, "Work", the badge "This project only", and the sentence "This project uses its own account, so the saved accounts below are not used here."](./assets/menu-project-account.png)

The saved accounts under it stay visible but cannot be chosen here: choosing one changes the login the other projects use, which is not what a project with its own account is for. **Add account** and **Manage accounts** still work and still act on your login.

![The last rows of the account menu: "Reconnect this project's account…", "Disconnect this project's account", "Add account", "Manage accounts".](./assets/menu-actions.png)

In Settings the box shows the account and the two buttons.

![The box "Account for this project" with a link icon, "Work", the badge "This project only", and the buttons "Reconnect this project's account…" and "Disconnect this project's account".](./assets/settings-with-account.png)

**Disconnect this project's account** hands the project back to your login. A conversation that is already running keeps the account it started with; the change applies to the next one.

## When this computer will not run the sign-in

The sign-in needs the plugin to start Claude Code's sign-in screen in a small hidden terminal. Some computers refuse that. Windows with Smart App Control turned on blocks the unsigned helper file, and this is the case we saw. Then the dialog changes to ask for a token instead:

![The dialog "Account for this project" asking for a token: "This computer cannot start the sign-in screen from here. Run `claude setup-token` in a terminal once and paste the token below.", with fields "Account name" and "Token" and the button "Save".](./assets/connect-dialog-token.png)

Run `claude setup-token` once in any terminal, approve in the browser, and paste the token it prints. The app checks that the text looks like a Claude token and stores it the same way. This is the only path that needs a terminal.

## Where the token is kept

The token is stored in `~/.claude-code-gui/project-accounts.json` (in the folder named by `CCG_HOME` if you set it), on macOS and Linux readable only by you. It is not stored in the project folder, so it cannot be committed by accident, and the page you see never receives it. It is a long-lived Claude Code token (valid for a year).

## Limits

- **Usage numbers.** This kind of token can chat but cannot read plan usage: `/usage` in Claude Code prints no figures for it. Expect the usage figures to be missing for a project's own account.
- **A token that stops working.** If you revoke the token at [claude.ai/settings/claude-code](https://claude.ai/settings/claude-code), or it expires, Claude Code can quietly fall back to your login when one exists. The project then answers as your login without saying so. Use **Reconnect this project's account…** if the account label no longer matches who is answering.
- **The label is yours.** The sign-in does not hand the app the account's email, so the name in the menu is whatever you typed.
- **Sessions, settings and history are shared.** This is the point, but it also means two accounts' conversations sit in the same Claude folder.

## How it was checked

In the development browser, with one project given an account and a second project left alone, the second project answered as the saved login while the first answered through its own token. Disconnecting returned the first project to the login ("This project now uses the global login"). A token that was not a Claude token was refused with "That does not look like a Claude token.". The same checks passed for the token dialog on a computer where the helper file was blocked.
