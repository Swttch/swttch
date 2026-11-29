# Catalog

Status: Implemented
Last verified: 2026-11-29 on branch `feat/777-permanent-tool-allow` (not yet merged)

The tables of the entity system. Each row of this index points at the code that owns the table. What a table's columns mean is in its entity class; how a feature uses it is in that feature's documentation.

| Table | Domain | What it holds | Owner |
|---|---|---|---|
| `table_metadatas` | `system` | Last id, counts and layout version of every table | `system/TableMetadata.entity.ts` |
| `system_migrations` | `system` | The migrations that have run (an existing name; an exception to the naming rule) | `system/SystemMigration.entity.ts` |
| `unread_folders` | `system` | The folders whose old files a migration could not read, kept until the program has read them | `system/UnreadFolder.entity.ts`; `migration/UnreadFolderRetry.ts` |
| `projects` | `project` | Every working directory the program knows, with its session counts, pin, alias, note and whether the user removed it from the list | `project/Project.entity.ts`; `features/getProjectsList.ts`, `features/syncProjectsList.ts`, `features/projectPreferences.ts` |
| `prompt_items` | `prompt` | Saved prompts of the prompt library | `prompt/PromptItem.entity.ts`; `docs/features/064-prompt_library/` |
| `prompt_categories` | `prompt` | Prompt categories, shared by every project | `prompt/PromptCategory.entity.ts` |
| `prompt_category_item_links` | `prompt` | Which prompt sits in which category, and its place there | `prompt/PromptCategoryItemLink.entity.ts` |
| `composer_drafts` | `composer` | The composer draft of a session: the message being written and the edits made to sends recalled from the history. Pictures are files under `composer-drafts/<sessionId>/` | `composer/ComposerDraft.entity.ts`; `features/composerDrafts.ts` |
| `current_chats` | `session` | The chat the user was on last and the default view it had then, so a change of that default releases its view even after the backend starts again. One row at most | `session/CurrentChat.entity.ts`; `features/currentChatScreen.ts` |
| `session_views` | `session` | The chat view each session is in: what its screen was switched to, or the default in effect when it was first shown | `session/SessionView.entity.ts`; `features/sessionViews.ts` |

When you add a table, add a row here.

## Tables another program owns

These files sit under the same `entities/` folder and follow the same line format, but this program does not own them: it never writes them, they are not registered in `table_metadatas`, and their ids are strings. They are read with a path of their own, which is the one exception to rule 6 of this folder's `CLAUDE.md`, and only by the code named here.

| Table | Domain | What it holds | Owner | Read here by |
|---|---|---|---|---|
| `session_marks` | `sidebar` | What the session-management MCP records about a session that the CLI has no place for: which session started it, its short name, when it was archived | `@swttch/session-manager-mcp` (the only writer) | `features/sessionMarks.ts`, which puts each row, whole, on its row of the session list |
