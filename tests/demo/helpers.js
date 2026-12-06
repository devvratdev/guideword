// Test helpers for the demo dataset: text extraction, XHTML and ADF checks.

const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export const decode = (s) =>
  s.replace(/&(#\d+|[a-z]+);/g, (m, e) => (e[0] === '#' ? String.fromCharCode(+e.slice(1)) : ENTITY[e] ?? m));

/** Plain text of a storage-format body (tags become spaces). */
export const pageText = (xhtml) => decode(xhtml.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

const ALLOWED_TAGS = new Set(['h2', 'h3', 'p', 'ul', 'ol', 'li', 'table', 'tbody', 'tr', 'th', 'td', 'hr', 'em', 'strong', 'br']);
const VOID_TAGS = new Set(['hr', 'br']);

/** Minimal XHTML well-formedness check. Returns a list of problems (empty = OK). */
export function checkXhtml(xhtml) {
  const problems = [];
  const stack = [];
  // Raw ampersands must start a valid entity.
  for (const m of xhtml.matchAll(/&(?!(amp|lt|gt|quot|apos|#\d+);)/g)) problems.push(`bare & at ${m.index}`);
  for (const m of xhtml.matchAll(/<(\/?)([a-zA-Z0-9]+)([^>]*?)(\/?)>/g)) {
    const [, closing, name, attrs, selfClose] = m;
    if (!ALLOWED_TAGS.has(name)) problems.push(`unexpected tag <${name}>`);
    if (attrs.trim()) problems.push(`unexpected attributes on <${name}>`);
    if (VOID_TAGS.has(name)) {
      if (!selfClose) problems.push(`<${name}> must be self-closing`);
      continue;
    }
    if (selfClose) problems.push(`<${name}/> must not be self-closing`);
    else if (closing) {
      const top = stack.pop();
      if (top !== name) problems.push(`</${name}> closes <${top}>`);
    } else stack.push(name);
  }
  if (stack.length) problems.push(`unclosed: ${stack.join(', ')}`);
  // Text outside tags must not contain a raw '<' or '>'.
  if (/<(?![a-zA-Z/])/.test(xhtml)) problems.push('raw < in text');
  return problems;
}

const ADF_BLOCK = new Set(['paragraph', 'heading', 'bulletList', 'orderedList', 'listItem']);
const ADF_MARKS = new Set(['strong', 'em', 'code', 'link']);

/** Structural validation of the ADF subset we generate. Returns problems (empty = OK). */
export function validateAdf(doc) {
  const problems = [];
  if (doc?.type !== 'doc' || doc.version !== 1 || !Array.isArray(doc.content)) {
    return ['root must be { type: "doc", version: 1, content: [] }'];
  }
  const walk = (node, path) => {
    if (node.type === 'text') {
      if (typeof node.text !== 'string' || node.text.length === 0) problems.push(`${path}: empty text`);
      (node.marks ?? []).forEach((mk) => ADF_MARKS.has(mk.type) || problems.push(`${path}: bad mark ${mk.type}`));
      return;
    }
    if (!ADF_BLOCK.has(node.type)) problems.push(`${path}: unknown node ${node.type}`);
    if (node.type === 'heading' && !(node.attrs?.level >= 1 && node.attrs.level <= 6)) problems.push(`${path}: heading level`);
    if (!Array.isArray(node.content) || node.content.length === 0) problems.push(`${path}: empty content`);
    if (node.type === 'listItem' && node.content?.[0]?.type !== 'paragraph') problems.push(`${path}: listItem needs paragraph`);
    if (['bulletList', 'orderedList'].includes(node.type) && node.content?.some((c) => c.type !== 'listItem')) {
      problems.push(`${path}: list children must be listItem`);
    }
    (node.content ?? []).forEach((c, i) => walk(c, `${path}.${node.type}[${i}]`));
  };
  doc.content.forEach((n, i) => walk(n, `doc[${i}]`));
  return problems;
}

/** All plain text inside an ADF doc. */
export const adfText = (node) =>
  node.type === 'text' ? node.text : (node.content ?? []).map(adfText).join(' ');

/** Numbers immediately followed by a unit, e.g. numbersWithUnit(text, 't/h') → ['3.8', '4.0']. */
export function numbersWithUnit(text, unit) {
  const u = unit.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  // For '°C' do not match '°C/h'.
  const tail = unit === '°C' ? '(?!/h)' : '';
  return [...text.matchAll(new RegExp(`(\\d[\\d,]*(?:\\.\\d+)?)\\s*${u}${tail}`, 'g'))].map((m) => m[1]);
}
