const ESCAPES = new Map([
  ['\\', '\\textbackslash{}'],
  ['{', '\\{'],
  ['}', '\\}'],
  ['&', '\\&'],
  ['%', '\\%'],
  ['$', '\\$'],
  ['#', '\\#'],
  ['_', '\\_'],
  ['~', '\\textasciitilde{}'],
  ['^', '\\textasciicircum{}'],
  ['|', '$\\mid$'],
  ['<', '\\textless{}'],
  ['>', '\\textgreater{}'],
  ['\u2013', '--'],
  ['\u2014', '---'],
  ['\u2018', '`'],
  ['\u2019', "'"],
  ['\u201c', '``'],
  ['\u201d', "''"],
  ['\u2026', '\\ldots{}'],
  ['\u00a0', '~'],
  ['\u2022', '\\textbullet{}'],
  ['\u2192', '$\\rightarrow$'],
  ['\u00ae', '\\textregistered{}'],
  ['\u00a9', '\\textcopyright{}'],
  ['\u2122', '\\texttrademark{}'],
  ['\r', ' '],
  ['\n', ' '],
  ['\t', ' '],
]);

export function escapeLatex(value) {
  let output = '';
  for (const char of String(value ?? '')) {
    output += ESCAPES.has(char) ? ESCAPES.get(char) : char;
  }
  return output;
}

export function escapeLatexUrl(value) {
  let parsed;
  try {
    parsed = new URL(String(value ?? '').trim());
  } catch {
    parsed = null;
  }
  if (!parsed || !['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname) {
    throw new Error('Links must use http or https.');
  }
  return parsed.href.replace(/[\\%#{}]/g, (char) => `\\${char}`);
}

export function joinMid(parts) {
  return parts.filter(Boolean).join(' $\\mid$ ');
}

export function dateRange(start, end) {
  return [start, end].filter(Boolean).join('--');
}
