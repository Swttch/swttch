# Generate a commit message from the Commit tool window

> Language: **English** · [한국어](./ko.md)

> Related: [#426](https://github.com/Swttch/swttch/issues/426), [#763](https://github.com/Swttch/swttch/issues/763)

## What you see now

The Commit tool window has a Claude button in `Vcs.MessageActionGroup`. Select
one or more Git changes, then click the button. The plugin sends only the Git
working directory and selected paths to its local backend. The backend collects
the selected diffs and the last 20 commit subjects, asks Claude Code for a
commit message, and puts the returned message into the Commit message field.

The built-in rules ask Claude Code to follow the language, style, and scope of
recent commit messages when they are consistent. Otherwise it uses Conventional
Commits. The first line stays under 72 characters. A body is added only for
multiple logical changes. Each body line is one complete logical point or
sentence; the prompt does not split a sentence in the middle to fit a fixed
line width. You can add rules of your own, described below.

While Claude Code is generating, the same toolbar button becomes **Stop**.
Click it to disconnect the local request and terminate the one-shot CLI process.
Cancel leaves the existing Commit message field unchanged. Before this version,
**Stop** closed the request but the CLI process kept running until it finished
on its own.

## Your own rules

Open **Settings → IDE → Commit message**. You can also get there from the Commit
window: click the arrow beside the Claude button and choose **Commit Message
Settings…**. The IDE page opens with this section in view. If a tab already
shows the IDE page, that tab comes forward and stays where it was scrolled. The
button itself keeps generating a message, whatever you picked from the menu.

![The menu opened from the arrow beside the Claude button: "Generate Commit Message" with Ctrl+Alt+Shift+G on its right, and "Commit Message Settings…".](./assets/commit-window-menu.png)

| Setting | What it does | Default |
| --- | --- | --- |
| Follow CLAUDE.md | The CLI that writes the message also reads your `CLAUDE.md` files | Off |
| Additional instructions | Your own rules, up to 8,000 characters. They take precedence over the built-in rules | Empty |
| Shortcut | The key that starts generating, and stops it when pressed again | None |

Use the instructions for what recent commit subjects cannot show: ticket
references, a required scope list, the language of the body, whether you want a
body at all, or trailers. The text is saved when you leave the field.

![Settings, IDE page, Project tab. Under "Commit message", "Additional instructions" holds two rules and "Follow CLAUDE.md" is switched on. Both rows carry a P badge, and the rows above carry a G badge. The "Shortcut" row below them shows Ctrl+Alt+Shift+G.](./assets/settings-project-tab.png)

When both settings are used and they disagree, **Additional instructions** win
over `CLAUDE.md`, and `CLAUDE.md` wins over the built-in rules. A `CLAUDE.md`
can shape more than the rule you had in mind. For example, a rule about the
language you want answers in can also change the language of the commit message.

**Follow CLAUDE.md** can use many more input tokens, because every `CLAUDE.md`
that Claude Code would load for the project is sent with each message. While it
reads them, hooks, your output style and auto memory stay turned off, so that
they do not add their own text to the message. Your other Claude Code settings
apply, as they do in a chat.

With the setting off, `CLAUDE.md` is not read. If you set `ANTHROPIC_BASE_URL`
to another address, earlier versions did read it. Turn the setting on to keep
that behaviour. A Claude Code CLI too old to know `--safe-mode` reads it either
way for such an address.

### Global and project values

The **Global** tab applies to every project. A value on the **Project** tab
replaces the global one for that project; it is not added to it. Project values
are saved in `.claude-code-gui/settings.json` inside the project, so a team can
commit that file and share its rules. In the file, a multi-line text is stored
on one line.

The values of the IDE project apply, also when the repository you commit to sits
in a folder inside it.

![The same section on the Global tab while the project sets both values. Both rows carry a P badge, are dimmed and cannot be edited. The "Shortcut" row, which has no project value, is not set.](./assets/settings-global-tab-overridden.png)

### When the section is greyed out

The section needs an IDE, because the button lives in the IDE's Commit window.
A browser connected to the backend your IDE runs can edit it. In standalone
mode, with no IDE at all, it is greyed out.

![The Commit tool window with one file ticked. The message field holds a generated message whose first line starts with "[ABC-1]", followed by two bullet points.](./assets/commit-window-result.png)

## Keyboard shortcut

Click the **Shortcut** box and press the key combination you want. It is
assigned to **Generate Commit Message** in the IDE keymap, and appears on the
right of that row in the menu beside the Commit window button. **Remove** takes
the binding away.

The shortcut works only while the Commit window is open. Then it works wherever
the cursor is, the editor included: it starts generating from what is selected
in that window, and pressed again while it runs it stops, exactly like **Stop**.
With the Commit window closed it does nothing, and another IDE action bound to
the same keys receives them.

The shortcut is kept in the IDE keymap, not in Swttch's settings. There is one
for the whole IDE and no project value, and a change made in the IDE's
**Settings → Keymap** shows up here too. The keymaps that come with the IDE
cannot be edited, so the first assignment while one of them is active creates a
copy (for example "macOS copy") and switches to it, as the IDE's own Keymap
screen does. If other IDE actions use the same keys, their names are listed
under the row. Their bindings are left in place.

## What the action needs

| Needed | Detail |
| --- | --- |
| A Git change | At least one included change or included unversioned file |
| One Git root | All selected files must belong to the same Git repository |
| A supported project root | The repository root must be the IDE project or inside it |
| Claude Code | The CLI must be installed and authenticated |

If the workflow, message field, eligible selection, or backend project root is
missing, the button stays available and shows a warning instead of silently
doing nothing.

## Privacy and limits

The request stays on the local backend and includes selected paths plus their
Git diffs. Diffs are truncated at 120,000 characters, and a single request is
limited to 500 selected paths. Claude Code receives the prompt as a one-shot,
non-persistent request with a 120-second timeout, with tools and MCP servers
turned off. Restricted CLI mode is used only for Anthropic's official API
endpoint; another configured `ANTHROPIC_BASE_URL` uses safe mode instead, for
Anthropic-compatible gateway compatibility. Neither is used while **Follow
CLAUDE.md** is on.

The message is written by the Haiku model. The model and the number of recent
commits cannot be changed, and there is no instruction file of its own in the
repository.
