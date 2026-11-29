import { useCallback, useMemo, type ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { ApprovalPanel } from './ApprovalPanel';
import { OptionItem } from './ApprovalPanel/OptionButton';
import { TitleWithFileLink } from './PermissionBanner/TitleWithFileLink';
import { desktopCardPreview, permissionPreview, permissionSubtitle } from './PermissionBanner/PermissionPreview';
import { alwaysAllowLabel } from './PermissionBanner/alwaysAllowLabel';
import { RuleSentence } from './PermissionBanner/RuleScopeLine';
import { canChooseRule } from './PermissionBanner/ruleChoice';
import { useRuleChoice } from './PermissionBanner/useRuleChoice';
import { DesktopPermissionCard, usesDesktopPermissionCard } from './PermissionBanner/DesktopPermissionCard';
import { useTranscriptViewMode } from './message-renderers/transcriptViewMode';
import { useChatStreamContext } from '../../contexts/ChatStreamContext';
import { useOpenDiffReview } from '../../hooks/useOpenDiffReview';
import { useAutoOpenDiffReview } from '../../hooks/useAutoOpenDiffReview';
import { PendingPermission } from '../../hooks/usePendingPermissions';
import { parseWorkflowName } from '@/utils/workflowName';
import { humanizeMcpToolName } from './message-renderers/ToolRenderers/Mcp/humanize';
import { formatToolName } from '@/utils/formatToolName';
import { useTranslation } from '@/i18n';
import { useSessionContext } from '@/contexts/SessionContext';
import { useEnableAllowAllCommands } from '@/hooks/useEnableAllowAllCommands';
import { InputModeValues } from '@/types/chatInput';
import {
  FILE_EDIT_TOOLS,
  alwaysAllowFromSuggestions,
  alwaysAllowScope,
  claudeFolderOf,
  isKeptBeyondSession,
  sessionAllowHolds,
  type ClaudeFolder,
  type PermissionUpdate,
} from '@/shared';
import { useWorkingDirOrNull } from '@/contexts/WorkingDirContext';
import { useClaudeHomeDir } from '@/contexts/ClaudeSettingsContext';

interface Props {
  permission: PendingPermission;
  onApprove: () => void;
  onApproveForSession: () => void;
  /**
   * Approve and install what the CLI suggested keeping: the desktop card's "Always allow", the classic prompt's
   * "don't ask again".
   */
  onApproveAlways?: (rules?: PermissionUpdate[]) => void;
  /** Approve a file change on its way to Accept edits, adding the folder the CLI suggested (the card's "Always allow"). */
  onApproveAcceptEdits?: () => void;
  onDeny: (reason?: string) => void;
  /**
   * Show the review as an overlay over this screen.
   *
   * Only called when the settings ask for one; every other surface opens a
   * window this panel does not own (an IDE editor tab, a browser tab), so it has
   * nothing to hand back. Absent where no overlay can be mounted.
   */
  onOpenDiffOverlay?: (toolUseId: string) => void;
}

/**
 * Stands in for the file name while the title's shape is worked out. Not a
 * string any translation would contain, so finding it locates the slot exactly.
 */
const FILE_MARKER = '\u0000file\u0000';

function basename(filePath: string): string {
  if (typeof filePath !== 'string') return '';
  return filePath.split('/').pop() || filePath;
}

/**
 * Which title to show, kept as (key, file) rather than a finished sentence so
 * the file name can be rendered as a link to the review diff. `file` is empty
 * for the tools that name no file.
 */
interface TitleParts {
  key: string;
  /** Interpolations the title needs besides the file name. */
  values: Record<string, string>;
  /** The linkable file name, or empty when this title names no file. */
  file: string;
}

/**
 * The wording for "yes, and stop asking this session".
 *
 * Every file-editing tool reads the SAME label, because answering it grants the
 * whole edit family rather than the one tool that happened to ask
 * (buildSessionPermissionUpdate). A label naming only Write while the rule also
 * covers Edit would promise less than it does.
 *
 * It also has to stay one fixed phrase because other surfaces point at it by
 * name: the IDE's diff review says where "allow all edits this session" lives,
 * and a reader who then finds "allow all writes this session" on screen has
 * been sent to something they cannot recognise.
 */
function getSessionLabel(t: TFunction, toolName: string, claudeFolder?: ClaudeFolder): string {
  // A file in a guarded .claude folder: "all edits" would not stop the CLI asking, so the line names the folder.
  if (claudeFolder) return t(`permissionBanner.sessionLabel.${claudeFolder === 'user' ? 'claudeUserFolder' : 'claudeFolder'}`);
  if ((FILE_EDIT_TOOLS as readonly string[]).includes(toolName)) {
    return t('permissionBanner.sessionLabel.edit');
  }
  switch (toolName) {
    case 'Bash':
      return t('permissionBanner.sessionLabel.bash');
    case 'Delete':
      return t('permissionBanner.sessionLabel.delete');
    case 'Read':
      return t('permissionBanner.sessionLabel.read');
    case 'Workflow':
      return t('permissionBanner.sessionLabel.workflow');
    default:
      if (toolName.startsWith('mcp__')) {
        return t('permissionBanner.sessionLabel.mcp', { scope: formatToolName(toolName) });
      }
      return t('permissionBanner.sessionLabel.default', { tool: formatToolName(toolName) });
  }
}

/**
 * Which title to show for this tool.
 *
 * Reported as (key, interpolation, file) rather than a finished sentence so the
 * file name can be rendered as a link to the review diff. `file` is empty for
 * the tools that name none, and those render as plain text.
 *
 * MCP tools own their humanized title and must NOT go through the file-path
 * logic: their inputs are arbitrary per-tool schemas and some reuse `path` for
 * a non-string value (e.g. xdebug_get_value_by_path sends
 * `path: ["greeter","name"]`), which would crash basename() and take down the
 * whole chat. The file logic is only valid for the built-in tools.
 */
function titleParts(toolName: string, input: Record<string, unknown>): TitleParts {
  if (toolName.startsWith('mcp__')) {
    return {
      key: 'permissionBanner.allowMcpTool',
      values: { tool: humanizeMcpToolName(toolName) },
      file: '',
    };
  }

  const filePath = (input.file_path as string) || (input.path as string) || '';
  const file = filePath ? basename(filePath) : '';
  const withFile = (yes: string, no: string): TitleParts =>
    file ? { key: yes, values: { file }, file } : { key: no, values: {}, file: '' };

  switch (toolName) {
    case 'Edit':
      return withFile('permissionBanner.editWithFile', 'permissionBanner.editNoFile');
    case 'Write':
      return withFile('permissionBanner.writeWithFile', 'permissionBanner.writeNoFile');
    case 'Delete':
      return withFile('permissionBanner.deleteWithFile', 'permissionBanner.deleteNoFile');
    case 'Read':
      return withFile('permissionBanner.readWithFile', 'permissionBanner.readNoFile');
    case 'NotebookEdit':
      return withFile(
        'permissionBanner.editNotebookWithFile',
        'permissionBanner.editNotebookNoFile',
      );
    case 'Bash':
      return { key: 'permissionBanner.runCommand', values: {}, file: '' };
    case 'Workflow':
      return {
        key: 'permissionBanner.allowWorkflow',
        values: { name: parseWorkflowName(input) },
        file: '',
      };
    default:
      return { key: 'permissionBanner.allowTool', values: { tool: toolName }, file: '' };
  }
}

export function PermissionBanner(props: Props) {
  const { permission, onApprove, onApproveForSession, onApproveAlways, onApproveAcceptEdits, onDeny, onOpenDiffOverlay } = props;
  const workingDir = useWorkingDirOrNull()?.workingDirectory;
  const homeDir = useClaudeHomeDir();
  const claudeFolder = claudeFolderOf(permission.toolName, permission.input, workingDir, homeDir);
  const viewMode = useTranscriptViewMode();
  const { stop } = useChatStreamContext();
  const openDiffReview = useOpenDiffReview();
  const { t } = useTranslation('chat');

  const parts = useMemo(
    () => titleParts(permission.toolName, permission.input),
    [permission.toolName, permission.input],
  );

  const openDiff = useCallback(() => {
    // Looking at the change is not answering the question: the request stays
    // open and the turn keeps running.
    void openDiffReview(permission.toolUseId).then((result) => {
      if (result.kind === 'overlay') onOpenDiffOverlay?.(result.toolUseId);
    });
  }, [openDiffReview, permission.toolUseId, onOpenDiffOverlay]);

  // Shown without being asked for, the way the IDE shows it. The file link below
  // stays: it is how the review is reached again after being closed.
  useAutoOpenDiffReview(permission.toolUseId, onOpenDiffOverlay);

  /**
   * The file name links to the review, which the user may have closed while its
   * question is still up.
   *
   * Every host can show one now — the IDE's viewer or our own page — so the only
   * reason to fall back to plain text is a prompt with no file in it. Before the
   * built-in page existed this also checked for an IDE, and a browser got a name
   * it could not click.
   */
  const title = useMemo(() => {
    if (!parts.file) return t(parts.key, { ...parts.values, file: parts.file });
    // Translate a second time with a marker in the file's place, so the link
    // lands exactly where this language puts the name — rather than searching
    // the sentence for the name, which could also match the words around it.
    const marked = t(parts.key, { ...parts.values, file: FILE_MARKER });
    return (
      <TitleWithFileLink template={marked} marker={FILE_MARKER} file={parts.file} onOpen={openDiff} />
    );
  }, [t, parts, openDiff]);

  const isWorkflow = permission.toolName === 'Workflow';
  const subtitle = isWorkflow
    ? (permission.input.description as string | undefined)
    : permissionSubtitle(permission.toolName, permission.input);
  const preview = useMemo(
    () => permissionPreview(permission.toolName, permission.input),
    [permission.toolName, permission.input],
  );
  const desktopPreview = useMemo(
    () => desktopCardPreview(permission.toolName, permission.input) ?? preview,
    [permission.toolName, permission.input, preview],
  );
  // A read outside the working directories says why the CLI asks, in the CLI's words; a command says what it is for.
  const desktopSubtitle = ['Read', 'Edit', 'Write'].includes(permission.toolName) ? permission.decisionReason : subtitle;
  const notice = isWorkflow ? t('permissionBanner.workflowNotice') : undefined;

  /*
   * What "allow for the session" can honestly promise for this request.
   *
   * Where the CLI would ask again after it (an `ask` rule, a hook, a safety check: see sessionAllowHolds), it is
   * left out (#777).
   *
   * When the CLI will not keep a rule for it (`suppressAlwaysAllowRule`), the
   * option would approve once and then ask again on the next command, which
   * reads as the button not working. So it is either:
   *
   * - answerable, once the user has turned on "Allow all command in this
   *   session" — the GUI then answers those requests itself;
   * - shown disabled with an Enable link, in bypass mode, where the user has
   *   already chosen not to be asked and can reasonably choose this too;
   * - left out, in every other mode.
   */
  const { inputMode } = useSessionContext();
  const allowAll = useEnableAllowAllCommands();
  const suppressed = permission.suppressAlwaysAllowRule;
  const sessionHolds = sessionAllowHolds(permission.request, claudeFolder);
  const sessionOption = suppressed
    ? allowAll.enabled
      ? 'enabled'
      : inputMode === InputModeValues.BYPASS
        ? 'locked'
        : 'hidden'
    : sessionHolds
      ? 'enabled'
      : 'hidden';

  /*
   * The terminal's "don't ask again": what the CLI suggested keeping in a settings file (#777). A suggestion kept for
   * the session only is not offered here, where the session line already stands.
   */
  const keptRules = useMemo(() => {
    if (suppressed) return undefined;
    const updates = alwaysAllowFromSuggestions(permission.toolName, permission.suggestions);
    return updates && isKeptBeyondSession(updates) ? updates : undefined;
  }, [suppressed, permission.toolName, permission.suggestions]);

  const alwaysScope = alwaysAllowScope(permission.toolName, permission.suggestions);
  const rule = useRuleChoice({
    requestId: permission.controlRequestId,
    toolName: permission.toolName,
    scopeLine: alwaysScope ? t(`permissionBanner.card.scope.${alwaysScope}`) : t('permissionBanner.card.alwaysAllowHint'),
    onAllow: onApproveAlways ?? onApprove,
  });
  // A command's rule can be widened or rewritten here as on the card, except where the CLI would ask again anyway.
  const choosableRules =
    keptRules && sessionHolds && !claudeFolder && canChooseRule(permission.toolName, keptRules) ? keptRules : undefined;

  const choices = useMemo(() => {
    const rows: Array<{ action: 'once' | 'session' | 'deny' | 'always'; option: Omit<OptionItem, 'key'> }> = [
      { action: 'once', option: { label: t('permissionBanner.yes') } },
    ];
    if (sessionOption !== 'hidden') {
      const label = getSessionLabel(t, permission.toolName, claudeFolder);
      rows.push({
        action: 'session',
        option:
          sessionOption === 'enabled'
            ? { label }
            : {
                label,
                disabled: true,
                trailing: (
                  <button
                    type="button"
                    onClick={() => void allowAll.enable()}
                    className="text-[1rem] font-medium text-accent-claude underline underline-offset-2 transition-opacity hover:opacity-80"
                  >
                    {t('permissionBanner.enableSessionOption')}
                  </button>
                ),
              },
      });
    }
    // Under the session line, where the terminal puts its "don't ask again".
    if (keptRules) {
      const label = alwaysAllowLabel(t, permission.toolName, keptRules);
      let content: ReactNode;
      if (choosableRules) {
        const reach = choosableRules.every((update) => update.destination === 'userSettings') ? 'Everywhere' : 'InProject';
        const [before, after = ''] = t(`permissionBanner.alwaysLabel.rules${reach}`, { rules: FILE_MARKER }).split(FILE_MARKER);
        content = (
          <RuleSentence
            inline
            toolName={permission.toolName}
            suggested={choosableRules}
            command={permission.input.command}
            choice={rule.choice}
            panel={rule.panel}
            onChoose={rule.choose}
            onPanel={rule.setPanel}
            before={before}
            after={after}
          />
        );
      }
      rows.push({ action: 'always', option: { label, content } });
    }
    rows.push({ action: 'deny', option: { label: t('permissionBanner.no') } });
    return rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, permission.toolName, permission.input.command, claudeFolder, sessionOption, keptRules, choosableRules, rule.choice, rule.panel, rule.choose, rule.setPanel, allowAll.enable]);

  const options: OptionItem[] = useMemo(
    () => choices.map((choice, index) => ({ ...choice.option, key: String(index + 1) })),
    [choices],
  );

  const handleOptionSelect = useCallback((index: number) => {
    const action = choices[index]?.action;
    if (action === 'once') onApprove();
    else if (action === 'session') onApproveForSession();
    else if (action === 'deny') onDeny();
    else if (action === 'always') {
      if (choosableRules) rule.allow(choosableRules);
      else (onApproveAlways ?? onApprove)();
    }
  }, [choices, choosableRules, rule, onApprove, onApproveForSession, onApproveAlways, onDeny]);

  /**
   * Cancelling is "stop what you are doing", not "no to this one file".
   *
   * A denial on its own only answers this request: the turn keeps running, and
   * Claude moves on to the next tool call and writes up the refusal — so an
   * interruption comes back as an answer. Ending the turn as well is what the
   * other two prompt panels already do (AcceptPlanPanel, AskUserQuestion).
   */
  const { panel: rulePanel, setPanel: setRulePanel } = rule;
  const handleCancel = useCallback(() => {
    // What is open under a rule's name closes first.
    if (rulePanel !== 'closed') {
      setRulePanel('closed');
      return;
    }
    onDeny();
    stop();
  }, [rulePanel, setRulePanel, onDeny, stop]);

  /*
   * No diff is drawn in this panel.
   *
   * It used to be, for hosts with no IDE: the change was shown inline, capped at
   * a fixed height and dropped to a single column below 720px, because the chat
   * column is not wide enough for two. Every one of those was a compromise
   * forced by the container rather than a choice about reviewing.
   *
   * The review now gets a window of its own on every host — an IDE editor tab,
   * a browser tab, or an overlay — and the file name above is the way in.
   */

  // In the views that follow the desktop app, a command is asked about the way the desktop app asks (#673).
  if (usesDesktopPermissionCard(permission.toolName, viewMode)) {
    return (
      <DesktopPermissionCard
        permission={permission}
        subtitle={desktopSubtitle}
        preview={desktopPreview}
        onApprove={onApprove}
        onApproveAlways={onApproveAlways ?? onApprove}
        onApproveAcceptEdits={onApproveAcceptEdits}
        claudeFolder={claudeFolder}
        sessionAllowHolds={sessionHolds}
        onOpenReview={openDiff}
        // The same three outcomes the classic prompt's session line has (sessionOption above): answerable, a link that turns
        // the "Allow all command" switch on, or nothing.
        onApproveForSession={sessionOption === 'enabled' ? onApproveForSession : undefined}
        onEnableSessionAllow={sessionOption === 'locked' ? allowAll.enable : undefined}
        keyboardPaused={allowAll.confirmOpen}
        onDeny={() => onDeny()}
      />
    );
  }

  return (
    <>
    <ApprovalPanel
      keyboardPaused={allowAll.confirmOpen || rule.confirmDialog !== null}
      title={title}
      collapsedTitle={t(parts.key, { ...parts.values, file: parts.file })}
      subtitle={subtitle}
      notice={notice}
      preview={preview}
      options={options}
      onOptionSelect={handleOptionSelect}
      textareaPlaceholder={t('permissionBanner.textareaPlaceholder')}
      onTextSubmit={(text) => onDeny(text)}
      onCancel={handleCancel}
    />
    {rule.confirmDialog}
    </>
  );
}
