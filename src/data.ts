import { apiRequest } from './auth';
import { resumeProfileSchema, type Project, type ResumeProfile } from './profile';
import { preferencesSchema, type Preferences } from './preferences';
import { bytesToBase64 } from './binary';

export interface ApplicationAnswer {
  field_id: string;
  question: string;
  section: string;
  answer: string | string[] | boolean | null;
}

export interface VersionSummary { id?: string; name: string; pdf_file_id?: string }

export interface ApplicationDetails {
  questions: ApplicationAnswer[];
  resume_version?: VersionSummary;
  cover_letter_version?: VersionSummary;
  job_description?: string;
}

export interface ApplicationRecord {
  id: string;
  company: string;
  role: string;
  url: string;
  status: 'submitted' | 'in_progress' | 'interview' | 'rejected' | 'offer';
  createdAt?: number;
  details?: ApplicationDetails | null;
}

type ProfileRow = { data: Record<string, unknown>; updated_at: string | null };
type ApplicationRow = Omit<ApplicationRecord, 'createdAt'> & { created_at: string };

function applicationFromRow({ created_at, ...record }: ApplicationRow): ApplicationRecord {
  return { ...record, createdAt: Date.parse(created_at) };
}

export async function uploadResumePdf(file: File, uid: string) {
  if (!file.size || file.size > 10 * 1024 * 1024 || !/\.pdf$/i.test(file.name)) throw new Error('Choose a nonempty PDF up to 10 MB.');
  const upload = await apiRequest<{ id: string; upload_url: string; content_type: string }>('files/upload-url', 'POST', { filename: file.name }, uid);
  const response = await fetch(upload.upload_url, {
    method: 'PUT', body: file, headers: { 'Content-Type': upload.content_type }, signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error('Could not upload the PDF. You can still save your reviewed profile without the file.');
  return upload.id;
}

export async function saveResume(file: File, profile: ResumeProfile, uid: string) {
  const { saveResumeVersion } = await import('./resumeVersions');
  const version = await saveResumeVersion(uid, { name: 'Uploaded resume', profile, file, makeDefault: true });
  return saveProfile(version.profile, uid);
}

export async function saveProfile(profile: ResumeProfile, uid: string) {
  const saved = resumeProfileSchema.parse({ ...profile, updatedAt: Date.now() });
  await apiRequest('users/me', 'PATCH', saved, uid);
  return saved;
}

export async function saveProjects(projects: Project[], uid: string) {
  const changes = { projects, updatedAt: Date.now() };
  await apiRequest('users/me', 'PATCH', changes, uid);
  return changes;
}

export async function loadProfile(uid: string): Promise<ResumeProfile | null> {
  const { data, updated_at } = await apiRequest<ProfileRow>('users/me', 'GET', undefined, uid);
  const { preferences: _preferences, ...profile } = data;
  return updated_at && Object.keys(profile).length ? resumeProfileSchema.parse(profile) : null;
}

export function resumeFileId(path: string): string {
  return path.split('/').pop() ?? '';
}

export function resumeAttachmentName(path: string): string {
  return resumeFileId(path).replace(/^[a-f0-9]{32}_/, '') || 'resume.pdf';
}

export async function getResumeUrl(path: string, uid?: string) {
  const { download_url } = await apiRequest<{ download_url: string }>(`files/${encodeURIComponent(resumeFileId(path))}/download-url`, 'GET', undefined, uid);
  return download_url;
}

export async function getResumeAttachment(path: string, uid?: string) {
  const response = await fetch(await getResumeUrl(path, uid), { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error('Could not download your saved resume. Open your profile and check the saved PDF.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw new Error('The saved resume is empty or exceeds 10 MB.');
  return { data: bytesToBase64(bytes), name: resumeAttachmentName(path) };
}

export async function loadPreferences(uid: string): Promise<Preferences | null> {
  const { data } = await apiRequest<ProfileRow>('users/me', 'GET', undefined, uid);
  return data.preferences ? preferencesSchema.parse(data.preferences) : null;
}

export async function savePreferences(preferences: Preferences, uid: string) {
  const saved = preferencesSchema.parse({ ...preferences, updatedAt: Date.now() });
  await apiRequest('users/me', 'PATCH', { preferences: saved }, uid);
  return saved;
}

export async function listApplications(uid: string): Promise<ApplicationRecord[]> {
  const records: ApplicationRecord[] = [];
  let offset: number | null = 0;
  while (offset !== null) {
    const page: { applications: ApplicationRow[]; next_offset: number | null } = await apiRequest(`applications?offset=${offset}`, 'GET', undefined, uid);
    records.push(...page.applications.map(applicationFromRow));
    offset = page.next_offset;
  }
  return records;
}

export async function saveApplication(uid: string, input: Omit<ApplicationRecord, 'id' | 'createdAt'>) {
  return applicationFromRow(await apiRequest<ApplicationRow>('applications', 'POST', input, uid));
}

export async function updateApplication(uid: string, id: string, status: ApplicationRecord['status'], details?: ApplicationDetails) {
  return applicationFromRow(await apiRequest<ApplicationRow>(`applications/${encodeURIComponent(id)}`, 'PATCH', { status, details }, uid));
}

export async function deleteApplication(uid: string, id: string) {
  await apiRequest(`applications/${encodeURIComponent(id)}`, 'DELETE', undefined, uid);
}
