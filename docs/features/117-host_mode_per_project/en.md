# Choose where the chat opens for each project

> Language: **English** · [한국어](./ko.md)

## What's new

The place where the chat opens (**Settings → General → Preferred Location**, either **Sidebar** or **Panel**) used to be one value for the whole computer. A person who had a sidebar-friendly project and a project that needed a full editor tab could not have both, and changing it in one JetBrains product changed it in every other one ([#713](https://github.com/Swttch/swttch/issues/713)).

Now the row is on the **Project settings (local)** tab as well:

- On the **User settings (global)** tab, the choice is the default for every project.
- On the **Project settings (local)** tab, the choice is for the open project only. Other projects keep the global default.

![The Project settings tab of Settings, in the Korean interface. The row titled "기본 위치" (Preferred Location) shows a dropdown set to "사이드바" (Sidebar) and is enabled, while the row below it, "설정 열기 방식", is dimmed because it can only be set globally.](./assets/project-tab.png)

A project that has its own choice shows a project badge and can hand the choice back to the global one, like the other settings.

## Windows do not affect each other

Each project window follows the value that applies to its own project. Changing the choice in one window does not move the chat in another window. Changing the global value moves only the windows whose project has no choice of its own.

![The IDE window of a second project, opened after the first project was set to Sidebar. The chat opens as an editor tab, because that project has no choice of its own and the global default is Panel.](./assets/other-project.png)

## What stays shared

The settings file is still one per computer (`~/.claude-code-gui`), so PyCharm, WebStorm and the other JetBrains products read the same values. This follows how Claude itself keeps one set of settings per machine. Settings are not split by JetBrains product.

## How it was checked

In IntelliJ IDEA 2024.2 with two projects open at once, the choice was set to Sidebar on the first project's tab only. That project's settings file held `tool-window`, and the second project still opened its chat as an editor tab. Then the global value was set to Sidebar and back to Panel: only the second project followed, and the first kept its own value. The newer IDE line (2026.3) was not checked.
