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
  const scale = RESUME_PAGE_WIDTH / bounds.width;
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
      glyphs.push({ text: character, x: (rect.left - bounds.left) * scale, y: (rect.top - bounds.top) * scale, height: rect.height * scale, baseline: (rect.top - bounds.top) * scale + ascent, size: parseFloat(style.fontSize), family: style.fontFamily, bold: Number(style.fontWeight) >= 600 || style.fontWeight === 'bold', italic: style.fontStyle === 'italic', underline: style.textDecorationLine.includes('underline') || Boolean(parent.closest('u, a')) });
    }
  }
  for (const item of root.querySelectorAll('li')) {
    const first = item.querySelector('p');
    if (!first) continue;
    const range = document.createRange(); range.selectNodeContents(first);
    const rect = range.getClientRects()[0];
    const model = glyphs.find((glyph) => Math.abs(glyph.y - (rect?.top - bounds.top) * scale) < 2);
    if (!model) continue;
    const ordered = item.parentElement?.tagName === 'OL';
    const number = [...(item.parentElement?.children ?? [])].indexOf(item) + Number(item.parentElement?.getAttribute('start') ?? 1);
    glyphs.push({ ...model, text: ordered ? `${number}.` : '•', x: (first.getBoundingClientRect().left - bounds.left) * scale - 18 });
  }
  return glyphs.sort((a, b) => Math.round(a.baseline) - Math.round(b.baseline) || a.x - b.x);
}

export async function exportResumeDocumentPdf(root: HTMLElement, name: string): Promise<ResumePdf> {
  await document.fonts.ready;
  if ((root.textContent?.length ?? 0) > 200_000) throw new Error('This document is too long to export. Shorten the resume before creating a PDF.');
  const glyphs = measureDocument(root);
  if (!glyphs.length) throw new Error('Write some resume content before creating a PDF.');
  const pdf = await PDFDocument.create(); pdf.registerFontkit(fontkit);
  const fonts = new Map<string, PDFFont>();
  const variants = [regularUrl, boldUrl, italicUrl, boldItalicUrl];
  for (const glyph of glyphs) {
    const variant = (glyph.bold ? 1 : 0) + (glyph.italic ? 2 : 0);
    const family = /Times New Roman/i.test(glyph.family) ? 'serif' : /Courier New/i.test(glyph.family) ? 'mono' : 'sans';
    const key = `${family}-${variant}`;
    if (fonts.has(key)) continue;
    if (family === 'sans') {
      const response = await fetch(variants[variant]);
      if (!response.ok) throw new Error('The resume font could not load. Reload the extension and retry.');
      fonts.set(key, await pdf.embedFont(await response.arrayBuffer(), { subset: true }));
    } else {
      const standard = family === 'serif'
        ? [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic]
        : [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique];
      fonts.set(key, await pdf.embedFont(standard[variant]));
    }
  }
  let shift = 0;
  const lineHeights = new Map<number, number>();
  for (const glyph of glyphs) {
    const key = Math.round(glyph.y * 10) / 10;
    lineHeights.set(key, Math.max(lineHeights.get(key) ?? 0, glyph.height));
  }
  const lines = [...lineHeights.keys()].sort((a, b) => a - b);
  const lineShifts = new Map<number, number>();
  for (const line of lines) {
    const height = lineHeights.get(line)!;
    const y = line + shift;
    const page = Math.floor(y / RESUME_PAGE_STRIDE);
    if (y + height > page * RESUME_PAGE_STRIDE + RESUME_PAGE_HEIGHT - RESUME_PAGE_MARGIN) shift += (page + 1) * RESUME_PAGE_STRIDE + RESUME_PAGE_MARGIN - y;
    lineShifts.set(line, shift);
  }
  for (const glyph of glyphs) {
    const y = glyph.y + (lineShifts.get(Math.round(glyph.y * 10) / 10) ?? 0);
    const pageIndex = Math.floor(y / RESUME_PAGE_STRIDE);
    while (pdf.getPageCount() <= pageIndex) pdf.addPage([RESUME_PAGE_WIDTH * 0.75, RESUME_PAGE_HEIGHT * 0.75]);
    const page = pdf.getPage(pageIndex);
    const family = /Times New Roman/i.test(glyph.family) ? 'serif' : /Courier New/i.test(glyph.family) ? 'mono' : 'sans';
    const font = fonts.get(`${family}-${(glyph.bold ? 1 : 0) + (glyph.italic ? 2 : 0)}`)!;
    const baseline = (RESUME_PAGE_HEIGHT - (glyph.baseline + y - glyph.y - pageIndex * RESUME_PAGE_STRIDE)) * 0.75;
    try { page.drawText(glyph.text, { x: glyph.x * 0.75, y: baseline, size: glyph.size * 0.75, font, color: rgb(0.1, 0.13, 0.16) }); }
    catch { throw new Error('A character cannot be exported with the selected font. Select that text and choose Arial, or replace the character.'); }
    if (glyph.underline) page.drawLine({ start: { x: glyph.x * 0.75, y: baseline - 1 }, end: { x: (glyph.x + font.widthOfTextAtSize(glyph.text, glyph.size)) * 0.75, y: baseline - 1 }, thickness: 0.5 });
  }
  const bounds = root.getBoundingClientRect();
  const scale = RESUME_PAGE_WIDTH / bounds.width;
  for (const rule of root.querySelectorAll('hr')) {
    const rect = rule.getBoundingClientRect();
    const top = (rect.top - bounds.top) * scale;
    const previousLine = lines.filter((line) => line <= top).at(-1);
    const shifted = top + (previousLine === undefined ? 0 : lineShifts.get(previousLine) ?? 0);
    const pageIndex = Math.floor(shifted / RESUME_PAGE_STRIDE);
    while (pdf.getPageCount() <= pageIndex) pdf.addPage([RESUME_PAGE_WIDTH * 0.75, RESUME_PAGE_HEIGHT * 0.75]);
    const y = (RESUME_PAGE_HEIGHT - (shifted - pageIndex * RESUME_PAGE_STRIDE)) * 0.75;
    pdf.getPage(pageIndex).drawLine({ start: { x: (rect.left - bounds.left) * scale * 0.75, y }, end: { x: (rect.right - bounds.left) * scale * 0.75, y }, thickness: 0.75, color: rgb(0.4, 0.46, 0.42) });
  }
  pdf.setTitle(name); pdf.setProducer('ApplyAI Resume studio');
  return { bytes: await pdf.save(), name: resumePdfName(name) };
}
