/**
 * A `--settings` value passed inline on the command line, for a one-shot CLI.
 *
 * On Windows the CLI is started through cmd.exe without any quoting of the arguments, which
 * strips unescaped double quotes and would leave invalid JSON. `\"` survives cmd.exe and is
 * turned back into `"` when the launcher splits its command line.
 *
 * Only for settings whose JSON holds no space and no cmd.exe operator (`& | < > ^ %`): quotes
 * are all this covers. Anything with a user's own text in it goes in a settings file instead.
 */
export function inlineSettingsArg(
  settings: Record<string, string | boolean | number>,
  platform: NodeJS.Platform = process.platform,
): string {
  const json = JSON.stringify(settings);
  return platform === 'win32' ? json.replace(/"/g, '\\"') : json;
}
