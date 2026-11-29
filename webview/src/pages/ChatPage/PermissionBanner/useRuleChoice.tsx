import { useEffect, useState } from 'react';
import { useTranslation } from '@/i18n';
import { useConfirmDialog } from '@/components/ConfirmDialog/useConfirmDialog';
import type { PermissionUpdate } from '@/shared';
import { rulesForChoice, type RuleChoice } from './ruleChoice';
import type { RuleScopePanel } from './RuleScopeLine';

interface Params {
  /** Which request is being asked about: each one starts from what the CLI suggested. */
  requestId: string;
  toolName: string;
  /** Where the rule is kept, in words. */
  scopeLine: string;
  /** Answer the request. [rules] is what to keep in place of the suggestion; none means the suggestion itself. */
  onAllow: (rules?: PermissionUpdate[]) => void;
}

/**
 * How much a command's "allow ... in this project" line keeps (#777): the choice, what is open under its name, and the
 * answer. Keeping every command is far wider than what was asked about, so that answer is asked twice. Shared by the
 * card and the classic prompt.
 */
export function useRuleChoice({ requestId, toolName, scopeLine, onAllow }: Params) {
  const { t } = useTranslation('chat');
  const { confirm, confirmDialog } = useConfirmDialog();
  const [picked, setPicked] = useState<{ requestId: string; choice: RuleChoice }>();
  const [panel, setPanel] = useState<RuleScopePanel>('closed');
  useEffect(() => setPanel('closed'), [requestId]);

  const choice: RuleChoice = picked?.requestId === requestId ? picked.choice : { kind: 'suggested' };
  const choose = (next: RuleChoice) => setPicked({ requestId, choice: next });

  const allow = (suggested: PermissionUpdate[]) => {
    if (choice.kind === 'suggested') return onAllow();
    const rules = rulesForChoice(toolName, suggested, choice);
    if (choice.kind === 'custom') return onAllow(rules);
    const values = { tool: toolName, scope: scopeLine };
    void confirm({
      title: t('permissionBanner.card.ruleScope.confirmTitle', values),
      message: t('permissionBanner.card.ruleScope.confirmMessage', values),
      confirmLabel: t('permissionBanner.card.ruleScope.confirmLabel'),
      variant: 'danger',
    }).then((yes) => {
      if (yes) onAllow(rules);
    });
  };

  return { choice, choose, panel, setPanel, allow, confirmDialog };
}
