# Prompt suggestions: take Claude's guess at your next message with one key

> Languages: **English** · [한국어](./ko.md)

## What changed

After Claude replies, the message box can show a **suggestion for your next message** in grey. One key turns it into text you can send or edit. It is the [prompt suggestions](https://code.claude.com/docs/en/interactive-mode#prompt-suggestions) feature that the `claude` command has in a terminal, and it uses the same setting.

- The suggestion is made by Claude Code itself. The plugin asks for it and shows it.
- The grey title after `/rename ` now works the same way, and can also be taken with the arrow key.
- It works in the Classic view and in the Normal, Thinking and Verbose views.

## Take a suggestion

![The message box below a reply, showing the grey text "apply that change to math.ts" followed by "(Tab to accept)".](./assets/suggestion.png)

Press **Tab**, or the **right arrow** key (the left arrow when the interface runs right to left). The grey text becomes ordinary text with the cursor at its end. Press **Enter** to send it, or change it first.

![The same message box after Tab: "apply that change to math.ts" is now normal text with a cursor, and a send button appears.](./assets/accepted.png)

- **Enter does not accept a suggestion.** Nothing you have not taken is ever sent.
- The keys work with the cursor at the end of the text and without Shift, Ctrl, Option/Alt or Cmd. With a modifier, they do what they did before.
- **Undo** takes an accepted suggestion back.
- A long suggestion goes on to the next line, and the box grows as it does for text you type.

## On a phone or tablet

A touch screen has no Tab key, so a button with an arrow appears next to the microphone. Tap it to take the suggestion.

![A phone screen: the grey suggestion "apply that change to math.ts" wraps onto two lines, and the row below it has the add button, an arrow-to-line button and the microphone.](./assets/phone.png)

## When it hides and comes back

- **Start typing** and the suggestion hides.
- **Erase what you typed** and it is shown again.
- **Send a message** and it is gone. A new one may follow the next reply.
- **Reload the page** or open the session in another tab, and the latest suggestion is still there. After the plugin's backend restarts, it is not.
- It is not shown while you are dictating.

## Why a reply sometimes has none

Claude Code decides after each reply whether to suggest anything, so **some replies have none**. Its [documentation](https://code.claude.com/docs/en/interactive-mode#prompt-suggestions) lists cases where it skips, such as after an error, in plan mode, or when you are close to a usage limit. The suggestion also arrives a moment after the reply ends.

## Turn it off

**Settings → General → Composer → Prompt suggestions.** It is on by default.

![The setting "Prompt suggestions": "Show a suggested next prompt in the message box after Claude replies. Suggestions add a little to your usage. Key: promptSuggestionEnabled", with its switch on.](./assets/settings.png)

- This is Claude Code's own `promptSuggestionEnabled` setting. Turning it off in a terminal turns it off here, and the other way round.
- You can set it for your user, or for one project on the **Project Settings** tab.
- **Off takes effect on screen at once.** A suggestion already showing disappears.
- A chat that is already running picks the change up with your **next message**: the plugin restarts Claude Code for that chat, and the conversation continues. If Claude is still answering, waiting for your answer, or has scheduled or background work, the restart waits for a later message.

Suggestions use a small extra request, so they add a little to your usage. Turning the setting off stops the requests.

## The title after `/rename`

Type `/rename ` and the current session title appears in grey. Take it with **Tab** or the arrow, then edit it.

![The message box with "/rename " followed by the grey session title "Math.ts add non-number validation" and "(Tab to accept)".](./assets/rename.png)

## What it does not do

- **You cannot ask for a suggestion by hand**, and there is no switch for it in the command menu.
- **Suggestions are not saved** in the conversation history.
- **An older Claude Code** that does not know the `--prompt-suggestions` option shows none. Everything else works as before.
- **`CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION`**: Claude Code lets this environment variable override the setting. If the setting is off, the plugin shows no suggestion even when the variable turns them on.
