import { TrashIcon } from '@heroicons/react/24/outline';
import { Tooltip } from '@/components/Tooltip';
import { useTranslation } from '@/i18n';
import type { PermissionRuleFile } from '@/shared';

/** About what three lines of the list hold; a longer rule is cut there and read on hover. */
const LONG_RULE = 160;

interface Props {
  entry: PermissionRuleFile;
  /** While a removal is on its way, so a second one is not started against a list about to change. */
  disabled: boolean;
  onDelete: (rule: string) => void;
}

/** One settings file: which it is, where it is, and each rule in it with the way to remove it. */
export function RuleFileGroup(props: Props) {
  const { entry, disabled, onDelete } = props;
  const { t } = useTranslation('settings');

  return (
    <div data-testid={`allowed-tools-${entry.source}`}>
      <p className="text-[0.9230rem] font-medium text-text-secondary">
        {t(`permissions.allowedTools.source.${entry.source}`)}
      </p>
      <p className="text-[0.8461rem] text-text-tertiary break-all" dir="ltr">
        {entry.file}
      </p>
      {entry.unreadable ? (
        <p className="text-[0.9230rem] text-state-error-fg break-words">
          {t('permissions.allowedTools.unreadable', { reason: entry.unreadable })}
        </p>
      ) : (
        <ul className="mt-1.5 rounded-lg border border-border-subtle divide-y divide-border-subtle">
          {/* A file may spell one rule twice; both lines are shown, and removing the rule removes both. */}
          {entry.allow.map((rule, index) => (
            <li key={`${index}:${rule}`} className="flex items-center gap-2 py-1 ps-3 pe-1.5">
              {/* A saved command can run to a screenful: three lines here, the whole of it on hover. */}
              <Tooltip content={rule.length > LONG_RULE ? rule : undefined} selectable>
                <code className="min-w-0 flex-1 font-mono text-[0.9230rem] text-text-primary break-all line-clamp-3" dir="ltr">
                  {rule}
                </code>
              </Tooltip>
              <Tooltip content={t('permissions.allowedTools.remove', { rule })} placement="left">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onDelete(rule)}
                  aria-label={t('permissions.allowedTools.remove', { rule })}
                  className="shrink-0 rounded p-1 text-text-secondary hover:bg-surface-hover hover:text-text-primary disabled:opacity-50"
                >
                  <TrashIcon className="h-4 w-4" />
                </button>
              </Tooltip>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
