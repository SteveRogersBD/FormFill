import JSZip from 'jszip';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { Document, Packer, Paragraph, TextRun, ExternalHyperlink, HeadingLevel, AlignmentType } from 'docx';
import { resumeDocumentSchema, documentText } from '../src/resumeDocument.ts';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const MAX = 10 * 1024 * 1024;
const fail = (message) => { throw new Error(message); };

export async function readDocx(bytes) {
  if (!bytes.length || bytes.length > MAX || bytes[0] !== 0x50 || bytes[1] !== 0x4b) fail('Choose a valid DOCX up to 10 MB.');
  const zip = await JSZip.loadAsync(bytes);
  const files = Object.values(zip.files);
  if (files.length > 4000 || files.some((file) => /vbaProject\.bin$/i.test(file.name))) fail('Macro-enabled or oversized documents are not supported.');
  let expanded = 0;
  for (const file of files) {
    expanded += file._data?.uncompressedSize ?? 0;
    if (expanded > 40 * 1024 * 1024) fail('The expanded DOCX is too large.');
  }
  if (!zip.file('[Content_Types].xml') || !zip.file('word/document.xml')) fail('This file is not a Word DOCX document.');
  const xml = await zip.file('word/document.xml').async('string');
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) fail('Unsupported XML declarations in DOCX.');
  const document = new DOMParser({ onError: () => { fail('The DOCX XML is invalid.'); } }).parseFromString(xml, 'text/xml');
  const paragraphs = Array.from(document.getElementsByTagNameNS(W, 'p'));
  const targets = paragraphs.map((paragraph, index) => ({ id: `p${index}`, text: parts(paragraph).map((part) => part.text).join('') }));
  if (targets.length > 2000 || targets.reduce((sum, target) => sum + target.text.length, 0) > 200000) fail('The document contains too much text.');
  return { zip, document, paragraphs, targets };
}

function parts(paragraph) {
  const result = [];
  const walk = (node) => {
    if (node !== paragraph && node.namespaceURI === W && ['p', 'del', 'instrText'].includes(node.localName)) return;
    if (node.namespaceURI === W && ['t', 'tab', 'br', 'cr'].includes(node.localName)) {
      result.push({ node, text: node.localName === 't' ? node.textContent : node.localName === 'tab' ? '\t' : '\n' });
      return;
    }
    for (const child of Array.from(node.childNodes ?? [])) walk(child);
  };
  walk(paragraph);
  return result;
}

function replaceSegment(nodes, before, after) {
  if (before === after) return;
  let prefix = 0; let suffix = 0;
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix++;
  while (suffix < before.length - prefix && suffix < after.length - prefix && before.at(-1 - suffix) === after.at(-1 - suffix)) suffix++;
  const end = before.length - suffix;
  let position = 0; let inserted = false;
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index]; const original = node.textContent; const next = position + original.length;
    const atInsertion = !inserted && prefix >= position && (prefix < next || (index === nodes.length - 1 && prefix === next));
    const left = original.slice(0, Math.max(0, Math.min(original.length, prefix - position)));
    const right = original.slice(Math.max(0, Math.min(original.length, end - position)));
    if (atInsertion || (next > prefix && position < end)) {
      node.textContent = left + (atInsertion ? after.slice(prefix, after.length - suffix) : '') + right;
      node.setAttribute('xml:space', 'preserve');
      if (atInsertion) inserted = true;
    }
    position = next;
  }
  if (!inserted && after !== before) fail('This paragraph cannot be changed safely. Edit it manually.');
}

export async function reviseDocx(bytes, edits) {
  const parsed = await readDocx(bytes); const seen = new Set();
  for (const edit of edits) {
    const index = parsed.targets.findIndex((target) => target.id === edit.id);
    if (index < 0 || seen.has(index) || parsed.targets[index].text !== edit.before) fail('The resume changed or an AI edit did not match. Generate a new proposal.');
    seen.add(index);
    // Keep tabs and explicit line breaks in place so dates, columns and links
    // retain their existing layout. Paragraph/run properties are never rebuilt.
    const separators = (text) => text.match(/[\t\n]/g)?.join('') ?? '';
    if (separators(edit.before) !== separators(edit.after)) fail('AI changed a paragraph layout. Ask it to preserve tabs and line breaks.');
    const before = edit.before.split(/[\t\n]/); const after = edit.after.split(/[\t\n]/);
    let segment = []; let segmentIndex = 0;
    for (const part of parts(parsed.paragraphs[index])) {
      if (part.node.localName === 't') segment.push(part.node);
      else { replaceSegment(segment, before[segmentIndex], after[segmentIndex]); segment = []; segmentIndex++; }
    }
    replaceSegment(segment, before[segmentIndex], after[segmentIndex]);
  }
  parsed.zip.file('word/document.xml', new XMLSerializer().serializeToString(parsed.document));
  const result = await parsed.zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  await readDocx(result);
  return result;
}

export async function templateDocx(input, kind = 'resume') {
  const source = resumeDocumentSchema.parse(input);
  const isLetter = kind === 'cover-letter';
  const margin = isLetter ? 1152 : 720;
  const spacing = isLetter ? { after: 180, line: 276 } : { after: 60, line: 240 };
  const blocks = [];
  const inline = (nodes) => nodes.flatMap((node) => {
    if (node.type === 'hardBreak') return [new TextRun({ break: 1 })];
    if (node.type !== 'text') return [];
    const marks = node.marks ?? []; const style = marks.find((mark) => mark.type === 'textStyle')?.attrs ?? {};
    const run = new TextRun({ text: node.text ?? '', bold: marks.some((mark) => mark.type === 'bold'), italics: marks.some((mark) => mark.type === 'italic'), underline: marks.some((mark) => mark.type === 'underline') ? {} : undefined, font: style.fontFamily === 'ApplyAI Sans' ? 'Arial' : style.fontFamily, size: style.fontSize ? Math.round(parseFloat(style.fontSize) * (String(style.fontSize).endsWith('px') ? 1.5 : 2)) : undefined });
    const link = marks.find((mark) => mark.type === 'link')?.attrs?.href;
    return [link ? new ExternalHyperlink({ link, children: [run] }) : run];
  });
  const visit = (node, list = false) => {
    if (node.type === 'paragraph' || node.type === 'heading') {
      const level = Number(node.attrs?.level ?? 2);
      const text = documentText(node);
      blocks.push(new Paragraph({
        children: inline(node.content ?? []),
        heading: node.type === 'heading' ? ({ 1: HeadingLevel.TITLE, 2: HeadingLevel.HEADING_1, 3: HeadingLevel.HEADING_2 }[level] ?? HeadingLevel.HEADING_2) : undefined,
        alignment: ({ center: AlignmentType.CENTER, right: AlignmentType.RIGHT, justify: AlignmentType.JUSTIFIED }[node.attrs?.textAlign] ?? AlignmentType.LEFT),
        spacing: { before: node.type === 'heading' && level !== 1 ? 120 : 0, ...spacing },
        ...(list && text.trim() ? { bullet: { level: 0 } } : {}),
      }));
    } else (node.content ?? []).forEach((child) => visit(child, list || ['bulletList', 'orderedList', 'listItem'].includes(node.type)));
  };
  visit(source);
  return Packer.toBuffer(new Document({
    creator: 'ApplyAI',
    styles: {
      default: { document: { run: { font: 'Arial', size: isLetter ? 22 : 21 }, paragraph: { spacing } } },
      paragraphStyles: [
        { id: 'Title', name: 'Title', basedOn: 'Normal', run: { size: 36, bold: true }, paragraph: { spacing: { before: 0, after: 80 } } },
        { id: 'Heading1', name: 'heading 1', basedOn: 'Normal', run: { size: 23, bold: true, color: '111111' }, paragraph: { keepNext: true } },
        { id: 'Heading2', name: 'heading 2', basedOn: 'Normal', run: { size: 21, bold: true, color: '111111' }, paragraph: { keepNext: true } },
      ],
    },
    sections: [{ properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: margin, bottom: margin, left: margin, right: margin } } }, children: blocks }],
  }));
}
