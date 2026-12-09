// Synthetic-marker-only evidence, never record raw message content or headers.
import { createHash } from 'node:crypto';
export function markerMessages(messages) {
  if (!Array.isArray(messages)) return [];
  return messages.map((message, index) => {
    const content = message?.content;
    const text = typeof content === 'string' ? content : Array.isArray(content)
      ? content.map(block => typeof block?.text === 'string' ? block.text : '').join('\n')
      : typeof message?.text === 'string' ? message.text : '';
    return { index, role: typeof message?.role === 'string' ? message.role : null,
      sourceKind: typeof message?.source?.kind === 'string' ? message.source.kind : null,
      digest: createHash('sha256').update(text, 'utf8').digest('hex'),
      originalAurora: /aurora borealis/i.test(text),
      originalCedar: /cedar lantern/i.test(text),
      derivedAurora: /R2 AFFECT AURORA/u.test(text),
      derivedCedar: /R2 AFFECT CEDAR/u.test(text),
      characterContext: /<character_(?:card|state_note|diary_summary|contract)\b/u.test(text),
    };
  });
}
