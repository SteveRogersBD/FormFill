import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import regularUrl from 'pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf?url';
import boldUrl from 'pdfjs-dist/standard_fonts/LiberationSans-Bold.ttf?url';
import italicUrl from 'pdfjs-dist/standard_fonts/LiberationSans-Italic.ttf?url';
import boldItalicUrl from 'pdfjs-dist/standard_fonts/LiberationSans-BoldItalic.ttf?url';
import { RESUME_PAGE_HEIGHT, RESUME_PAGE_STRIDE, RESUME_PAGE_WIDTH, RESUME_PAGE_MARGIN } from './resumeDocumentLayout';
import { resumePdfName, type ResumePdf } from './resumePdf';

interface TextGlyph { text: string; x: number; y: number; height: number; baseline: number; size: number; family: string; bold: boolean; italic: boolean; underline: boolean; }

function measureDocument(root: HTMLElement): TextGlyph[] {
  const glyphs: TextGlyph[] = [];
  const bounds = root.getBoundingClientRect();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const canvas = document.createElement('canvas').getContext('2d');
  if (!canvas) throw new Error('The browser could not measure the resume for PDF export.');
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const parent = node.parentElement;
    if (!parent || parent.closest('[data-resume-page-break]')) continue;
    const style = getComputedStyle(parent);
    canvas.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const ascent = canvas.measureText('Mg').fontBoundingBoxAscent;
    const text = node.textContent ?? '';
    const range = document.createRange();
    for (let index = 0; index < text.length;) {
      const character = String.fromCodePoint(text.codePointAt(index)!);
      range.setStart(node, index); range.setEnd(node, index + character.length); index += character.length;
      const rect = range.getBoundingClientRect();
      if (!rect.width || !rect.height || !character.trim()) continue;
      glyphs.push({ text: character, x: rect.left - bounds.left, y: rect.top - bounds.top, height: rect.height, baseline: rect.top - bounds.top + ascent, size: parseFloat(style.fontSize), family: style.fontFamily, bold: Number(style.fontWeight) >= 600 || style.fontWeight === 'bold', italic: style.fontStyle === 'italic', underline: style.textDecorationLine.includes('underline') || Boolean(parent.closest('u, a')) });
    }
  }
  for (const item of root.querySelectorAll('li')) {
    const first = item.querySelector('p');
    if (!first) continue;
    const range = document.createRange(); range.selectNodeContents(first);
    const rect = range.getClientRects()[0];
    const model = glyphs.find((glyph) => Math.abs(glyph.y - (rect?.top - bounds.top)) < 2);
    if (!model) continue;
    const ordered = item.parentElement?.tagName === 'OL';
    const number = [...(item.parentElement?.children ?? [])].indexOf(item) + Number(item.parentElement?.getAttribute('start') ?? 1);
    glyphs.push({ ...model, text: ordered ? `${number}.` : '•', x: first.getBoundingClientRect().left - bounds.left - 18 });
  }
  return glyphs;
}
