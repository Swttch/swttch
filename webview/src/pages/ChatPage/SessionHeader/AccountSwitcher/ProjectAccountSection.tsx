import { CheckIcon } from '@heroicons/react/24/outline';
import type { AccountListItem, ProjectAccountEntry } from '@/shared';
import { useTranslation } from '@/i18n';
import { PinToggle, type ProjectPinValue } from './ProjectPin';
import { AccountSummary } from './AccountSummary';

const key = (suffix: string) => `sessionHeader.accountSwitcher.projectAccount.${suffix}`;

export function ApiKeyBadge() {
  const { t } = useTranslation('chat');
  return (
    <span className="shrink-0 text-[0.6923rem] text-text-tertiary border border-border-default rounded px-1">
      {t(key('badgeApiKey'))}
    </span>
  );
}

function Row(props: {
  entry: ProjectAccountEntry;
  /** The saved account of the same email, which knows the name and when it was saved. */
  saved?: AccountListItem;
  pinned: boolean;
  selected?: boolean;
  /** Choosing the row itself. Absent: the pin is the only action. */
  onClick?: () => void;
  onPin: () => void;
}) {
  const { entry, saved, pinned, selected, onClick, onPin } = props;
  const { t } = useTranslation('chat');
  return (
    <div className="group flex items-center hover:bg-surface-hover transition-colors pe-2">
      <button
        onClick={onClick}
        disabled={!onClick}
        className="min-w-0 flex-1 flex items-center gap-2 ps-3 pe-2 py-1.5 text-start disabled:cursor-default"
      >
        <AccountSummary
          account={saved ?? { id: entry.name, displayName: null, emailAddress: entry.name }}
          badge={entry.kind === 'api_key' ? <ApiKeyBadge /> : undefined}
          status={
            pinned && !entry.ready ? (
              <span className="text-[0.7077rem] text-state-error-fg whitespace-nowrap">{t(key(entry.kind === 'api_key' ? 'apiKey.missing' : 'needsLogin'))}</span>
            ) : selected ? (
              <CheckIcon className="w-4 h-4 text-state-success-fg" />
            ) : undefined
          }
        />
      </button>
      {/* An account the project does not list shows its pin on hover; a screen without hover shows it always. */}
      <span
        className={pinned ? "" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100"}
      >
        <PinToggle pinned={pinned} onClick={onPin} />
      </span>
    </div>
  );
}

/** The menu of a project that has its own account list: its accounts, then the others. */
export function ProjectAccountSection(props: {
  project: ProjectPinValue;
  savedAccounts: AccountListItem[];
  onClose: () => void;
}) {
  const { project, savedAccounts, onClose } = props;
  const { t } = useTranslation('chat');
  const savedFor = (name: string) => savedAccounts.find((a) => a.emailAddress.toLowerCase() === name.toLowerCase());
  const { entries, others, selected } = project.accounts;

  const choose = (entry: ProjectAccountEntry) => {
    onClose();
    if (entry.ready || entry.kind === 'api_key') void project.use(entry.name);
    else project.signIn(entry.name);
  };

  return (
    <div className="max-h-[18rem] overflow-y-auto py-1">
      <p className="px-3 py-1 text-[0.7077rem] text-text-tertiary">{t(key('sectionProject'))}</p>
      {entries.map((entry) => (
        <Row
          key={entry.name}
          entry={entry}
          saved={savedFor(entry.name)}
          pinned
          selected={entry.name.toLowerCase() === selected?.toLowerCase()}
          onClick={() => choose(entry)}
          onPin={() => void project.remove(entry.name)}
        />
      ))}
      {others.length > 0 && (
        <p className="px-3 py-1 text-[0.7077rem] text-text-tertiary">{t(key('sectionOthers'))}</p>
      )}
      {others.map((entry) => (
        <Row key={entry.name} entry={entry} saved={savedFor(entry.name)} pinned={false} onPin={() => choose(entry)} />
      ))}
    </div>
  );
}
