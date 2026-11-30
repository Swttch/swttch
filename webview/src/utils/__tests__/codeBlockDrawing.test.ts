import postcss, { type AtRule } from 'postcss';
import { describe, expect, it } from 'vitest';
import stylesheet from '../../index.css?raw';

/** The `@supports` conditions under which code blocks are drawn at their real height. */
function conditionsDrawingCodeBlocks(): string[] {
  const conditions: string[] = [];
  postcss.parse(stylesheet).walkDecls('content-visibility', (declaration) => {
    const rule = declaration.parent;
    if (rule?.type !== 'rule' || !('selector' in rule) || rule.selector !== '[data-streamdown="code-block"]') return;
    if (!declaration.value.startsWith('visible') || !declaration.important) return;
    const wrapper = rule.parent as AtRule | undefined;
    if (wrapper?.type === 'atrule' && wrapper.name === 'supports') conditions.push(wrapper.params);
  });
  return conditions;
}

describe('code blocks drawn at their real height (#747)', () => {
  it('on a browser without scroll anchoring', () => {
    expect(conditionsDrawingCodeBlocks().join(' ')).toContain('not (overflow-anchor: auto)');
  });

  // iOS 27 has scroll anchoring and still leaps when a block takes its real height during a flick.
  it('on iOS, also where the browser anchors the scroll itself', () => {
    expect(conditionsDrawingCodeBlocks().join(' ')).toMatch(/\(-webkit-touch-callout: none\) or /);
  });
});
