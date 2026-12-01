# Developer tools moved off F12 and into settings

Once you had opened the chat panel, every `Alt+F12` after that opened the
DevTools window instead of the IDE terminal. In WebStorm `Alt+F12` is the
built-in shortcut for the Terminal tool window, and it had stopped working.

DevTools are now bound to **no key at all**. You open them from
Settings → IDE integration → **Developer tools** → **Open**.

## What changed

| | Before | Now |
| --- | --- | --- |
| `F12` | Opened DevTools | Does whatever your IDE does |
| `Alt+F12` | Opened DevTools | Opens the Terminal tool window |
| To open DevTools | `F12` | Settings → IDE integration → Developer tools → **Open** |

The button opens the same DevTools window as before, in its own window. Only the
way in changed; the tools themselves are unchanged.

If you are using the app in a browser, this button appears disabled. Use your
browser's own developer tools there.

With several chat tabs, split tabs or project windows open, the button opens the
DevTools of the chat you pressed it in. On a Mac, `Cmd+Option+I` does the same.

## Where a DevTools window would freeze the IDE

On a Windows IDE that runs its embedded browser (JCEF) out of process, the
default since 2025.1, opening a DevTools window freezes every JCEF view in the
IDE, the chat included. The views come back only after you quit the IDE
completely and start it again. This is a bug in the JetBrains IDE
([IJPL-261739](https://youtrack.jetbrains.com/issue/IJPL-261739)). The
**Open DevTools** right-click item that the registry key
`ide.browser.jcef.contextMenu.devTools.enabled` adds freezes them the same way.

There the **Open** button opens no window. It explains what would happen and
gives you two other ways.

![The dialog titled "Developer tools windows can't be opened in this IDE", with a folded line "Inspect the Swttch screen inside the IDE from Chrome" and the buttons "Close" and "Open in browser"](./assets/blocked-dialog.png)

**Inspect the chat inside the IDE from Chrome.** Nothing freezes, and you see
the console messages that are already there. The dialog lists the same steps when
you unfold that line.

![The same dialog with the line unfolded into five steps, starting with "Press Ctrl+Shift+A, search for Registry"](./assets/blocked-dialog-steps.png)

1. Press `Ctrl+Shift+A`, search for `Registry` and open **Registry…**.
2. Set `ide.browser.jcef.debug.port` to `9222` and restart the IDE.
3. Enter `chrome://inspect/#devices` in Chrome's address bar.
4. In the list under `localhost:9222`, click **inspect** for the Swttch screen.
5. When you are done, set the value back to `-1` and restart the IDE. While the
   port is open, other programs on your computer can also connect to the screens
   inside the IDE.

**Open in browser** opens the Swttch screen anew in your web browser, where the
browser's own developer tools work. Errors that already happened inside the IDE
do not show up on the new screen.

## Why we changed it

Searching the keymap did nothing, and turning off the registry key
(`ide.browser.jcef.contextMenu.devTools.enabled`) did nothing either. The person
who reported this had already tried both — and neither one touches this path.

The chat is drawn by an embedded browser whose key handler sits **below
IntelliJ's shortcut system**. Anything it takes never reaches the IDE, so
whatever the IDE has bound to F12 simply never fires, and no IDE setting can
give it back.

Our first thought was to keep F12 and pass only the modified combinations
through. Measuring what the key actually delivers ruled that out: **F12 on its
own already opened DevTools and the terminal at the same time.** F12 is a key the
IDE already uses, so anything we bind there competes with a shortcut that is not
ours.

So instead of refining the condition, we dropped the key entirely. DevTools are
not something you open often, and giving the keyboard back is worth more than
saving a few clicks.

## Notes

- This applies when running inside a JetBrains IDE.
- Issues: [#333](https://github.com/Swttch/swttch/issues/333),
  [#690](https://github.com/Swttch/swttch/issues/690)
