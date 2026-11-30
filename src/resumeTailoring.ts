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
