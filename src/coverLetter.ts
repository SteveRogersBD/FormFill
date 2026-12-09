import type { ResumeProfile } from './profile.ts';
import { resumeParagraph, type ResumeDocument } from './resumeDocument.ts';

const starterCoverLetter = {
  salutation: 'Dear Hiring Team,',
  paragraphs: [
    '[Introduce yourself and explain why this role interests you.]',
    '[Describe relevant experience and what you would bring to the team.]',
    '[Close with a brief thank-you and your interest in speaking further.]',
  ],
  closing: 'Sincerely,',
};

export function starterCoverLetterDocument(profile: ResumeProfile): ResumeDocument {
  const letter = starterCoverLetter;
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
