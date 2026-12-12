import { z } from 'zod';
import type { JSONContent } from '@tiptap/core';
import { formatProjects, type ResumeProfile } from './profile';

export type ResumeDocument = JSONContent & { type: 'doc'; content: JSONContent[] };
export interface ResumeTextTarget { id: string; index: number; from: number; to: number; text: string; }
export interface ResumeTextEdit { id: string; before: string; after: string; }

const nodeSchema: z.ZodType<JSONContent> = z.lazy(() => z.object({
  type: z.enum(['doc', 'paragraph', 'heading', 'text', 'hardBreak', 'bulletList', 'orderedList', 'listItem', 'horizontalRule']),
  text: z.string().max(200_000).optional(),
  attrs: z.record(z.string().max(40), z.union([z.string().max(3000), z.number(), z.null()])).optional(),
  marks: z.array(z.object({ type: z.enum(['bold', 'italic', 'underline', 'link', 'textStyle']), attrs: z.record(z.string().max(40), z.union([z.string().max(3000), z.number(), z.null()])).optional() }).strict()).max(5).optional(),
  content: z.array(nodeSchema).max(10_000).optional(),
}).strict());

export const resumeDocumentSchema = nodeSchema.refine((node) => node.type === 'doc' && Boolean(node.content?.length), 'The resume document is empty.').refine(validDocumentFormatting, 'The resume contains unsupported formatting or is too large.').transform((node) => node as ResumeDocument);

function validDocumentFormatting(root: JSONContent): boolean {
  let count = 0;
  const visit = (node: JSONContent, depth: number): boolean => {
    if (++count > 10000 || depth > 16) return false;
    for (const attrs of [node.attrs, ...(node.marks?.map((mark) => mark.attrs) ?? [])]) {
      if (!attrs) continue;
      if (attrs.fontSize && (!/^\d+(\.\d+)?(pt|px)$/.test(attrs.fontSize) || parseFloat(attrs.fontSize) < 6 || parseFloat(attrs.fontSize) > 48)) return false;
      if (attrs.fontFamily && !['Arial', 'ApplyAI Sans', 'Times New Roman', 'Courier New'].includes(String(attrs.fontFamily).replace(/["']/g, ''))) return false;
      if (attrs.textAlign && !['left', 'center', 'right', 'justify'].includes(attrs.textAlign)) return false;
      if (attrs.lineHeight && !['1.15', '1.35', '1.5', '1.8'].includes(String(attrs.lineHeight))) return false;
      if (attrs.href && !/^(https?:|mailto:|tel:)/i.test(attrs.href)) return false;
    }
    return (node.content ?? []).every((child) => visit(child, depth + 1));
  };
  return visit(root, 0) && documentText(root).length <= 200_000;
}

export function documentText(node: JSONContent): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  return (node.content ?? []).map(documentText).join(['doc', 'bulletList', 'orderedList', 'listItem'].includes(node.type ?? '') ? '\n' : '');
}

export function resumeParagraph(text: string, attrs?: Record<string, string | number>): JSONContent {
  const content: JSONContent[] = [];
  for (const [index, line] of text.split('\n').entries()) {
    if (index) content.push({ type: 'hardBreak' });
    if (line) content.push({ type: 'text', text: line });
  }
  return { type: 'paragraph', ...(attrs ? { attrs } : {}), ...(content.length ? { content } : {}) };
}

export function documentFromProfile(profile: ResumeProfile): ResumeDocument {
  const content: JSONContent[] = [{ ...resumeParagraph(profile.fullName), type: 'heading', attrs: { level: 1, textAlign: 'center' } }];
  const paragraph = (text: string) => { if (text.trim()) content.push(resumeParagraph(text)); };
  const section = (title: string) => content.push({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: title }] });
  content.push(resumeParagraph([profile.email, profile.phone, [profile.city, profile.state, profile.country].filter(Boolean).join(', ')].filter(Boolean).join(' | '), { textAlign: 'center' }));
  if (profile.linkedin || profile.portfolio) content.push(resumeParagraph([profile.linkedin, profile.portfolio].filter(Boolean).join(' | '), { textAlign: 'center' }));
  if (profile.workExperience.length) {
    section('Experience');
    for (const entry of profile.workExperience) {
      content.push({ type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: [entry.jobTitle, entry.company].filter(Boolean).join(' — ') || 'Position' }] });
      paragraph([entry.location, [entry.startDate, entry.current ? 'Present' : entry.endDate].filter(Boolean).join(' – ')].filter(Boolean).join(' | '));
      paragraph(entry.summary);
      if (entry.description.length) content.push({ type: 'bulletList', content: entry.description.map((text) => ({ type: 'listItem', content: [resumeParagraph(text)] })) });
    }
  }
  if (profile.university || profile.degree || profile.major) {
    section('Education'); paragraph(profile.university);
    paragraph([profile.degree, profile.major, profile.graduationDate, profile.gpa ? `GPA: ${profile.gpa}` : ''].filter(Boolean).join(' · '));
  }
  if (profile.skills.length) { section('Skills'); paragraph(profile.skills.join(' · ')); }
  for (const [title, items] of [['Projects', formatProjects(profile.projects)], ['Achievements', profile.achievements]] as const) {
    if (items.length) { section(title); items.forEach(paragraph); }
  }
  return { type: 'doc', content };
}

export function documentFromText(text: string): ResumeDocument {
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  if (!lines.length) throw new Error('This PDF has no selectable text. Use a text-based PDF or write your resume directly.');
  const content = lines.map((line, index): JSONContent => {
    const heading = /^(experience|education|skills|projects|achievements|awards|publications|certifications|summary|professional experience|work experience|technical skills)$/i.test(line.replace(/:$/, ''));
    if (!index || heading) return { type: 'heading', attrs: { level: !index ? 1 : 2, ...(!index ? { textAlign: 'center' } : {}) }, content: [{ type: 'text', text: line }] };
    if (/^[•●▪]\s*/.test(line)) return { type: 'bulletList', content: [{ type: 'listItem', content: [resumeParagraph(line.replace(/^[•●▪]\s*/, ''))] }] };
    return resumeParagraph(line);
  });
  return { type: 'doc', content };
}

export function documentTargets(document: ResumeDocument): ResumeTextTarget[] {
  const targets: ResumeTextTarget[] = [];
  const visit = (node: JSONContent) => {
    if (node.type === 'paragraph' || node.type === 'heading') {
      const text = documentText(node);
      targets.push({ id: `paragraph-${targets.length}`, index: targets.length, from: 0, to: text.length, text });
    } else node.content?.forEach(visit);
  };
  visit(document);
  return targets;
}

function sliceInline(content: JSONContent[], from: number, to: number): JSONContent[] {
  const result: JSONContent[] = [];
  let position = 0;
  for (const node of content) {
    const length = node.type === 'hardBreak' ? 1 : node.text?.length ?? 0;
    const start = Math.max(from - position, 0);
    const end = Math.min(to - position, length);
    if (end > start) result.push(node.type === 'text' ? { ...node, text: node.text!.slice(start, end) } : { ...node });
    position += length;
  }
  return result;
}

export function applyDocumentEdits(source: ResumeDocument, targets: ResumeTextTarget[], edits: ResumeTextEdit[]): ResumeDocument {
  const document = structuredClone(source);
  const byIndex = new Map<number, { target: ResumeTextTarget; edit: ResumeTextEdit }>();
  for (const edit of edits) {
    const target = targets.find((item) => item.id === edit.id);
    if (!target || byIndex.has(target.index) || edit.before !== target.text) throw new Error('AI returned an edit that does not match the selected resume text. Your document is unchanged.');
    byIndex.set(target.index, { target, edit });
  }
  let index = 0;
  const visit = (node: JSONContent) => {
    if (node.type !== 'paragraph' && node.type !== 'heading') { node.content?.forEach(visit); return; }
    const change = byIndex.get(index++);
    if (!change) return;
    const { target, edit } = change;
    const text = documentText(node);
    if (text.slice(target.from, target.to) !== edit.before) throw new Error('The resume changed while AI was working. Retry using the current document.');
    let prefix = 0; let suffix = 0;
    while (prefix < edit.before.length && prefix < edit.after.length && edit.before[prefix] === edit.after[prefix]) prefix++;
    while (suffix < edit.before.length - prefix && suffix < edit.after.length - prefix && edit.before.at(-1 - suffix) === edit.after.at(-1 - suffix)) suffix++;
    const from = target.from + prefix;
    const to = target.to - suffix;
    const replacement = edit.after.slice(prefix, edit.after.length - suffix);
    const formatSource = sliceInline(node.content ?? [], from, Math.min(text.length, from + 1)).find((item) => item.type === 'text')
      ?? sliceInline(node.content ?? [], Math.max(0, from - 1), from).find((item) => item.type === 'text');
    const inserted = resumeParagraph(replacement).content?.map((item) => item.type === 'text' && formatSource?.marks ? { ...item, marks: formatSource.marks } : item) ?? [];
    node.content = [...sliceInline(node.content ?? [], 0, from), ...inserted, ...sliceInline(node.content ?? [], to, text.length)];
  };
  visit(document);
  return resumeDocumentSchema.parse(document);
}
