# A new message box for the new chat views, and a layout for narrow screens

> Languages: **English** · [한국어](./ko.md)
>
> Issue: [#771](https://github.com/Swttch/swttch/issues/771)

## What was reported

A user asked to see the effort level next to the model name under the message box, the way the Claude desktop app shows it. The Normal, Thinking and Verbose chat views already draw the conversation like the desktop app, but the message box under it still looked like the Classic one.

Those three views now have their own message box, modelled on the desktop app's. The **Classic** view keeps the message box it had. What you can do with the box is the same in every view; the sections below say where something moved or behaves differently.

## The message box

![The new message box in a wide window. A "+" button, the placeholder text and a microphone stand in one rounded box. Under it, on the right: "Sonnet 5.5 Medium", "Bypass permissions" and a context ring with a percentage.](./assets/composer.png)

- **In the box:** the **+** button, what you type, the **send** button and the **microphone**. The send button appears only when there is something to send. While Claude is replying and the box is empty, a **stop** button stands in its place. Once you type, it turns back into send.
- **Under the box:** the model, now with its **effort level** beside it, the permission mode, and the **context ring**. The ring and its number stay at every width. Names are written whole and end in an ellipsis only where the room runs out.
- **Names:** effort levels and permission modes are translated as the desktop app translates them. In English the permission modes keep the names this plugin already used.

Switching between a new view and Classic keeps your draft and, if you were typing, the position of the cursor.

### The permission mode menu

![The permission mode menu open above the mode name, listing "Auto mode", "Ask before edits", "Edit automatically", "Plan mode" and "Bypass permissions", with a "Default" badge and a check mark.](./assets/mode-menu.png)

- The modes are listed in the desktop app's order: Auto, Ask before edits, Edit automatically, Plan, Bypass permissions. `Shift` + `Tab` goes through them in the same order.
- The mode set as your default in Claude Code's settings carries a **Default** badge.
- A mode your account or settings do not offer is left out, as before.

The model panel (click the model name, or `⌘⇧M` / `Ctrl+Shift+M`) is drawn the same way.

### The + menu

![The "+" menu with "Add files or photos", "Add folder", "Slash commands", "While Claude is working" and "Open in Claude Desktop". The two choices "Queue messages" and "Steer the current run" are open beside the fourth item.](./assets/add-menu-follow-up.png)

**While Claude is working** is new in this menu. It holds the choice that used to sit behind the small arrow beside the send button:

- **Queue messages:** a message you send while Claude is replying waits for the reply to finish.
- **Steer the current run:** the message is handed to Claude right away, in the middle of what it is doing.

Point at the item and the two choices open beside it. Where the window has no room beside the menu, as on a phone, press the item and the choices unfold under it. It is the same setting as **Settings → General → Composer**, so the two always agree. Classic keeps the arrow beside its send button.

### The placeholder text

Where the whole line would be cut off, the part about the Enter key is left out instead: "Enter to send" in an idle chat, and the send key's own part while Claude is replying.

While Claude is replying, the line names what each key does with your message according to the setting above. Before this change, with **Queue messages** selected, the line named the two keys the wrong way round in every view, Classic included. That is fixed.

### The button that takes you to the newest message

When you scroll up, a round button with an arrow appears over the message box.

- While Claude is replying, it shows moving dots; point at it to see the arrow.
- When a permission or question card is waiting for your answer below, it becomes a small **Input needed** button.

## Narrow windows and phones

Everything in this section applies below **440 px** of width: a phone, a browser window made that narrow, or a narrow IDE tool window.

### The message box takes a second row

![A phone showing the message box as one line: "+", a shortened placeholder and a microphone.](./assets/phone-one-line.png)

![The same phone with text typed in: the text uses the whole width, and "+", the microphone and the send button stand in a row under it.](./assets/phone-two-rows.png)

| Device | Two rows when |
|--------|---------------|
| Computer or IDE | There is text or an attachment in the box. Clicking into it changes nothing. |
| Phone | There is something in the box, or you tapped into it and are typing. Putting the keyboard away returns it to one line. |

The change is eased over 0.2 seconds; with your system's "reduce motion" setting on, it changes at once. The microphone stands to the left of the send button. The permission mode menu spans the width of the message box.

### The top bar takes a second row

![A phone's top bar in two rows: a small status bar with the battery on the left and icons and the account on the right, and under it the folder button, the session title and the new tab button.](./assets/phone-top-bar.png)

- **The small row on top** holds the usage battery, the icons you keep out of the **⋮** menu, the menu itself and your account.
- **The row under it** holds the folder button, the session title and the new tab button. The new tab button appears there only if you keep it out of the ⋮ menu.
- The **⋮** menu spans the window and scrolls if it is taller than the screen. **Transcript view** unfolds under its row.

This applies to every chat view, Classic included.

## Phones and touch screens

These depend on how you point at the screen, not on its width, and apply to every chat view, Classic included.

![The context ring's box on a phone, with the used tokens, a full-width "Compact now" button, greyed out in this empty chat, and the badge display choices.](./assets/phone-compact-now.png)

- **The context ring no longer compacts on a tap.** A tap opens its box, and **Compact now** inside it compacts the conversation. The button is greyed out under 10% used and while Claude is replying. With a mouse, clicking the ring still compacts at once. A finger or a pen on a computer's touch screen behaves like a phone.
- **Tapping the conversation no longer puts the cursor in the message box**, so the keyboard does not come up while you read. On a computer, a click still does.

## Limits

- On a phone in English, a long permission mode name such as **Bypass permissions** leaves little room, so it and the model name both end in an ellipsis.
- A session that the Claude desktop app is running shows no stop button here: the plugin has no way to stop it. Stop it in the desktop app.
- At exactly 440 px and a little above, the top bar is still one row, and the session title can be very short.
- On an iPhone, a new empty chat that shows an announcement card can leave a gap between the message box and the keyboard.
