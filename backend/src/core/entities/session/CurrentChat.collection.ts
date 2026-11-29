import { AbstractEntityCollection, EntityChange } from '../AbstractEntityCollection';
import { RawRow } from '../Column';
import { defaultTableMetadata } from '../defaultTableMetadata';
import { CurrentChat } from './CurrentChat.entity';

export class CurrentChatCollection extends AbstractEntityCollection<CurrentChat> {
  readonly domain = 'session';
  readonly table = 'current_chats';
  protected readonly columns = CurrentChat.COLUMNS;
  protected readonly schemaVersion = 1;

  constructor() {
    super(defaultTableMetadata());
  }

  protected hydrate(row: RawRow): CurrentChat {
    return CurrentChat.fromRow(row);
  }

  async current(): Promise<CurrentChat | null> {
    return (await this.all())[0] ?? null;
  }

  /** Put [chat] in place of the one kept, or add it. */
  async put(chat: CurrentChat): Promise<void> {
    const replaced = await this.mutate((rows) => {
      const stored = rows[0];
      if (!stored) return EntityChange.keep(rows, false);
      stored.sessionId = chat.sessionId;
      stored.workingDir = chat.workingDir;
      stored.defaultView = chat.defaultView;
      return EntityChange.write([stored], true);
    });
    if (!replaced) await this.insert(chat);
  }

  async clear(): Promise<void> {
    await this.mutate((rows) => (rows.length === 0 ? EntityChange.keep(rows, undefined) : EntityChange.write([], undefined)));
  }
}
