# Choose the key that switches to the next model, or turn it off

> Language: **English** · [한국어](./ko.md)

## What's new

The chat has always switched to the next model when you press **Cmd+Shift+.** on macOS or **Ctrl+Shift+.** on Windows and Linux. The key was fixed, so a person who needed that combination for something else in the IDE could not free it ([#796](https://github.com/Swttch/swttch/issues/796)).

Now **Settings → Model → Next-model shortcut** has three choices:

![The Model page of Settings, in the Korean interface. Under the row about syncing model changes to the default, a row titled "다음 모델 단축키" (Next-model shortcut) with the sentence "채팅을 다음 모델로 바꾸는 키입니다." and a dropdown on the right that shows ⌘ ⇧ .](./assets/setting-row.png)

| Choice | What it does |
|--------|--------------|
| The built-in keys (shown as ⌘ ⇧ . or Ctrl + Shift + .) | Same as before. This is the default. |
| Custom | Press the combination you want. It must include Ctrl, Alt or Cmd, because a key that works anywhere in the chat must not take the capital letters you type. |
| Off | Nothing in the chat answers the key, so the IDE or the browser can have it. |

## Global and per project

Like the other keys in Settings, the choice can be made for all projects (the **User settings (global)** tab) or for one project (the **Project settings (local)** tab). A project that has its own choice shows a project badge, and can hand the choice back to the global one.

This is a setting, not a per-tab value: changing it in one place changes every open chat of that scope. A conversation that is already running keeps working as before.

## What follows the choice

- The **Help** window (Cmd/Ctrl+/) lists "Switch to the next model" with the key you chose, and leaves the row out when the key is off.
- The tooltip of the model name under the input names the key you chose, and mentions no key when it is off.
- The model panel (Cmd/Ctrl+Shift+M) is a separate key and is not affected.

## How it was checked

In the development browser, with the choice set to Off for one project, pressing Ctrl+Shift+. left the model on Sonnet 5.5. With the choice removed, the same key changed it to Haiku 5.5, and the tooltip read "Switch model (⌘⇧.)". The choice was stored only in that project's settings file; the global settings file was not touched.
