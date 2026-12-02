# Pin an account to a project

> Language: **English** · [한국어](./ko.md)

## What's new

Until now every project on the computer talked to Claude as the same account: the one you were logged in as. Someone who works for two companies, or keeps a personal and a work account, had to switch accounts each time they changed project, and two IDE windows open on two projects could not use two accounts at once ([#766](https://github.com/Swttch/swttch/issues/766)).

Now you can **pin** one of your saved accounts to a project. Chats in that project use the pinned account, chats in every other project keep using your login, and nothing else is split: your settings and your past conversations stay together in the one Claude folder.

## Pin an account

Every account in the account list ends in a pin, and it is always drawn: an outline pin where the project is not pinned to that account, a solid one where it is. Press an outline pin to pin that account to the open project.

The list is in two places, and both work the same way:

- The **account button** in the chat header (the round picture at the right of the top bar) opens the list.
- **Settings → Account & Pool** has the same pins at the end of each account row.

![The account menu: two accounts, each ending in an outline pin, the first with "2d ago" before it and the second with a check mark, then "Add account" and "Manage accounts".](./assets/menu-with-pins.png)

Hold the pointer over a pin to read what it does: "Use only for this project", and for a solid pin "Stop using only for this project".

1. Press the pin of the account you want. A dialog titled **Use only for this project** shows that account in a box under the title.
2. Press **Continue in the browser**. A browser window opens on that account's sign-in page, with its address filled in. If the browser is not signed in as that account, sign in as it. No terminal is needed.
3. The dialog now asks you to approve this project's use of the account in the browser. Approve it.
4. The dialog closes by itself, and the pin turns solid.

![The dialog "Use only for this project": a box with the account "Alex Morgan, alex@work.example", the sentence "Sign in as this account in the browser, then approve. If the browser signs in as another account, it is refused and nothing changes. No terminal is needed." and the button "Continue in the browser".](./assets/pin-dialog.png)

**Only the account you pressed can be pinned.** Before the approval, the app signs in once more as that account and reads back who the browser signed in as. If it is another account, say the one the browser was already signed in to at claude.ai, the dialog refuses with "The browser signed in as … not …. Sign out of … on claude.ai or switch to …, then try again." and nothing is pinned. You do not have to look at the browser to be safe: a wrong account cannot get through. If the browser is on a different computer than the one running the plugin (a remote setup), the dialog also shows the sign-in address and a field for the code the browser displays.

## What it looks like afterwards

The account button shows the pinned account, the pinned row has the solid pin, and a line at the top says why the others cannot be chosen.

![The account menu of a pinned project: a note "This project uses its pinned account. Switching the login here would change it for every other project, so it is off.", two accounts of which the second has a solid orange pin, then "Add account" and "Manage accounts".](./assets/menu-pinned.png)

Choosing another account from the list is off in a pinned project, because that would change the login every other project uses. You can still pin another account, which replaces the pin. **Add account** and **Manage accounts** work as before and act on your login.

In Settings the pin sits beside each row's own buttons.

![Two rows of Settings, Account and Pool. The second has a solid orange pin before "In use"; the first has an outline pin before its "Switch" button.](./assets/settings-pinned.png)

Press the solid pin to hand the project back to your login. A conversation that is already running keeps the account it started with; the change applies to the next one. Removing a saved account unpins every project that was pinned to it.

## When this computer will not run the sign-in

The sign-in needs the plugin to start Claude Code's sign-in screen in a small hidden terminal. Some computers refuse that. Windows with Smart App Control turned on blocks the unsigned helper file, and this is the case we saw. Then the dialog asks for a token instead:

![The dialog "Use only for this project", with the account box, asking for a token: "This computer cannot start the sign-in screen from here. Run `claude setup-token` in a terminal once and paste the token below.", a field "Token" and the button "Save".](./assets/pin-dialog-token.png)

Run `claude setup-token` once in any terminal, approve in the browser, and paste the token it prints. The app checks that the text looks like a Claude token and stores it the same way. This is the only path that needs a terminal.

## Where the token is kept

The token is stored in `~/.claude-code-gui/project-accounts.json` (in the folder named by `CCG_HOME` if you set it), on macOS and Linux readable only by you. It is not stored in the project folder, so it cannot be committed by accident, and the page you see never receives it. It is a long-lived Claude Code token (valid for a year).

## Limits

- **Usage numbers.** This kind of token can chat but cannot read plan usage: `/usage` in Claude Code prints no figures for it. Expect the usage figures to be missing for a pinned project.
- **A token that stops working.** If you revoke the token at [claude.ai/settings/claude-code](https://claude.ai/settings/claude-code), or it expires, Claude Code can quietly fall back to your login when one exists. The project then answers as your login without saying so. Unpin and pin again if the pinned account no longer seems to be the one answering.
- **A connection that drops while waiting.** If the connection to the plugin's backend is lost while the dialog waits for the approval, the dialog says "The connection was lost. Try again." and the button is available again.
- **Two approvals.** The first signs in as the account you pressed, which is what lets the app check it, and the second gives the project its token. The browser is already signed in as that account by then, so the second is usually a single click.
- **The token screen cannot check the account.** When the dialog asks you to paste a token you made yourself (the case above), the app has already checked the browser sign-in, but it cannot see whose token you paste.
- **Sessions, settings and history are shared.** This is the point, but it also means two accounts' conversations sit in the same Claude folder.

## How it was checked

In the development browser, with one project pinned and a second project left alone, the pinned one answered through its own token and the other as the saved login. The pin is drawn on every row without hovering, turns solid and orange when pinned, and the tooltip changes with it. Pressing the solid pin returned the project to the login, and deleting a saved account removed the pin that pointed at it (unit test). Pressing the pin started the sign-in check: the sign-in address reached the dialog, and closing the dialog stopped the waiting sign-in and removed its temporary folder. That another account is refused is covered by a unit test; it was not tried with two real accounts in the browser. A token that was not a Claude token was refused. The same checks passed for the token dialog on a computer where the helper file was blocked.
