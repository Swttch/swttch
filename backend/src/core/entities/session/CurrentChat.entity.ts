import { AbstractEntity } from '../AbstractEntity';
import { Column, RawRow } from '../Column';

/**
 * The chat the user was on last, with the default view it had then (`current_chats`). One row at most.
 *
 * A change of that default releases the view the session keeps. It is written down so that this still works after the
 * backend starts again, when the settings screen may be the only one open and nothing says which chat came before
 * it (#777). A chat that has not started a session yet is not kept: its pick lives in the screen holding it.
 */
export class CurrentChat extends AbstractEntity {
  static readonly COLUMNS = AbstractEntity.columnsWith(
    new Column('sessionId', 'string'),
    new Column('workingDir', 'nullable-string'),
    new Column('defaultView', 'string'),
  );

  constructor(
    id: number,
    projectId: number | null,
    /** The session, as the CLI names it. */
    public sessionId: string,
    /** The directory the screen was in, whose settings give the default; null when the screen named none. */
    public workingDir: string | null,
    /** The default view in effect for that directory when the chat was last seen (a `TranscriptViewChoice`). */
    public defaultView: string,
  ) {
    super(id, projectId);
  }

  /** A row that has not been inserted yet, so it has no number. */
  static draft(sessionId: string, workingDir: string | null, defaultView: string): CurrentChat {
    return new CurrentChat(0, null, sessionId, workingDir, defaultView);
  }

  static fromRow(row: RawRow): CurrentChat {
    return new CurrentChat(
      row.int('id'),
      row.nullableInt('projectId'),
      row.string('sessionId'),
      row.nullableString('workingDir'),
      row.string('defaultView'),
    );
  }

  get columns(): readonly Column[] {
    return CurrentChat.COLUMNS;
  }

  toJSON() {
    return {
      id: this.id,
      projectId: this.projectId,
      sessionId: this.sessionId,
      workingDir: this.workingDir,
      defaultView: this.defaultView,
    };
  }
}
