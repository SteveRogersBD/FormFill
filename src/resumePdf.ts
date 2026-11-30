import { PDFDocument, rgb, type PDFFont } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import regularUrl from 'pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf?url';
import boldUrl from 'pdfjs-dist/standard_fonts/LiberationSans-Bold.ttf?url';
import { resumeProfileSchema, type ResumeProfile } from './profile';

export interface ResumePdf { bytes: Uint8Array; name: string; }

export function resumePdfName(name: string): string {
  return `${name.trim().replace(/\.pdf$/i, '').replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 100) || 'Resume'}.pdf`;
}

function wrapText(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.replace(/\r/g, '').split('\n')) {
    let line = '';
    for (const word of paragraph.trim().split(/\s+/)) {
      if (!word) continue;
      if (line && font.widthOfTextAtSize(`${line} ${word}`, size) <= width) { line += ` ${word}`; continue; }
      if (line) lines.push(line);
      line = '';
      for (const character of word) {
        if (line && font.widthOfTextAtSize(line + character, size) > width) { lines.push(line); line = ''; }
        line += character;
      }
    }
    lines.push(line);
  }
  return lines;
}

export async function generateResumePdf(input: ResumeProfile, name: string): Promise<ResumePdf> {
  const profile = resumeProfileSchema.parse(input);
  if (!profile.fullName.trim()) throw new Error('Add your full name before creating a PDF.');
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const [regular, bold] = await Promise.all([regularUrl, boldUrl].map(async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error('The resume font could not load. Reload the extension and try again.');
    return pdf.embedFont(await response.arrayBuffer(), { subset: true });
  }));
  let page = pdf.addPage([612, 792]);
  let y = 748;
  const supported = new Set(regular.getCharacterSet());
  const draw = (text: string, size = 10, strong = false, indent = 0) => {
    if (!text.trim()) return;
    if ([...text].some((character) => !/[\n\r\t]/.test(character) && !supported.has(character.codePointAt(0)!))) throw new Error('The resume contains a character this PDF font cannot display. Replace that character before exporting.');
    const font = strong ? bold : regular;
    const lines = wrapText(text, font, size, 524 - indent);
    if (y - Math.min(lines.length, 3) * (size + 4) < 44) { page = pdf.addPage([612, 792]); y = 748; }
    for (const line of lines) {
      if (y < 44 + size) { page = pdf.addPage([612, 792]); y = 748; }
      if (line) page.drawText(line, { x: 44 + indent, y, font, size, color: rgb(0.12, 0.15, 0.2) });
      y -= size + 4;
    }
  };
  const section = (title: string) => {
    if (y < 112) { page = pdf.addPage([612, 792]); y = 748; }
    y -= 12; draw(title.toUpperCase(), 11, true); y -= 3;
  };
  draw(profile.fullName, 21, true);
  draw([profile.email, profile.phone, [profile.city, profile.state, profile.country].filter(Boolean).join(', ')].filter(Boolean).join('  |  '), 9);
  draw([profile.linkedin, profile.portfolio].filter(Boolean).join('  |  '), 9);
  if (profile.workExperience.length) {
    section('Experience');
    for (const entry of profile.workExperience) {
      draw([entry.jobTitle, entry.company].filter(Boolean).join(' — '), 11, true);
      draw([[entry.location, entry.jobType].filter(Boolean).join(' · '), [entry.startDate, entry.current ? 'Present' : entry.endDate].filter(Boolean).join(' – ')].filter(Boolean).join('  |  '), 9);
      draw(entry.summary);
      for (const bullet of entry.description) draw(`• ${bullet.replace(/^[•*]\s*/, '')}`, 10, false, 8);
      y -= 6;
    }
  }
  if (profile.university || profile.degree || profile.major) {
    section('Education'); draw(profile.university, 11, true);
    draw([profile.degree, profile.major, profile.graduationDate, profile.gpa ? `GPA: ${profile.gpa}` : ''].filter(Boolean).join(' · '));
  }
  if (profile.skills.length) { section('Skills'); draw(profile.skills.join(' · ')); }
  for (const [title, items] of [['Projects', profile.projects], ['Achievements', profile.achievements]] as const) {
    if (!items.length) continue;
    section(title);
    for (const item of items) { draw(item); y -= 5; }
  }
  pdf.setTitle(`${profile.fullName} — Resume`);
  pdf.setAuthor(profile.fullName);
  return { bytes: await pdf.save(), name: resumePdfName(name) };
}
