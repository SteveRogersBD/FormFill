import { emptyProfile, resumeProfileSchema } from './profile';
import { startWorkflow } from './workflowApi';

type Fact = { field: string; value: string; quote: string };

export async function extractResumeWithAI(text: string) {
  const { result } = await startWorkflow<{ facts: Fact[] }>('resumes/extract', { text });
  const profile = emptyProfile();
  const values = (field: string) => result.facts.filter((item) => item.field === field).map((item) => item.value);
  for (const field of ['fullName', 'email', 'phone', 'linkedin', 'github', 'portfolio'] as const) {
    profile[field] = values(field)[0] ?? '';
  }
  profile.skills = values('skills').flatMap((value) => value.split(/[,;|]/).map((skill) => skill.trim())).filter(Boolean).slice(0, 100).map((skill) => skill.slice(0, 200));
  profile.workExperience = resumeProfileSchema.shape.workExperience.parse(values('experience').slice(0, 100).map((value) => value.slice(0, 2000)));
  const education = values('education').join('\n');
  if (education) {
    const { extractProfileFromText } = await import('./resumeParser');
    const parsed = extractProfileFromText(`Education\n${education}`);
    for (const field of ['university', 'degree', 'major', 'graduationDate', 'gpa'] as const) profile[field] = parsed[field];
  }
  profile.projects = values('projects').slice(0, 100).map((value) => value.slice(0, 2000));
  profile.achievements = values('achievements').slice(0, 100).map((value) => value.slice(0, 1000));
  return resumeProfileSchema.parse(profile);
}
