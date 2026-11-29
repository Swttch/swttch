import { AbstractEntityCollection, EntityChange } from '../AbstractEntityCollection';
import { RawRow } from '../Column';
import { defaultTableMetadata } from '../defaultTableMetadata';
import { SessionView } from './SessionView.entity';

export class SessionViewCollection extends AbstractEntityCollection<SessionView> {
  readonly domain = 'session';
  readonly table = 'session_views';
  protected readonly columns = SessionView.COLUMNS;
  protected readonly schemaVersion = 1;

  constructor() {
    super(defaultTableMetadata());
  }

  protected hydrate(row: RawRow): SessionView {
    return SessionView.fromRow(row);
  }

  async ofSession(sessionId: string): Promise<SessionView | null> {
    return (await this.where((row) => row.sessionId === sessionId))[0] ?? null;
  }

  /** Put the view of a session in place of the one it has, or add it. */
  async put(view: SessionView): Promise<void> {
    if (await this.replace(view)) return;
    const added = await this.insertMissing([view], isSameSession);
    // A row for the session appeared in between (a first showing recording the default): this pick replaces it.
    if (added.length === 0) await this.replace(view);
  }

  /** Add the view of a session that has none, and answer the view the session has from now on. */
  async putIfMissing(view: SessionView): Promise<SessionView> {
    await this.insertMissing([view], isSameSession);
    return (await this.ofSession(view.sessionId)) ?? view;
  }

  async deleteOfSession(sessionId: string): Promise<void> {
    await this.mutate((rows) => {
      const kept = rows.filter((row) => row.sessionId !== sessionId);
      return kept.length === rows.length ? EntityChange.keep(rows, undefined) : EntityChange.write(kept, undefined);
    });
  }

  private replace(view: SessionView): Promise<boolean> {
    return this.mutate((rows) => {
      const stored = rows.find((row) => isSameSession(row, view));
      if (!stored) return EntityChange.keep(rows, false);
      stored.viewMode = view.viewMode;
      return EntityChange.write(rows, true);
    });
  }
}

function isSameSession(stored: SessionView, candidate: SessionView): boolean {
  return stored.sessionId === candidate.sessionId;
}
