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
2. Press **Sign in**. Claude's sign-in page opens. If it did not open where you are looking, a button **Open sign-in page** appears in the dialog. Sign in as that account.
3. If the browser signed in as another account, the dialog refuses in red and nothing changes (see below).
4. If it is the right account, the dialog turns into a second one in the same place, titled **Account checked. Permission is needed.** It asks whether this project may use the account automatically. Press **Approve on claude.ai** and approve.
5. The dialog closes, a message says the account is now the project's default account, and the pin turns solid.

![The dialog "Use only for this project": a box with the account "Alex Morgan, alex@work.example", the sentence "Authentication is needed to check the account. Sign in as this account.", a smaller line "If you sign in as another account, it is refused and nothing changes." and the button "Sign in".](./assets/pin-dialog.png)

**Only the account you pressed can be pinned.** The sign-in of step 2 is how the app finds out who the browser is signed in as: it reads back the account that sign-in ended up as. If it is another account than the one you pressed, say the one the browser was already signed in to at claude.ai, the dialog refuses in red with "The browser signed in as … not …. Sign out of … on claude.ai or switch to …, then try again." and nothing is pinned. You do not have to look at the browser to be safe: a wrong account cannot get through. If the browser is on a different computer than the one running the plugin (a remote setup), both dialogs also have the link "Received a code in your browser? Enter it", for the code the browser displays.

## What it looks like afterwards

The account button shows the pinned account, the pinned row has the solid pin, and a line at the top says why the others cannot be chosen.

![The account menu of a pinned project: a note "This project uses its pinned account. Switching the login here would change it for every other project, so it is off.", two accounts of which the second has a solid orange pin, then "Add account" and "Manage accounts".](./assets/menu-pinned.png)

Choosing another account from the list is off in a pinned project, because that would change the login every other project uses. You can still pin another account, which replaces the pin. **Add account** and **Manage accounts** work as before and act on your login.

In Settings the pin sits beside each row's own buttons.

![Two rows of Settings, Account and Pool. The second has a solid orange pin before "In use"; the first has an outline pin before its "Switch" button.](./assets/settings-pinned.png)

Press the solid pin to hand the project back to your login. A conversation that is already running keeps the account it started with; the change applies to the next one. Removing a saved account unpins every project that was pinned to it.

## When this computer will not make the permission

The permission of step 4 needs the plugin to start `claude setup-token` in a small hidden terminal. Some computers refuse that. Windows with Smart App Control turned on blocks the unsigned helper file, and this is the case we saw. Then the second dialog has its token field open from the start, with the sentence "This computer cannot start the sign-in screen from here. Run `claude setup-token` in a terminal once and paste the token below.", and a **Save** button instead of **Approve on claude.ai**.

When the button does work, the second dialog also has the link "Received a code or token? Enter it". It opens one field for both things you might have: the code the browser shows after you approve (needed when your browser runs on another computer than the app, so the sign-in cannot finish by itself), or a token you made yourself. A text that starts with `sk-ant-` is taken as a token, and anything else as the browser's code.

Run `claude setup-token` once in any terminal, sign in, and paste the token it prints. The app checks that the text looks like a Claude token and stores it the same way. This is the only path that needs a terminal.

## Where the token is kept

The token is stored in `~/.claude-code-gui/project-accounts.json` (in the folder named by `CCG_HOME` if you set it), on macOS and Linux readable only by you. It is not stored in the project folder, so it cannot be committed by accident, and the page you see never receives it. It is a long-lived Claude Code token (valid for a year).

## Limits

- **Usage numbers.** This kind of token can chat but cannot read plan usage: `/usage` in Claude Code prints no figures for it. Expect the usage figures to be missing for a pinned project.
- **A token that stops working.** If you revoke the token at [claude.ai/settings/claude-code](https://claude.ai/settings/claude-code), or it expires, Claude Code can quietly fall back to your login when one exists. The project then answers as your login without saying so. Unpin and pin again if the pinned account no longer seems to be the one answering.
- **A connection that drops while waiting.** If the connection to the plugin's backend is lost while the dialog waits for the sign-in, the dialog says "The connection was lost. Try again." and the button is available again.
- **Two steps in the browser.** The first signs in as the account you pressed, which is what lets the app check it, and the second gives the project its permission. The browser is already signed in as that account by then, so the second is usually a single click.
- **A token you paste cannot be checked.** When you paste a token you made yourself, the app has already checked the browser sign-in of step 2, but it cannot see whose token you paste.
- **Sessions, settings and history are shared.** This is the point, but it also means two accounts' conversations sit in the same Claude folder.

## How it was checked

In the development browser, with one project pinned and a second project left alone, the pinned one answered through its own token and the other as the saved login. The pin is drawn on every row without hovering, turns solid and orange when pinned, and the tooltip changes with it. Pressing the solid pin returned the project to the login, and deleting a saved account removed the pin that pointed at it (unit test). The first dialog was seen as described, down to the weight of its two paragraphs. With the browser signed in as one real account and the pin of the other account pressed, the dialog refused in red and named both accounts. Closing the dialog stopped the waiting sign-in and removed its temporary folder. The second dialog and the sign-in that succeeds were covered by unit tests only; they were not tried with a real approval. A token that was not a Claude token was refused.
