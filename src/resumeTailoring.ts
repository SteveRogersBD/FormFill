import { getGenerativeModel, InferenceMode } from 'firebase/ai';
import { z } from 'zod';
import { cloudResumeSchema, withTimeout } from './ai';
import { firebaseAppCheckReady, getFirebaseAI, verifyAppCheck } from './firebase';
import { resumeProfileSchema, type ResumeProfile } from './profile';
import { aiSetupError } from './plannerModel';
import { diagnostic } from './diagnostics';

const tailoringSchema = z.object({
  explanation: z.string().max(4000),
  workExperience: z.array(z.object({ id: z.string(), summary: z.string().max(2000), description: z.array(z.string().max(2000)).max(100) }).strict()).max(100),
  skills: z.array(z.string().max(200)).max(100),
  projects: z.array(z.string().max(2000)).max(100),
  achievements: z.array(z.string().max(1000)).max(100),
}).strict();

export interface ResumeProposal { profile: ResumeProfile; explanation: string; }

export function validateResumeProposal(source: ResumeProfile, raw: unknown): ResumeProposal {
  const proposal = tailoringSchema.parse(raw);
  const ids = proposal.workExperience.map((entry) => entry.id);
  if (new Set(ids).size !== ids.length || ids.length !== source.workExperience.length || source.workExperience.some((entry) => !ids.includes(entry.id))) throw new Error('AI omitted or changed a job entry. Your draft is unchanged; retry with a narrower instruction.');
  const skills = new Set(source.skills.map((skill) => skill.toLowerCase().trim()));
  if (proposal.skills.some((skill) => !skills.has(skill.toLowerCase().trim()))) throw new Error('AI added a skill absent from this resume. Your draft is unchanged. Add verified skills manually, then retry.');
  const edits = new Map(proposal.workExperience.map((entry) => [entry.id, entry]));
  return {
    explanation: proposal.explanation,
    profile: resumeProfileSchema.parse({ ...source, skills: proposal.skills, projects: proposal.projects, achievements: proposal.achievements, workExperience: source.workExperience.map((entry) => ({ ...entry, ...edits.get(entry.id) })) }),
  };
}
