import { getTextContent, type LoadedMessageDto } from '../../types';
import { LoadedMessageType } from '../../dto/common';
import { isCompactBoundary, isCompactSummaryEntry } from './transcript/compact';

function timeOf(message: LoadedMessageDto): number {
  return message.timestamp ? new Date(message.timestamp).getTime() : Number.NaN;
}

function isUserEntryWith(message: LoadedMessageDto, tag: string): boolean {
  return message.type === LoadedMessageType.User && getTextContent(message).includes(tag);
}

/**
 * Put the `/compact` the user typed back in front of the compaction it started (#722).
 *
 * The CLI writes a manual `/compact` as boundary, summary, caveat, command (and then the output line), chained by
 * `parentUuid`, although the user typed the command before any of them: the command keeps the time it was typed, which
 * is earlier than the summary. Read in file order, the saved session therefore draws the divider and the summary above
 * the command that caused them, while the same session drawn live shows the command first.
 *
 * The entries need not stand next to each other (#760). The CLI also writes entries of its own between them, such as a
 * `data-flow-records` entry with no uuid, and attachments can sit in the chain between the boundary and the summary.
 * The run is therefore found through `parentUuid`: a `/compact` command whose parent is a caveat, whose parent is a
 * summary written later than the command, whose parent is a compact boundary, directly or through attachments. Each
 * parent has to come earlier in the list than its child.
 *
 * This moves the caveat and the command to just before the boundary, which is where the user typed them. Every other
 * entry keeps its place. An automatic compaction has no such command, and a command written after the summary is
 * already in the right place, so both stay as they are. The entries themselves are not edited; only their order is. A
 * list with nothing to move comes back as the same array.
 */
export function placeCompactCommand(messages: LoadedMessageDto[]): LoadedMessageDto[] {
  if (!messages.some(isCompactBoundary)) return messages;

  const indexByUuid = new Map<string, number>();
  messages.forEach((message, index) => {
    if (message.uuid) indexByUuid.set(message.uuid, index);
  });
  const parentOf = (child: LoadedMessageDto): LoadedMessageDto | undefined => {
    const index = child.parentUuid ? indexByUuid.get(child.parentUuid) : undefined;
    if (index === undefined || index >= indexByUuid.get(child.uuid!)!) return undefined;
    return messages[index];
  };

  /** What goes in front of each boundary. */
  const leads = new Map<LoadedMessageDto, LoadedMessageDto[]>();
  for (const command of messages) {
    if (!command.uuid || !isUserEntryWith(command, '<command-name>/compact</command-name>')) continue;
    const caveat = parentOf(command);
    if (!caveat || !isUserEntryWith(caveat, '<local-command-caveat>')) continue;
    const summary = parentOf(caveat);
    if (!summary || !isCompactSummaryEntry(summary)) continue;
    if (!(timeOf(command) < timeOf(summary))) continue;
    let boundary = parentOf(summary);
    while ((boundary?.type as string) === 'attachment') boundary = parentOf(boundary!);
    if (!boundary || !isCompactBoundary(boundary)) continue;
    leads.set(boundary, [caveat, command]);
  }
  if (leads.size === 0) return messages;

  // caveat and command move in front of their boundary; everything else stays in the order it was.
  const moved = new Set([...leads.values()].flat());
  return messages.flatMap((message) => {
    if (moved.has(message)) return [];
    return [...(leads.get(message) ?? []), message];
  });
}
