import { permissionRuleText, type PermissionUpdate } from '@/shared';

/**
 * How much the "allow ... in this project" line of a command's card keeps (#777): what the CLI suggested, every
 * command of the tool, or a rule the person wrote. The terminal's own prompt lets the rule be edited too.
 */
export type RuleChoice = { kind: 'suggested' } | { kind: 'all' } | { kind: 'custom'; content: string };

/** The tools whose rules are command lines, which is what a person can widen or write. */
const COMMAND_TOOLS = new Set(['Bash', 'PowerShell']);

export function canChooseRule(toolName: string, suggested: PermissionUpdate[]): boolean {
  return COMMAND_TOOLS.has(toolName) && suggested.every((update) => update.rules.every((rule) => rule.ruleContent !== undefined));
}

/** What to save for [choice], where the CLI suggested keeping its own rules. */
export function rulesForChoice(toolName: string, suggested: PermissionUpdate[], choice: RuleChoice): PermissionUpdate[] {
  if (choice.kind === 'suggested') return suggested;
  const destination = suggested.find((update) => update.destination !== 'session')?.destination ?? suggested[0].destination;
  const rule = choice.kind === 'all' ? { toolName } : { toolName, ruleContent: choice.content };
  return [{ type: 'addRules', behavior: 'allow', destination, rules: [rule] }];
}

/** The rules of [updates] as they are written in a settings file. */
export function rulesText(updates: PermissionUpdate[]): string {
  return updates.flatMap((update) => update.rules.map(permissionRuleText)).join(', ');
}

/**
 * Whether the CLI keeps a rule written like this. It saves nothing for an empty one or a bare `*`, without a word
 * (measured with CLI 2.1.332), so those are not offered; "every command" is a choice of its own.
 */
export function isKeepableRuleContent(content: string): boolean {
  return !/^[\s*:]*$/.test(content);
}

/** The text a person starts writing from: the one suggested rule, or the command being asked about. */
export function customRuleSeed(suggested: PermissionUpdate[], command: unknown): string {
  const rules = suggested.flatMap((update) => update.rules);
  if (rules.length === 1 && rules[0].ruleContent !== undefined) return rules[0].ruleContent;
  return typeof command === 'string' ? command : '';
}
