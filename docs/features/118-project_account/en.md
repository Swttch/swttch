# Accounts per project

> Language: **English** · [한국어](./ko.md)

## What's new

A project can have its own list of Claude accounts ([#766](https://github.com/Swttch/swttch/issues/766)). Chats in that project run as an account from the list, other projects keep their own, and two projects can run as two different accounts at the same time. Your login in the terminal is not changed. Settings and past conversations stay together in the one Claude folder.

This replaces the project pin of v0.39.3, which used a token. A project pinned that way asks you to add the account again and sign in.

## Adding an account to a project

Open the account button at the right of the chat's top bar. Each account has a pin. Press the pin of the account you want: it is added to the project and used. **Settings → Account & Pool** has the same pins.

The first time an account is used by any project, a dialog asks you to sign in once. If the browser signs in as another account, the dialog says so and nothing changes. Every project that lists the account shares that sign-in.

Once a project has a list, the menu shows **This project** and **Other accounts**. Press an account under **This project** to use it. Press its solid pin to take it out of the project. When the list is empty again, the project follows your global login as before.

The list is the file `.claude-code-gui/accounts.txt` in the project, one account per line. It holds names only, never a password, token or key, so you may commit it. An account that is listed but not signed in on this computer shows **Sign-in needed**; the project does not quietly use your login instead. A sign-in that has expired or been revoked turns into **Sign-in needed** too, and the account menu is where you sign in again or switch. For a subscription account, the sign-in button the chat shows also signs that project account in and leaves the global login alone.

If you change the account during a chat, the next message you send uses the new one. A reply that is still running finishes on the account it started with.

## When an account reaches its usage limit

In a project with a list, the next account of the list is used, in the order of the file, and the interrupted request continues. The global account pools are not applied there, and your global login does not change. An account that is not signed in is skipped.

## API keys

An API key can be added as an account of its own: **Add account → Add with an API key**, then give it a name. It appears in the account list with an **API key** badge and the start and end of the key, and can be switched to, listed in a project and pooled like any other account. The key is passed to the plugin's Claude as `ANTHROPIC_API_KEY`; a terminal you open yourself does not see it. An API key has no subscription usage figures.

## Where things are kept

- Sign-ins: `~/.claude-code-gui/logins/<email>/` (or the folder named by `CCG_HOME`). Claude Code itself writes them; the plugin does not read the tokens.
- API keys: `~/.claude-code-gui/api-keys.json`, readable only by you on macOS and Linux.

## Limits

- **Add account** still signs in to your global login, also when the open project has a list.
- Separating the sign-ins relies on an environment variable of Claude Code that is not documented. If Claude Code stops reading it, projects would run as your global login.
- What `claude auth status` or `/usage` prints inside a project chat can name the global account, because those details live in a settings file all accounts share. The usage shown by the plugin is asked per account.

## How it was checked

On macOS in the development browser, two projects with two real subscription accounts ran a chat at the same time: each used its own account, each account's usage went up, and the global login was unchanged. On Windows, a separate sign-in folder was confirmed to be independent of the global login, but no second account was signed in there. Switching at a usage limit and the API key paths are covered by automated tests; no real limit was reached and no real API key was used. With made-up credentials and a made-up API key, account selection, the handling of an expired sign-in and the passing of the key were checked in IntelliJ IDEA 2026.3 and 2024.2 on Windows and in the standalone build on Linux. No IDE was checked on Linux, and no real account was signed in on Windows or Linux.
