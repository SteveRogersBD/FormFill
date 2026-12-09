import { z } from 'zod';
import type { ResumeProfile } from './profile.ts';
import { resumeParagraph, type ResumeDocument } from './resumeDocument.ts';

export const coverLetterSchema = z.object({
  salutation: z.string().trim().min(1).max(120),
  paragraphs: z.array(z.string().trim().min(1).max(850)).min(2).max(4),
  closing: z.string().trim().min(1).max(80),
}).strict();

export type CoverLetter = z.infer<typeof coverLetterSchema>;

export const starterCoverLetter: CoverLetter = {
  salutation: 'Dear Hiring Team,',
  paragraphs: [
    '[Introduce yourself and explain why this role interests you.]',
    '[Describe relevant experience and what you would bring to the team.]',
    '[Close with a brief thank-you and your interest in speaking further.]',
  ],
  closing: 'Sincerely,',
};

export function coverLetterDocument(letter: CoverLetter, profile: ResumeProfile): ResumeDocument {
  const contacts = [profile.email, profile.phone].filter(Boolean).join(' · ');
  return {
    type: 'doc',
    content: [
      ...(profile.fullName ? [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: profile.fullName }] }] : []),
      ...(contacts ? [resumeParagraph(contacts)] : []),
      resumeParagraph(letter.salutation),
      ...letter.paragraphs.map((paragraph) => resumeParagraph(paragraph)),
      resumeParagraph([letter.closing, profile.fullName].filter(Boolean).join('\n')),
    ],
  };
}
