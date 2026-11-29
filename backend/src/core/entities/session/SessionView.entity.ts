import { AbstractEntity } from '../AbstractEntity';
import { Column, RawRow } from '../Column';

/**
 * The chat view one session is shown in (`session_views`): what its screen was last switched to, or the default that
 * was in effect when it was first shown. At most one row per session.
 *
 * Not a setting. The settings (the user's and a project's) say which view a session STARTS in; this says which view a
 * session is in, so a reload or opening it again draws it the same way, whatever the defaults say by then (#777).
 */
export class SessionView extends AbstractEntity {
  static readonly COLUMNS = AbstractEntity.columnsWith(
    new Column('sessionId', 'string'),
    new Column('viewMode', 'string'),
  );

  constructor(
    id: number,
    projectId: number | null,
    /** The session, as the CLI names it. */
    public sessionId: string,
    /** A `TranscriptViewChoice` (shared/): one of the transcript views, or the classic chat. */
    public viewMode: string,
  ) {
    super(id, projectId);
  }

  /**
   * A row that has not been inserted yet, so it has no number. It belongs to no project: the session id names it
   * wherever the session is listed from.
   */
  static draft(sessionId: string, viewMode: string): SessionView {
    return new SessionView(0, null, sessionId, viewMode);
  }

  static fromRow(row: RawRow): SessionView {
    return new SessionView(row.int('id'), row.nullableInt('projectId'), row.string('sessionId'), row.string('viewMode'));
  }

  get columns(): readonly Column[] {
    return SessionView.COLUMNS;
  }

  toJSON() {
    return {
      id: this.id,
      projectId: this.projectId,
      sessionId: this.sessionId,
      viewMode: this.viewMode,
    };
  }
}
