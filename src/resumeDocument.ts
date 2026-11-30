import { z } from 'zod';
import type { JSONContent } from '@tiptap/core';
import type { ResumeProfile } from './profile';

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

export const resumeDocumentSchema = nodeSchema.refine((node) => node.type === 'doc' && Boolean(node.content?.length), 'The resume document is empty.').transform((node) => node as ResumeDocument);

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
