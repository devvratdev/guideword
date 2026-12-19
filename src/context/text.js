/**
 * Text helpers for the context engine (pure).
 */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', deg: '°', times: '×', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };

export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' ';
    }
    return ENTITIES[code.toLowerCase()] ?? m;
  });
}

/**
 * Confluence storage XHTML → plain text. Table cells become ' | ', blocks become new lines,
 * macro parameters and CDATA (code macros) are dropped, entities decoded, whitespace collapsed.
 */
export function stripHtml(html) {
  if (typeof html !== 'string' || !html) return '';
  return decodeEntities(
    html
      .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, ' ')
      .replace(/<ac:parameter[\s\S]*?<\/ac:parameter>/gi, ' ')
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<\/(td|th)>/gi, ' | ')
      .replace(/<(br|hr)\s*\/?>/gi, '\n')
      .replace(/<\/(p|h[1-6]|li|tr|div|table|ul|ol|blockquote)>/gi, '\n')
      .replace(/<[^>]*>/g, ' ')
  )
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** Atlassian Document Format → plain text (paragraphs and list items on their own lines). */
export function adfToText(node, depth = 0) {
  if (node == null || depth > 50) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map((n) => adfToText(n, depth + 1)).join('');
  if (typeof node !== 'object') return '';
  if (node.type === 'text') return typeof node.text === 'string' ? node.text : '';
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'mention') return node.attrs?.text ?? '';
  if (node.type === 'inlineCard') return node.attrs?.url ?? '';
  const inner = adfToText(node.content ?? [], depth + 1);
  const block = ['paragraph', 'heading', 'listItem', 'tableRow', 'codeBlock', 'blockquote', 'panel', 'rule'];
  if (node.type === 'tableCell' || node.type === 'tableHeader') return `${inner} | `;
  return block.includes(node.type) ? `${inner}\n` : inner;
}

/** First `max` characters, cut at a word boundary, with an ellipsis when shortened. */
export function excerpt(text, max) {
  const s = String(text ?? '').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const at = cut.lastIndexOf(' ');
  return `${(at > max * 0.7 ? cut.slice(0, at) : cut).trimEnd()}…`;
}
