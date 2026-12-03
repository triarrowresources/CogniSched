// A small, safe Markdown subset for the study assistant's answers. It returns plain objects (never HTML strings),
// so nothing the AI writes can run as code in the page. Works on half-finished text while an answer streams in.
//
// Blocks:  paragraphs, headings (#), bullet and numbered lists, ```code blocks```, > quotes, --- rules
// Inline:  **bold**, *italic*, `code`, [links](https://…) and bare https:// links (http/https only)

const FENCE = /^\s*```\s*([\w+#.-]*)\s*$/;
const HEADING = /^\s*(#{1,6})\s+(.*)$/;
const BULLET = /^\s*[-*+•]\s+(.*)$/;
const NUMBER = /^\s*(\d{1,3})[.)]\s+(.*)$/;
const QUOTE = /^\s*>\s?(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const CONTINUATION = /^\s{2,}\S/;

/**
 * While an answer streams in, hide a marker whose partner hasn't arrived yet, so "**Bas" shows as "Bas" rather
 * than with raw asterisks. Inside an unfinished code block nothing is changed.
 */
export function tidyPartial(text = '') {
  const source = String(text);
  if ((source.match(/```/g) || []).length % 2) return source;
  let out = source;
  if ((out.match(/\*\*/g) || []).length % 2) {
    const at = out.lastIndexOf('**');
    out = out.slice(0, at) + out.slice(at + 2);
  }
  if ((out.replace(/```/g, '').match(/`/g) || []).length % 2) {
    const at = out.lastIndexOf('`');
    out = out.slice(0, at) + out.slice(at + 1);
  }
  return out;
}

export function parseBlocks(source = '') {
  const lines = String(source).replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let paragraph = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ type: 'p', text: paragraph.join('\n') });
    paragraph = [];
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const fence = line.match(FENCE);
    if (fence) {
      flush();
      const code = [];
      i += 1;
      while (i < lines.length && !FENCE.test(lines[i])) { code.push(lines[i]); i += 1; }
      blocks.push({ type: 'code', lang: fence[1] || '', text: code.join('\n'), open: i >= lines.length });
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    if (RULE.test(line)) { flush(); blocks.push({ type: 'hr' }); continue; }
    const heading = line.match(HEADING);
    if (heading) { flush(); blocks.push({ type: 'h', level: heading[1].length, text: heading[2].replace(/\s#+\s*$/, '') }); continue; }
    const bullet = line.match(BULLET);
    const number = bullet ? null : line.match(NUMBER);
    if (bullet || number) {
      flush();
      const type = bullet ? 'ul' : 'ol';
      const last = blocks[blocks.length - 1];
      const text = bullet ? bullet[1] : number[2];
      if (last?.type === type) last.items.push(text);
      else blocks.push({ type, items: [text], start: number ? Number(number[1]) : 1 });
      continue;
    }
    const quote = line.match(QUOTE);
    if (quote) {
      flush();
      const last = blocks[blocks.length - 1];
      if (last?.type === 'quote') last.text += `\n${quote[1]}`;
      else blocks.push({ type: 'quote', text: quote[1] });
      continue;
    }
    const last = blocks[blocks.length - 1];
    if (!paragraph.length && (last?.type === 'ul' || last?.type === 'ol') && CONTINUATION.test(line)) {
      last.items[last.items.length - 1] += ` ${line.trim()}`;                // wrapped text of a list item
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return blocks;
}

const INLINE = new RegExp([
  /(`+)([^`]+?)\1/.source,                                                    // 1-2  `code`
  /\*\*([^*]+?)\*\*/.source,                                                  // 3    **bold**
  /__([^_]+?)__/.source,                                                      // 4    __bold__
  /(?<![\w*])\*([^*\s][^*]*?)\*(?![\w*])/.source,                             // 5    *italic* (not 2*3*4)
  /(?<![\w_])_([^_\s][^_]*?)_(?![\w_])/.source,                               // 6    _italic_ (not snake_case)
  /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/.source,                              // 7-8  [text](https://…)
  /(https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"*_])/.source,                        // 9    bare https://…
].join('|'), 'g');

export function parseInline(text = '') {
  const source = String(text);
  const nodes = [];
  let last = 0;
  for (const m of source.matchAll(INLINE)) {
    if (m.index > last) nodes.push({ type: 'text', value: source.slice(last, m.index) });
    if (m[2] !== undefined) nodes.push({ type: 'code', value: m[2] });
    else if (m[3] !== undefined || m[4] !== undefined) nodes.push({ type: 'strong', children: parseInline(m[3] ?? m[4]) });
    else if (m[5] !== undefined || m[6] !== undefined) nodes.push({ type: 'em', children: parseInline(m[5] ?? m[6]) });
    else if (m[7] !== undefined) nodes.push({ type: 'link', href: m[8], children: parseInline(m[7]) });
    else nodes.push({ type: 'link', href: m[9], children: [{ type: 'text', value: m[9] }] });
    last = m.index + m[0].length;
  }
  if (last < source.length) nodes.push({ type: 'text', value: source.slice(last) });
  return nodes;
}

function flatten(nodes) {
  return nodes.map(node => {
    if (node.type === 'text' || node.type === 'code') return node.value;
    const label = flatten(node.children);
    return node.type === 'link' && label !== node.href ? `${label} (${node.href})` : label;
  }).join('');
}

/** The answer as plain text, for copying or saving to the scratchpad. */
export function toPlainText(source = '') {
  const inline = text => flatten(parseInline(text));
  return parseBlocks(source).map(block => {
    switch (block.type) {
      case 'ul': return block.items.map(item => `• ${inline(item)}`).join('\n');
      case 'ol': return block.items.map((item, i) => `${block.start + i}. ${inline(item)}`).join('\n');
      case 'code': return block.text;
      case 'hr': return '—';
      default: return inline(block.text);
    }
  }).join('\n\n');
}
