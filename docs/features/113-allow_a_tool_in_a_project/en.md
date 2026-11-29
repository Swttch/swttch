# Allow a tool in a project, choose the rule for a command, and take a rule back

> Languages: **English** · [한국어](./ko.md)
>
> Issue: [#777](https://github.com/Swttch/swttch/issues/777)

## What changed

When Claude asks for permission, you can now answer **"allow this in this project"**. The answer is saved in the project's settings file, so Claude is not asked about again in later sessions. Before this, the longest answer for most tools lasted until the session ended.

- The permission card (Normal, Thinking and Verbose views) and the Classic prompt both offer it.
- For a shell command you can **choose how much to allow**: the suggested rule, every command of that tool, or a rule you write.
- **Settings → Permissions** lists every allowed rule and lets you delete it.

## Allow a tool in this project

Open the **▾** menu on the card. Under **Allow all … this session** there is **Allow all … in this project**, with the line that says where it is saved.

![The menu of a permission card for an MCP tool: Allow once, Allow all Demo Notes [echo_value] this session, Allow all Demo Notes [echo_value] in this project (Saves to local project settings), and Allow and switch to Auto.](./assets/tool-menu.png)

When **Always allow** is the first button of the card, hover it to read exactly what it will keep and where.

![A card asking "Allow Claude to use Demo Notes [echo_value]?" with a tooltip over Always allow: "Yes, allow all Demo Notes [echo_value] in this project", "Saves to local project settings".](./assets/always-allow-tooltip.png)

The line is there when **Claude Code itself suggests a rule to keep** for the request. What the rule covers depends on the request:

| Request | What is kept |
|---|---|
| A tool of an MCP server | That one tool, every use of it |
| A web search | Web search, every use of it |
| A web page | Pages of that site (domain) |
| A shell command | The command, or what you choose (see below) |

The rule is written to `.claude/settings.local.json` in the project folder, the same file the `claude` command in a terminal writes to. A rule saved here is followed in the terminal too, and a rule saved in the terminal is followed here. That file is meant to be personal and is usually not committed to git.

If the CLI suggests keeping a rule for your user settings instead, the line says **in all projects**.

## Choose how much to allow for a command

For **Bash** and **PowerShell**, the rule's name in the line is a button.

![The menu of a command card with the line "Allow Bash(touch demo-note.txt) in this project", where the rule name is a drop-down button.](./assets/command-menu.png)

It opens three choices:

- **The suggested rule.** What Claude Code proposed, often the exact command.
- **All Bash (or PowerShell) commands.**
- **Custom…** A rule you write.

![The rule list opened under the rule name: Close, Bash(touch demo-note.txt) with a check mark, all Bash commands, and Custom…](./assets/rule-list.png)

**← Close** goes back without changing anything.

### Write your own rule

**Custom…** opens a field between `Bash(` and `)`, filled with the suggested rule so you can shorten it. `*` stands for any text, so `touch *` allows every `touch` command. Press **Apply**, then choose the line to answer.

![The custom rule field: Bash( touch * ) with the button Apply and the hint "* stands for any text. Example: touch *".](./assets/custom-rule.png)

- An empty rule, or a bare `*`, cannot be applied. Claude Code saves neither of them. To allow everything, pick **all commands** from the list.
- A long rule is cut short on the line. Hover it, or open the list, to read all of it. The field wraps long rules.

### Allowing every command asks once more

![A confirmation: "Always allow every Bash command?" saying that commands that delete or change files will also run without asking, that it saves to local project settings, and that the rule can be deleted in Settings > Permissions. Buttons Cancel and Allow.](./assets/every-command-confirm.png)

**Cancel** goes back to the card. Nothing is answered or saved.

## The Classic view

The Classic prompt has the same answer as its **third choice**, after the session choice. Number keys work as before.

![The Classic prompt "Run this command?" with 1 Yes, 2 Yes, allow all commands this session, 3 Yes, allow Bash(cp README.md demo-copy.m…) in this project, 4 No.](./assets/classic-prompt.png)

For a command, the rule's name opens the same list inside the row. While the list or the field is open, number keys and **Enter** do not answer the prompt, and **Esc** closes the list first. Press **Esc** again to deny.

## See and delete allowed rules

**Settings → Permissions → Allowed tools** shows each rule with the file it is saved in. Press the trash button on a line and confirm to delete it. The next time Claude uses that tool, you are asked again.

![The Allowed tools list: under Local project settings the rules mcp__demo_notes__echo_value and Bash(touch *), under User settings the rules Bash(npm:*) and Bash(pnpm:*), each with a trash button.](./assets/settings-allowed-tools.png)

- The **Project Settings** tab shows every file that applies in the project: the local project file, the project file and your user file.
- The **User Settings** tab shows your user file only.
- If a file cannot be read, the list says why.

This is the same list as the **Allow** tab of `/permissions` in a terminal.

## Fewer answers that do not work

Some requests are asked again whatever you allowed for the session: files Claude Code guards (such as `.vscode` and `.mcp.json`), requests matched by one of your own **ask** rules, and requests a hook asks about. For these, the session choices are no longer offered, on the card, in the Classic prompt, or as **Allow all edits** in the diff review. Answer them once at a time. Files in a `.claude` folder keep their own choice, [allow edits in that folder for this session](../106-desktop_style_permission_cards/en.md).

## What it does not do

- **Settings → Permissions deletes rules. It does not add or edit them.** Add a rule from a permission request, with `/permissions` in a terminal, or by editing the file.
- **A custom rule is saved as you wrote it.** Claude Code does not check whether it can ever match. A rule with unbalanced parentheses is saved and allows nothing.
- **Commands joined with `&&`.** A rule that is the whole joined line allows exactly that line. Widening only part of it, such as `touch a.txt && touch *`, does not work. A single rule such as `touch *` covers each part of a joined command made of `touch` commands.
- **File edits** keep their own choices (Accept edits, allow all edits this session). They do not get an "in this project" line unless Claude Code suggests a rule for them.
- **A joined command with one part under your `ask` rule** still shows the session choices, and is asked about again after you pick one. Claude Code sends nothing that tells it apart from a long joined command, where the choice works.
- **Tools that must always ask** have no "in this project" line when Claude Code says so.
