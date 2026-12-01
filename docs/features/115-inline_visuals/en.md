# Inline visualizations: Claude draws charts, diagrams and forms inside its reply

> Language: **English** · [한국어](./ko.md)

## What's new

Claude can now draw in its reply, as it does in the Claude desktop app: a chart, a diagram, a screen mock-up, a small interactive page, or a form that asks you something. The drawing sits between the paragraphs of the answer.

- You do not need to install anything. The plugin gives the Claude Code it starts two tools, `show_widget` and `read_me`.
- Claude decides when a drawing helps. You can also ask for one: "draw this as a bar chart".
- It works in the Classic view and in the Normal, Thinking and Verbose views.
- Conversations that already contain such drawings, for example ones made in the Claude desktop app, show them here too.

![A reply with the lines "Read visual guidelines" and "Made a visual", a bar chart titled "Build time this week" with the bars Mon to Fri, and one sentence under it.](./assets/chart.png)

## While it is being made

The line above the drawing says **Making a visual**, and the drawing appears piece by piece while Claude writes it. When it is complete the line changes to **Made a visual**, and buttons and scripts inside the drawing start to work.

![The line "Making a visual" over a form that is still being drawn: its title, a question and four choices are faintly visible.](./assets/making.png)

| Line | Meaning |
|------|---------|
| Reading visual guidelines / Read visual guidelines | Claude reads the drawing rules before its first visual. The rules are for Claude, so the line does not open. |
| Making a visual | The drawing is arriving. |
| Made a visual | The drawing is complete. |
| Failed to make a visual | The error is shown under the line. |
| Visual from Claude | The call was stopped or declined before it finished. |

## What you can do with a visual

Click the line or the arrow next to it to **fold** the visual and open it again. What you typed or moved inside it is still there.

In a long conversation, the chat puts far-away pages aside while you read elsewhere. A visual on such a page is drawn again when you come back, and what you typed or pressed in it starts over.

Put the pointer on the visual and press **⋯** (on a touch screen the button is always there).

![The visual's menu with "Copy as image" and "Download as HTML".](./assets/menu.png)

- **Copy as image** puts a picture of the visual on the clipboard.
- **Download as HTML** saves a page that opens by itself in a browser, in the colours it had when saved. The save dialog opens on the computer the plugin runs on. If no dialog can be opened, the browser downloads the file. Buttons that send a message to the chat do nothing in the saved page.

**Show in another pane** (the two arrows next to "Made a visual") shows a finished visual beside the chat. **Show here** moves it back.

![The chart in a side pane titled "Visual from Claude", with the line "Showing in another pane · Show here" in the chat.](./assets/pane.png)

## Visuals that talk back

A visual can have buttons that send a message to the chat. A message is sent only after you click or press a key in the visual, never by itself. If Claude is still answering, the message waits in the queue like one you typed.

## Question forms

When Claude needs several answers from you, it can show a form: choices (one or several), "Other" with a text field, text areas, dates, sliders and file pickers.

![A filled form titled "Speed up the build": "Dependencies" and "CI config" are chosen and a note is typed, with the buttons "Skip" and "Continue".](./assets/form.png)

- **Continue** sends your answers as one message. Chosen files are attached to that message.
- In the IDE, a form's file field opens the same file window as the attach button of the message box. In a browser it opens the browser's own file window. On Windows, the attach button and the IDE's form fields use the Explorer file window in every IDE version, so several files can be picked at once.
- **Skip** tells Claude to go on with defaults or to ask in plain text.
- With nothing answered, Continue sends nothing.
- A form you sent or skipped is locked. When you open the conversation again, a form that has a later message of yours after it is shown locked too.

![The locked form, dimmed, and below it the message sent from it: "Speed up the build — First step: Dependencies · May change: CI config · Notes: Keep the release job unchanged."](./assets/answered.png)

## Light and dark

Visuals follow the colours of the chat, also when you change the theme while they are on screen. A chart drawn on a canvas keeps the colours it read when it was drawn, so it is drawn again on a theme change, and anything you changed inside **that chart** (a slider next to it, for example) starts over. Other visuals and forms keep what you did.

## Safety

- A visual runs in a sandboxed frame of its own. It cannot read your conversation, your files or the plugin.
- It can load libraries only from `cdnjs.cloudflare.com`, `cdn.jsdelivr.net`, `unpkg.com` and `esm.sh`, and fonts from Google Fonts. Web requests to other addresses are blocked, and it stores nothing.
- Neither the visual nor a frame it makes can load another address, so a page from elsewhere cannot be embedded in a visual.
- These limits cover web requests and page loads. They do not cover low-level browser networking such as WebRTC.
- Links open in your browser, and only after you click.
- You are not asked to approve a drawing, because drawing changes nothing. A `deny` rule for `mcp__visualize__show_widget` in your Claude Code permissions still applies.

## Turning it off

**Settings → Appearance → Chat → Inline visualizations.** It is on by default, and can be set for all projects or for one project.

![The setting "Inline visualizations": "Allow Claude to generate interactive visualizations, charts, and diagrams directly in the conversation.", switched on.](./assets/settings.png)

- The setting is read when the plugin starts Claude Code for a conversation. New conversations follow it at once. A conversation that is already running follows it after its Claude Code is started again.
- Visuals already in a conversation stay on screen when it is off.
- While it is on, the descriptions of the two tools and the drawing rules Claude reads take a little of the context, and drawings use output tokens.

## Limits

- Drawings are made by the plugin's chat. `claude` in a terminal has no place to draw them.
- A chart or icon that needs a library from the internet does not appear when that address cannot be reached.
- A visual is part of the conversation's record as the code Claude wrote. It is not saved as a picture file unless you save it.
