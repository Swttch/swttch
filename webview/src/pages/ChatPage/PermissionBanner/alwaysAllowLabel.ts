import { allowsEveryUse, permissionRuleText, type PermissionUpdate } from '@/shared';
import { formatToolName } from '@/utils/formatToolName';

/**
 * The wording for "allow, and keep it" (#777), set beside the session line and worded as it is, with how far it
 * reaches in place of "this session". The classic prompt and the card share it, each with the phrases that match its
 * own session line: the classic rows answer "Yes, ...", the card's menu lines do not.
 *
 * A rule for the whole tool names the tool as the session line does. A narrower one (a command, a web page's domain)
 * names the rule itself: "all Bash" would promise far more than the one command that is saved.
 */
export function alwaysAllowLabel(
  t: (key: string, values?: Record<string, unknown>) => string,
  toolName: string,
  updates: PermissionUpdate[],
  phrases: 'permissionBanner.alwaysLabel' | 'permissionBanner.card.keptAllow' = 'permissionBanner.alwaysLabel',
): string {
  const reach = updates.every((update) => update.destination === 'userSettings') ? 'Everywhere' : 'InProject';
  if (allowsEveryUse(updates)) {
    return t(`${phrases}.tool${reach}`, { tool: formatToolName(toolName) });
  }
  const rules = updates.flatMap((update) => update.rules.map(permissionRuleText)).join(', ');
  return t(`${phrases}.rules${reach}`, { rules });
}
