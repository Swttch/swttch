import type { ThinkingBlockDto } from '../../../dto/message/ContentBlockDto';

/** Read one protobuf varint. Returns the value and the index after it. */
function readVarint(bytes: Uint8Array, at: number): [value: number, next: number] {
  let value = 0;
  let scale = 1;
  let index = at;
  while (index < bytes.length) {
    const byte = bytes[index];
    index += 1;
    value += (byte & 0x7f) * scale;
    if (byte < 0x80) return [value, index];
    scale *= 128;
  }
  throw new RangeError('The varint does not end');
}

/** The bytes of a length-delimited protobuf field, or undefined when the message does not carry it. */
function readField(bytes: Uint8Array, field: number): Uint8Array | undefined {
  let index = 0;
  while (index < bytes.length) {
    const [tag, afterTag] = readVarint(bytes, index);
    const wireType = tag % 8;
    if (wireType === 0) {
      [, index] = readVarint(bytes, afterTag);
    } else if (wireType === 1) {
      index = afterTag + 8;
    } else if (wireType === 5) {
      index = afterTag + 4;
    } else if (wireType === 2) {
      const [length, start] = readVarint(bytes, afterTag);
      if (Math.floor(tag / 8) === field) return bytes.subarray(start, start + length);
      index = start + length;
    } else {
      return undefined;
    }
  }
  return undefined;
}

/** The kind a signature names: `thinking` or `narration` so far. Undefined when it is not one Claude signed. */
function kindOfSignature(signature: string): string | undefined {
  try {
    const bytes = Uint8Array.from(atob(signature), (char) => char.charCodeAt(0));
    const body = readField(bytes, 2);
    const header = body && readField(body, 1);
    const kind = header && readField(header, 8);
    return kind && new TextDecoder().decode(kind);
  } catch {
    // Another model behind a gateway can put anything here, or nothing.
    return undefined;
  }
}

const known = new WeakMap<ThinkingBlockDto, boolean>();

/**
 * Whether a thinking block is narration: a line Claude writes to the reader between two steps ("The tests pass, now
 * the docs"), not what it thought. The API sends both as `thinking` blocks and only the signature says which one it
 * is. The desktop app reads the same mark, and draws narration as part of the reply in every view.
 *
 * The signature is the last thing of a block to arrive, so narration is not known as such until it is whole.
 */
export function isNarration(block: ThinkingBlockDto): boolean {
  if (!block.signature) return false;
  let narration = known.get(block);
  if (narration === undefined) {
    narration = kindOfSignature(block.signature) === 'narration';
    known.set(block, narration);
  }
  return narration;
}
