# Copy text just by highlighting it

> Languages: **English** · [한국어](./ko.md)
>
> Issue: [#822](https://github.com/Swttch/swttch/issues/822)

## What was asked for

A user pointed out that many terminals copy text as soon as you highlight it, and that the chat did not. Taking one sentence out of an answer meant highlighting it and then pressing `Ctrl` + `C` every time. They asked for the same thing in the chat, as an option that stays off unless you want it.

There is now a **Copy highlighted text** setting. While it is on, text you highlight in the chat goes to the clipboard by itself, and you can paste it anywhere.

## How to turn it on

It is **off** until you turn it on. Open **Settings** (the gear in the top bar) → **General**, find **Copy highlighted text**, and turn on its switch.

![The General settings with the "Copy highlighted text" row turned on. Under the name it says "Text you highlight in the chat is copied to the clipboard right away."](./assets/setting-on.png)

*The switch turned on.*

![The same row with the switch turned off.](./assets/setting-off.png)

*The switch turned off, which is the default.*

The change applies at once, also to a chat that is already open. There is nothing to restart.

## How it behaves

With the switch on, highlight some text in an answer and let go of the mouse button. The text is now on the clipboard.

![Two steps with the setting on. Left: the sentence "Caches may store it but must revalidate before each reuse" is highlighted. Right: the same sentence is pasted into the message box.](./assets/chat-on.png)

*On: the highlighted sentence is what gets pasted.*

With the switch off, highlighting only highlights. The clipboard keeps what it had, and you copy with `Ctrl` + `C` (`Cmd` + `C` on a Mac) as before.

![The same two steps with the setting off. Left: the same sentence is highlighted. Right: the message box has "Text copied earlier", which was on the clipboard before.](./assets/chat-off.png)

*Off: the text copied earlier is still what gets pasted.*

Some details worth knowing:

- **It is the same copy `Ctrl` + `C` makes.** Bold text, lists, tables and links keep their formatting when you paste into an app that supports it. Code keeps its line breaks and its indentation.
- **Every way of highlighting counts.** Dragging, double-clicking a word, triple-clicking a paragraph, and extending the highlight with `Shift` and the arrow keys all copy. With the mouse the copy is made when you let go of the button. With the keyboard it is made once you stop for a moment.
- **A plain click does not touch the clipboard.** Clicking somewhere to clear the highlight, or pressing a button such as an answer's copy button, leaves the clipboard to whatever that button does.

## Where it works

- The chat itself, in every transcript view, including the classic one.
- The record of an agent and the output of a background command, when you open them.

It leaves **the message box and other text fields** alone. There, people often select text in order to paste over it, and copying the selection would replace the very text they were about to paste.

## Why it is off by default

Copying replaces what the clipboard held. If you copy something in your editor and then highlight a line in the chat only to keep your place while reading, the text from your editor is gone. Someone who did not ask for that would lose text without knowing why.

## Per project

The setting can be set for a single project from the **Project** tab of the settings. A project without its own value follows the global one.

## Where it was checked

In the installed plugin on macOS, in IntelliJ IDEA 2024.2 and 2026.3, with the setting on and off: dragging over a sentence, a drag that took six seconds, double-clicking a word, triple-clicking a paragraph, a whole code block, a plain click, and the copy buttons of a table, a code block and an answer while other text was highlighted. The clipboard of the computer was read after each one. The classic view, an agent's record, a background command's output and highlighting with the keyboard were checked in a browser.
