import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import type { User } from './auth';
import { deleteApplication, getResumeUrl, listApplications, loadPreferences, loadProfile, savePreferences, saveProfile, saveProjects, saveResume, updateApplication, type ApplicationRecord } from './data';
import { emptyProfile, PROFILE_FIELDS, PROFILE_SECTIONS, projectEntries, resumeProfileSchema, type ProfileField, type ResumeProfile } from './profile';
import { CUSTOM_PREFERENCE_OPTION, customPreferenceAnswer, emptyPreferences, EMPLOYMENT_OVERVIEW_KEYS, PREFERENCE_FIELDS, PREFERENCE_GROUPS, preferenceAnswer, preferenceSelections, preferencesSchema, withCustomPreferenceAnswer, type AnswerKey, type PreferenceField, type Preferences } from './preferences';
import { ProfileSection } from './ProfileSection';
import { ProfileEditor } from './ProfileEditor';
import { ProfileFieldsEditor } from './ProfileFieldsEditor';
import { WorkExperienceEditor } from './WorkExperienceEditor';
import { ProjectsEditor } from './ProjectsEditor';
import { ProjectCards } from './ProjectCards';
import { ExperienceTimeline } from './ExperienceTimeline';
import { findProfileValue } from './fields';
import { applicationAnchor, applicationsAnchor } from './applicationHistory';
import { SavedApplication } from './SavedApplication';
import { ModelPicker, useAiModel } from './ModelPicker';

function PreferenceControl({ field, value, onChange }: { field: PreferenceField; value: string; onChange: (value: string) => void }) {
  const choices = field.choices ?? [];
  if (field.multiple) {
    const selected = preferenceSelections(value);
    const hasChoice = (answer: string) => choices.some((choice) => choice.value === answer);
    const customAnswers = selected.filter((answer) => answer.startsWith('custom:') || (answer !== 'decline' && !hasChoice(answer)));
    const setSelected = (next: string[]) => onChange(next.length ? JSON.stringify(next) : '');
    const toggle = (answer: string, checked: boolean) => {
      if (answer === CUSTOM_PREFERENCE_OPTION) {
        setSelected(checked ? [...selected.filter((item) => item !== 'decline' && !customAnswers.includes(item)), withCustomPreferenceAnswer('')] : selected.filter((item) => !customAnswers.includes(item)));
        return;
      }
      if (answer === 'decline') { setSelected(checked ? ['decline'] : selected.filter((item) => item !== 'decline')); return; }
      const next = selected.filter((item) => item !== 'decline');
      setSelected(checked ? [...next.filter((item) => item !== answer), answer] : next.filter((item) => item !== answer));
    };
    const updateCustom = (text: string) => setSelected([...selected.filter((item) => !customAnswers.includes(item)), ...(text || customAnswers.length ? [withCustomPreferenceAnswer(text)] : [])]);
    return <div className="preference-choice-list" role="group" aria-labelledby={`label-${field.key}`}>
      {choices.map((choice) => <label className="preference-choice" key={choice.value}><input type="checkbox" checked={selected.includes(choice.value)} onChange={(event) => toggle(choice.value, event.target.checked)} /><span>{choice.label}</span></label>)}
      {field.allowCustom && <>
        <label className="preference-choice"><input type="checkbox" checked={customAnswers.length > 0} onChange={(event) => toggle(CUSTOM_PREFERENCE_OPTION, event.target.checked)} /><span>Another race or ethnicity</span></label>
        {customAnswers.length > 0 && <input aria-label={`${field.label} self description`} placeholder="Your description" value={customAnswers.map(customPreferenceAnswer).join(', ')} onChange={(event) => updateCustom(event.target.value)} />}
      </>}
    </div>;
  }
  if (choices.length && field.allowCustom) {
    const isCustom = value.startsWith('custom:') || Boolean(value && !choices.some((choice) => choice.value === value));
    const selected = isCustom ? CUSTOM_PREFERENCE_OPTION : value;
    return <>
      <select aria-labelledby={`label-${field.key}`} value={selected} onChange={(event) => onChange(event.target.value === CUSTOM_PREFERENCE_OPTION ? isCustom ? value : withCustomPreferenceAnswer('') : event.target.value)}>
        <option value="">Not set</option>{choices.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}<option value={CUSTOM_PREFERENCE_OPTION}>Another / self describe</option>
      </select>
      {isCustom && <input aria-label={`${field.label} self description`} placeholder="Your answer" value={customPreferenceAnswer(value)} onChange={(event) => onChange(withCustomPreferenceAnswer(event.target.value))} />}
    </>;
  }
  if (choices.length) return <select aria-labelledby={`label-${field.key}`} value={value} onChange={(event) => onChange(event.target.value)}><option value="">Not set</option>{choices.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}</select>;
  return field.multiline ? <textarea aria-labelledby={`label-${field.key}`} rows={3} value={value} onChange={(event) => onChange(event.target.value)} /> : <input aria-labelledby={`label-${field.key}`} value={value} onChange={(event) => onChange(event.target.value)} />;
}

export function Dashboard({ user, onLogout }: { user: User; onLogout: () => Promise<void> }) {
  const [profile, setProfile] = useState<ResumeProfile>(emptyProfile());
  const [applications, setApplications] = useState<ApplicationRecord[]>([]);
  const [applicationsLoading, setApplicationsLoading] = useState(true);
  const [applicationError, setApplicationError] = useState('');
  const [anchor, setAnchor] = useState(window.location.hash);
  const [preferences, setPreferences] = useState<Preferences>(emptyPreferences());
  const [file, setFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [draftProfile, setDraftProfile] = useState<ResumeProfile>(emptyProfile());
  const [draftPreferences, setDraftPreferences] = useState<Preferences>(emptyPreferences());
  const [editorError, setEditorError] = useState('');
  const [activeSection, setActiveSection] = useState('personal');
  const [resumeCloudConsent, setResumeCloudConsent] = useState(false);
  const aiModel = useAiModel();
  const showingApplications = anchor === applicationsAnchor || anchor.startsWith(`${applicationsAnchor}/`);
  const selectedApplication = anchor === applicationsAnchor ? applications[0] : applications.find(({ id }) => applicationAnchor(id) === anchor);

  const openEditor = (section: string) => {
    if (!loaded || working) return;
    setDraftProfile(resumeProfileSchema.parse(profile));
    setDraftPreferences(preferencesSchema.parse(preferences));
    setEditorError(''); setEditing(section);
  };

  useEffect(() => {
    let cancelled = false;
    setLoaded(false); setLoading(true); setEditing(null);
    Promise.all([loadProfile(user.uid), loadPreferences(user.uid)]).then(([savedProfile, savedPreferences]) => {
      if (cancelled) return;
      setProfile(savedProfile ?? emptyProfile());
      setPreferences(savedPreferences ?? emptyPreferences());
      setLoaded(true);
    }).catch((reason) => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Could not load your profile.'); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [user.uid]);

  useEffect(() => {
    let cancelled = false;
    setApplicationsLoading(true);
    setApplicationError('');
    listApplications(user.uid).then((records) => {
      if (!cancelled) setApplications(records);
    }).catch((reason) => {
      if (!cancelled) setApplicationError(reason instanceof Error ? reason.message : 'Could not load your applications.');
    }).finally(() => {
      if (!cancelled) setApplicationsLoading(false);
    });
    return () => { cancelled = true; };
  }, [user.uid]);

  useEffect(() => {
    const navigate = () => setAnchor(window.location.hash);
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);

  const chooseResume = async (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0];
    if (!selected) return;
    setError(''); setMessage('');
    setFile(null); event.currentTarget.value = '';
    if ((selected.type && selected.type !== 'application/pdf') || !selected.name.toLowerCase().endsWith('.pdf')) { setError('Choose a PDF file.'); return; }
    if (selected.size > 10 * 1024 * 1024) { setError('PDFs must be 10 MB or smaller.'); return; }
    setFile(selected);
    setWorking(true);
    try {
      const { extractProfile } = await import('./resumeParser');
      const extracted = await extractProfile(selected);
      setProfile((current) => ({
        ...extracted,
        github: current.github,
        resumePath: current.resumePath,
        projects: current.projects.some((entry) => typeof entry !== 'string') ? current.projects : extracted.projects,
      }));
      setMessage('Resume parsed in this browser. Review every field and fill in anything that was missed.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not read this PDF.'); }
    finally { setWorking(false); }
  };

  const updateField = (key: ProfileField, rawValue: string) => {
    const field = PROFILE_FIELDS.find((item) => item.key === key);
    const value = field?.list ? rawValue.split(field.key === 'skills' ? /\n|,/ : /\n/).map((item) => item.trim()).filter(Boolean) : rawValue;
    setDraftProfile((current) => ({ ...current, [key]: value }));
  };

  const updatePreference = <K extends AnswerKey>(key: K, value: Preferences[K]) => {
    setDraftPreferences((current) => ({ ...current, [key]: value }));
  };

  const saveEditor = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setWorking(true); setEditorError(''); setMessage('');
    try {
      if (editing === 'employment') {
        const saved = await savePreferences(preferencesSchema.parse(draftPreferences), user.uid);
        setPreferences(saved); setMessage('Standing answers saved. Scanned forms will use them from now on.');
      } else if (editing === 'projects') {
        const validated = resumeProfileSchema.shape.projects.safeParse(draftProfile.projects);
        if (!validated.success) {
          const issue = validated.error.issues[0];
          const row = issue.path[0];
          setEditorError(typeof row === 'number' ? `Project ${row + 1}: ${issue.message}` : issue.message);
          return;
        }
        const saved = await saveProjects(projectEntries(validated.data), user.uid);
        setProfile((current) => ({ ...current, ...saved }));
        setMessage('Your projects are saved.');
      } else {
        const validated = resumeProfileSchema.safeParse(draftProfile);
        if (!validated.success) {
          const issue = validated.error.issues[0];
          const row = issue.path[0] === 'workExperience' && typeof issue.path[1] === 'number' ? `Work experience ${issue.path[1] + 1}: ` : '';
          setEditorError(`${row}${issue.message}`); return;
        }
        const currentRole = editing === 'experience' ? validated.data.workExperience.find((entry) => entry.current) : undefined;
        const reviewed = currentRole ? { ...validated.data, currentTitle: currentRole.jobTitle, currentCompany: currentRole.company } : validated.data;
        const saved = file ? await saveResume(file, reviewed, user.uid) : await saveProfile(reviewed, user.uid);
        setProfile(saved); setFile(null); setMessage('Your reviewed profile is saved. Future scans will use these details.');
      }
      setEditing(null);
    } catch (reason) { setEditorError(reason instanceof Error ? reason.message : 'Could not save these details. Your draft is still here.'); }
    finally { setWorking(false); }
  };

  useEffect(() => {
    if (showingApplications) {
      window.scrollTo(0, 0);
      return;
    }
    if (!loaded) return;
    const target = anchor.slice(1);
    if (target.startsWith('sa-') || target === 'standing-answers') {
      setDraftProfile(resumeProfileSchema.parse(profile)); setDraftPreferences(preferencesSchema.parse(preferences)); setEditing('employment');
    } else if (target) document.getElementById(target)?.scrollIntoView({ block: 'start' });
  }, [anchor, loaded, showingApplications]);

  useEffect(() => {
    if (editing !== 'employment') return;
    const target = window.location.hash.slice(1);
    if (!target.startsWith('sa-')) return;
    const field = document.getElementById(target);
    const group = field?.closest('details');
    if (group) group.open = true;
    field?.scrollIntoView?.({ block: 'center' });
  }, [editing]);

  useEffect(() => {
    if (!loaded || showingApplications || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.find((entry) => entry.isIntersecting);
      if (visible) setActiveSection(visible.target.id);
    }, { rootMargin: '-65px 0px -65% 0px' });
    document.querySelectorAll('.profile-section').forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, [loaded, showingApplications]);

  const save = async (includePdf = true) => {
    setWorking(true); setError(''); setMessage('');
    try {
      const saved = file && includePdf ? await saveResume(file, profile, user.uid) : await saveProfile({ ...profile, resumePath: file ? '' : profile.resumePath }, user.uid);
      setProfile(saved); setFile(null); setMessage(includePdf ? 'Your reviewed profile and PDF are saved.' : 'Your reviewed profile is saved. The PDF was not uploaded; resume attachment needs a saved PDF. You can refresh the side panel and scan now.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save your profile. Check the API connection and retry.'); }
    finally { setWorking(false); }
  };

  const extractWithAI = async () => {
    if (!file || working || !resumeCloudConsent) return;
    setWorking(true); setError(''); setMessage('Extracting separate jobs and projects with AI…');
    try {
      const [{ extractResumeText }, { extractResumeWithAI }] = await Promise.all([import('./resumeParser'), import('./ai')]);
      const text = await extractResumeText(await file.arrayBuffer());
      const extracted = await extractResumeWithAI(text);
      setProfile((current) => ({
        ...current,
        ...Object.fromEntries(Object.entries(extracted).filter(([key, value]) => key !== 'resumePath'
          && !(key === 'projects' && current.projects.some((entry) => typeof entry !== 'string'))
          && (Array.isArray(value) ? value.length : value))),
      }));
      setMessage('AI extracted resume details. Review them before saving.');
    } catch (reason) { setMessage(''); setError(reason instanceof Error ? reason.message : 'AI extraction failed. Your imported details are still available.'); }
    finally { setWorking(false); }
  };

  const openResume = async () => {
    try { window.open(await getResumeUrl(profile.resumePath), '_blank', 'noopener,noreferrer'); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not open the saved resume.'); }
  };

  const changeStatus = async (application: ApplicationRecord, status: ApplicationRecord['status']) => {
    setApplicationError('');
    try {
      await updateApplication(user.uid, application.id, status);
      setApplications((current) => current.map((item) => item.id === application.id ? { ...item, status } : item));
    } catch (reason) { setApplicationError(reason instanceof Error ? reason.message : 'Could not update this application.'); }
  };

  const removeApplication = async (application: ApplicationRecord) => {
    if (!window.confirm(`Delete the ${application.role || application.company || 'application'} record?`)) return;
    setApplicationError('');
    try {
      await deleteApplication(user.uid, application.id);
      setApplications((current) => current.filter((item) => item.id !== application.id));
      if (window.location.hash === applicationAnchor(application.id)) window.location.hash = applicationsAnchor;
    } catch (reason) { setApplicationError(reason instanceof Error ? reason.message : 'Could not delete this application.'); }
  };

  const section = PROFILE_SECTIONS.find((item) => item.id === editing);
  const sectionCompletion = [Boolean(profile.fullName && profile.email), Boolean(profile.university), profile.workExperience.some((entry) => entry.jobTitle && entry.company), Boolean(profile.skills.length), Boolean(preferences.workAuthorized && preferences.sponsorshipNowOrFuture)];
  const completeSections = sectionCompletion.filter(Boolean).length;
  const nextIncompleteSection = PROFILE_SECTIONS.filter(({ id }) => id !== 'projects').find((_, index) => !sectionCompletion[index]) ?? PROFILE_SECTIONS[0];

  return <div className="dashboard-shell">
    <aside className="dashboard-sidebar">
      <a className="brand" href="dashboard.html"><span className="brand-mark small">A</span><span>apply<span className="brand-accent">ai</span></span></a>
      <p className="sidebar-label">YOUR WORKSPACE</p>
      <nav aria-label="Dashboard navigation"><a className={`sidebar-link${!showingApplications ? ' selected' : ''}`} href="#personal" onClick={() => setActiveSection('personal')}><span aria-hidden="true">◉</span> My profile</a><a className={`sidebar-link${showingApplications ? ' selected' : ''}`} href={applicationsAnchor}><span aria-hidden="true">▤</span> Applications <span className="sidebar-count">{applications.length}</span></a><a className="sidebar-link" href="#resume"><span aria-hidden="true">▧</span> My resume</a></nav>
      {showingApplications && applications.length > 0 && <nav className="saved-application-nav" aria-label="Saved applications">
        {applications.map((application) => (
          <a key={application.id} className="saved-application-link" href={applicationAnchor(application.id)} aria-current={selectedApplication?.id === application.id ? 'page' : undefined}>
            <strong>{application.role || 'Role not specified'}</strong>
            <span>{application.company || 'Company not specified'}</span>
          </a>
        ))}
      </nav>}
      <div className="sidebar-bottom"><div className="sidebar-account"><div className="avatar">{(user.email || 'U').slice(0, 1).toUpperCase()}</div><div><strong>Your account</strong><span>{user.email}</span></div></div><button className="button quiet" onClick={onLogout}>Sign out</button></div>
    </aside>
    {showingApplications ? <div className="dashboard-workspace">
      <header className="topbar"><h1>Applications</h1></header>
      <main id="applications" className="dashboard-content applications-workspace">
        {applicationError && <div className="notice error" role="alert">{applicationError}</div>}
        {applicationsLoading ? <p className="skeleton" role="status">Loading applications…</p> : selectedApplication
          ? <SavedApplication key={selectedApplication.id} application={selectedApplication} uid={user.uid} onStatusChange={(status) => { void changeStatus(selectedApplication, status); }} onDelete={() => { void removeApplication(selectedApplication); }} />
          : !applicationError && <p className="empty-state">{anchor === applicationsAnchor ? 'When you confirm that you’ve applied, your application will show up here.' : 'This saved application is unavailable.'}</p>}
      </main>
    </div> : <div className="dashboard-workspace">
      <header className="topbar"><div><p className="eyebrow">YOUR APPLICATION HOME</p><h1>Profile</h1></div><div className="profile-status"><span className={`status-dot ${profile.updatedAt && !file ? 'complete' : ''}`}></span>{file ? 'Resume ready for review' : profile.updatedAt ? 'Profile saved' : 'Make yourself at home'}</div></header>
      <main className="dashboard-content">
        <div className="dashboard-main">
          <p className="profile-privacy"><span aria-hidden="true">◈</span> One profile for every application. You choose what gets shared.</p>
          {error && <div className="notice error" role="alert">{error}</div>}{message && <div className="notice success" role="status">{message}</div>}
          <div className="profile-overview card">
            <nav className="profile-tabs" aria-label="Profile sections">{PROFILE_SECTIONS.map((item) => <a key={item.id} href={`#${item.id}`} className={activeSection === item.id ? 'active' : ''} aria-current={activeSection === item.id ? 'location' : undefined} onClick={() => setActiveSection(item.id)}>{item.title}</a>)}</nav>
            {loading ? <div className="skeleton">Loading your profile…</div> : <>
              <ProfileSection id="personal" title="Personal" heading={<span className="personal-name">{profile.fullName || 'Make your profile yours.'}</span>} onEdit={() => openEditor('personal')} disabled={!loaded || working}>
                <div className="personal-contact-chips">
                  {[{ icon: '⌖', value: [profile.streetAddress, profile.city, profile.state, profile.postalCode, profile.country].filter(Boolean).join(', ') }, { icon: '✉', value: profile.email }, { icon: '☎', value: profile.phone }].filter((item) => item.value).map((item) => <span className="profile-chip" key={item.icon}><span aria-hidden="true">{item.icon}</span>{item.value}</span>)}
                  {profile.linkedin && <a className="profile-chip" href={findProfileValue('LinkedIn', profile)} target="_blank" rel="noreferrer"><span aria-hidden="true">in</span>{profile.linkedin}</a>}
                  {profile.portfolio && <a className="profile-chip" href={findProfileValue('Portfolio', profile)} target="_blank" rel="noreferrer"><span aria-hidden="true">↗</span>{profile.portfolio}</a>}
                </div>
                {profile.targetRole && <p className="target-role">Looking for <strong>{profile.targetRole}</strong></p>}
                {!profile.email && !profile.phone && <p className="profile-empty">Add your contact details, location, and professional links.</p>}
              </ProfileSection>
              <ProfileSection id="education" title="Education" onEdit={() => openEditor('education')} disabled={!loaded || working}>
                {profile.university || profile.degree || profile.major ? <div className="experience-timeline"><article className="timeline-entry"><h3>{profile.university || 'School not provided'}</h3><p className="timeline-role">{[profile.degree, profile.major].filter(Boolean).join(' · ') || 'Degree not provided'}</p>{profile.graduationDate && <p className="timeline-meta">Graduation: {profile.graduationDate}</p>}{profile.gpa && <p className="timeline-meta">GPA: {profile.gpa}</p>}</article></div> : <p className="profile-empty">Add your school, degree, major, graduation date, and GPA.</p>}
              </ProfileSection>
              <ProfileSection id="experience" title="Work Experience" onEdit={() => openEditor('experience')} disabled={!loaded || working}><ExperienceTimeline entries={profile.workExperience} /></ProfileSection>
              <ProfileSection id="skills" title="Skills" onEdit={() => openEditor('skills')} disabled={!loaded || working}>
                {profile.skills.length ? <div className="skills-chips">{profile.skills.map((skill, index) => <span className="skill-chip" key={`${skill}-${index}`}>{skill}</span>)}</div> : <p className="profile-empty">Add the skills you want to bring to your next role.</p>}
                {profile.achievements.length > 0 && <div className="profile-supporting-details"><h3>Achievements</h3><ul>{profile.achievements.map((item, index) => <li key={index}>{item}</li>)}</ul></div>}
              </ProfileSection>
              <ProfileSection id="projects" title="Projects" onEdit={() => openEditor('projects')} disabled={!loaded || working}>
                <ProjectCards entries={projectEntries(profile.projects)} />
              </ProfileSection>
              <div id="standing-answers"><ProfileSection id="employment" title="Equal Employment" onEdit={() => openEditor('employment')} disabled={!loaded || working}>
                <p className="employment-intro">Common application questions, answered once. Voluntary answers stay optional.</p>
                <dl className="employment-questions">{EMPLOYMENT_OVERVIEW_KEYS.map((key) => <div className="employment-question" key={key}><dt>{PREFERENCE_FIELDS.find((field) => field.key === key)!.label}</dt><dd><span className={`answer-chip ${preferences[key] ? '' : 'not-provided'}`}>{preferenceAnswer(preferences[key]) || 'Not provided'}</span></dd></div>)}</dl>
                <p className="voluntary-status">Voluntary answer sharing: <strong>{preferences.eeoOptIn ? 'Enabled by you' : 'Off'}</strong></p>
              </ProfileSection></div>
            </>}
          </div>
        </div>
        <aside className="dashboard-rail" aria-label="Profile tools">
          <section className="card ai-model-card" aria-label="AI model settings"><div className="section-heading"><h2>AI model</h2></div><ModelPicker state={aiModel} /></section>
          <section className="profile-readiness"><span className="readiness-icon" aria-hidden="true">✦</span><h2>A little setup. A lot less repetition.</h2><p>Keep your details ready so you can focus on your next opportunity.</p><div className="readiness-progress" role="progressbar" aria-label="Profile sections completed" aria-valuemin={0} aria-valuemax={5} aria-valuenow={completeSections}><span style={{ width: `${completeSections * 20}%` }} /></div><p className="readiness-count">{completeSections} of 5 sections ready</p><button className="button primary wide" disabled={!loaded || working} onClick={() => openEditor(nextIncompleteSection.id)}>{completeSections === 5 ? 'Review my profile' : 'Complete my profile'}</button></section>
          <section className="card resume-card" id="resume"><div className="section-heading"><h2>Your resume</h2><span className="icon-badge" aria-hidden="true">↥</span></div>
            <a className="button secondary wide" href="resume-editor.html" target="_blank">Resume library & editor ↗</a>
            {import.meta.env.VITE_DOCUMENT_SERVICE_URL && <a className="button secondary wide" href="resume-editor.html?editor=cover-letter" target="_blank">Cover letter library ↗</a>}
            <label className="upload-zone"><input type="file" accept="application/pdf,.pdf" disabled={!loaded || working} onChange={chooseResume} /><span className="upload-icon" aria-hidden="true">↑</span><strong>{working ? 'Working…' : file ? file.name : 'Upload a PDF resume'}</strong><span className="muted small-text">Click to browse · up to 10 MB</span></label>
            {profile.resumePath && !file && <button className="text-button" onClick={openResume}>Open current resume ↗</button>}
            {file && <><p className="field-note">Review the imported details before saving. AI extraction separates jobs and projects into individual entries.</p><label className="cloud-consent"><input type="checkbox" checked={resumeCloudConsent} disabled={working} onChange={(event) => setResumeCloudConsent(event.target.checked)} /> Allow {aiModel.label} to extract facts from my resume text, including contact details.</label><button className="button secondary wide" onClick={extractWithAI} disabled={working || !loaded || !resumeCloudConsent}>{working ? 'Working…' : 'Extract resume with AI'}</button><button className="button primary wide" onClick={() => { void save(); }} disabled={working || !loaded}>{working ? 'Working…' : 'Save imported resume'}</button><button className="button secondary wide" onClick={() => { void save(false); }} disabled={working || !loaded}>Save profile only</button><p className="field-note">Profile-only saving skips the PDF upload. You can scan using saved fields; attaching the PDF requires Storage.</p>{error && <p className="field-note">{error}</p>}{message && <p className="field-note">{message}</p>}</>}
            <p className="privacy-note">Text extraction happens in your browser. Your PDF is uploaded only when you save.</p>
          </section>
          <section className="card profile-shortcuts"><button onClick={() => document.getElementById('resume')?.scrollIntoView({ block: 'center' })}>Manage my resume <span aria-hidden="true">›</span></button><button disabled={!loaded || working} onClick={() => openEditor('personal')}>Update profile links <span aria-hidden="true">›</span></button><p>Your saved details are the source for future autofill answers.</p></section>
        </aside>
      </main>
    </div>}
    {!showingApplications && editing && section && <ProfileEditor title={section.title} busy={working} error={editorError} onClose={() => setEditing(null)} onSave={saveEditor}>
      {editing === 'experience' ? <WorkExperienceEditor value={draftProfile.workExperience} onChange={(entries) => setDraftProfile((current) => ({ ...current, workExperience: entries }))} />
        : editing === 'projects' ? <ProjectsEditor value={projectEntries(draftProfile.projects)} onChange={(projects) => setDraftProfile((current) => ({ ...current, projects }))} />
        : editing === 'employment' ? <div className="standing-groups">{PREFERENCE_GROUPS.map((group) => <details className="standing-group" key={group.id} open={group.id === 'work-eligibility' || group.id === 'voluntary'}><summary><strong>{group.title}</strong><span className="field-count">{group.fields.filter(({ key }) => Boolean(preferenceAnswer(String(draftPreferences[key])))).length}/{group.fields.length}</span></summary><div className="field-grid">{group.fields.map((field) => <div className={`form-field ${field.multiline || field.multiple ? 'span-two' : ''}`} key={field.key} id={`sa-${field.key}`}><span id={`label-${field.key}`}>{field.label}</span><PreferenceControl field={field} value={String(draftPreferences[field.key])} onChange={(value) => updatePreference(field.key, value)} />{field.hint && <small className="field-note">{field.hint}</small>}</div>)}</div>{group.id === 'voluntary' && <label className="cloud-consent"><input type="checkbox" checked={draftPreferences.eeoOptIn} onChange={(event) => setDraftPreferences((current) => ({ ...current, eeoOptIn: event.target.checked }))} /> Use my voluntary answers when forms ask. Sharing stays off unless I enable this.</label>}</details>)}</div>
        : <ProfileFieldsEditor fields={section.fields} profile={draftProfile} onChange={updateField} />}
      <div className="editor-footer"><span className="field-note">Changes are saved only when you choose Update.</span><button type="button" className="button quiet" disabled={working} onClick={() => setEditing(null)}>Cancel</button></div>
    </ProfileEditor>}
  </div>;
}
