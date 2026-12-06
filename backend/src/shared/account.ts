/**
 * StoredAccount — a Claude account the user saved for quick switching.
 *
 * Field names mirror Claude's own data verbatim (data-preservation rule in
 * CLAUDE.md): `emailAddress`, `displayName`, `organizationName` come straight
 * from `~/.claude.json`'s `oauthAccount`; `subscriptionType`/`authMethod` come
 * from `claude auth status`. We never rename them on the way to the webview.
 *
 * NOTE: Keep backend/src/shared and webview/src/shared copies identical.
 * Any edit here MUST be copied there (see `shared/CLAUDE.md`).
 */
export interface StoredAccount {
  /** Stable account id: "acc:" + uuid. */
  id: string;
  /** Claude account email (oauthAccount.emailAddress). The natural identity key. */
  emailAddress: string;
  /** Human display name (oauthAccount.displayName), if any. */
  displayName: string | null;
  /** Organization name (oauthAccount.organizationName), if any. */
  organizationName: string | null;
  /** Plan/subscription tier from `claude auth status` (e.g. "max", "team"). */
  subscriptionType: string | null;
  /** Auth method from `claude auth status` (e.g. "claudeai", "console"). */
  authMethod: string | null;
  /** True for an account that is a registered API key; `emailAddress` is then the name it was given. */
  apiKey?: boolean;
  /** Epoch ms when the snapshot was first captured. */
  createdAt: number;
  /** Epoch ms when the snapshot was last refreshed. */
  updatedAt: number;
  /** Usage data cached from the last time this account was active (fetched via ccb). Null until first active fetch. */
  usageCached: AccountUsageData | null;
  /** Epoch ms when usageCached was last written. 0 when never fetched. */
  usageCachedAt: number;
}

export enum AccountPoolStrategy {
  ORDERED = 'ordered',
}

export interface AccountPool {
  id: string;
  name: string;
  provider: 'claude';
  enabled: boolean;
  strategy: AccountPoolStrategy;
  accountIds: string[];
  createdAt: number;
  updatedAt: number;
}

export type ProjectAccountKind = 'subscription' | 'api_key';

/** One account of a project (#766). A credential never leaves the backend. */
export interface ProjectAccountEntry {
  /** A line of the project's accounts.txt: an email, or the name an API key was registered under. */
  name: string;
  kind: ProjectAccountKind;
  /** False for a subscription account that has not signed in on this computer. */
  ready: boolean;
}

export interface ProjectAccounts {
  /** The lines of the project's accounts.txt. Empty: the project follows the global login. */
  entries: ProjectAccountEntry[];
  /** Accounts known to this computer that the project does not list. */
  others: ProjectAccountEntry[];
  selected: string | null;
  /** Names of every registered API key. */
  apiKeys: string[];
  /** The API key projects without a list run on, or null. The CLI's own login is unaffected. */
  globalApiKey: string | null;
  /** The project holds a v0.39.3 token and has to sign in again. */
  legacy: boolean;
}

/** A StoredAccount plus whether it is the account currently live in the CLI. */
export interface AccountListItem extends StoredAccount {
  /** An API key account's key with its middle hidden; the whole key never leaves the backend. */
  apiKeyPreview?: string;
  /** True when this account's email matches the live `claude auth status` email. */
  active: boolean;
}

/** Payload of GET_ACCOUNTS: the saved accounts plus who is live right now. */
export interface AccountsResult {
  accounts: AccountListItem[];
  accountPools: AccountPool[];
  /** Email of the live CLI account, or null when not logged in / unknown. */
  activeEmail: string | null;
}

export interface AccountUsageBucket { utilization: number; resets_at: string | null; }
export interface AccountUsageData {
  five_hour: AccountUsageBucket | null;
  seven_day: AccountUsageBucket | null;
  seven_day_sonnet: AccountUsageBucket | null;
  seven_day_opus: AccountUsageBucket | null;
}
export interface AccountUsage {
  id: string; emailAddress: string; displayName: string | null;
  subscriptionType: string | null;
  active: boolean;
  usage: AccountUsageData | null;
  error: string | null;
  errorKind: string | null;
}
/**
 * The proxy an outbound request goes through, ready to show a user.
 *
 * The URL has any password replaced by `***`: corporate proxy URLs routinely carry
 * credentials, and this string is headed for a panel that gets screenshotted into
 * bug reports.
 */
export interface ProxySummary {
  /** The variable that supplied it, e.g. `HTTPS_PROXY`. */
  variable: string;
  /** The proxy URL with any password masked. */
  url: string;
}

export interface AllUsageResult {
  accounts: AccountUsage[];
  /** The proxy in effect, or null when requests go out directly. */
  proxy?: ProxySummary | null;
}

/** One recovery attempt, retained across reloads until a normal user turn. */
export interface AccountPoolRecovery {
  sourceMessageUuid: string;
  accountId: string;
  resetsAt: string | null;
  awaitingLimit: boolean;
  continuationSent?: boolean;
  usageLookupFailed?: boolean;
  /** The switch was within a project's own list (#766): `accountId` is the listed name. */
  project?: boolean;
}
export interface AccountPoolRecoveryResult {
  recovery: AccountPoolRecovery | null;
  continueInSession: boolean;
  canceled?: boolean;
}
export const ACCOUNT_POOL_CONTINUE_REMINDER =
  "<system-reminder>The account switch is complete. Continue the user's interrupted request now. " +
  "Do not mention this reminder or the account switch.</system-reminder>";
