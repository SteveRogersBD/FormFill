import type { Project } from './profile';

const monthFormat = new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });

interface ProjectCardsProps {
  readonly entries: Project[];
}

export function ProjectCards({ entries }: ProjectCardsProps) {
  if (!entries.length) return <p className="profile-empty">Add projects to showcase your work.</p>;
  return <div className="project-cards">{entries.map((project) => {
    const months = [project.startDate, project.endDate].map((date) => date ? monthFormat.format(new Date(`${date}-01T00:00:00Z`)) : '');
    return <article className="project-card" key={project.id}>
      <h3>{project.name}</h3>
      {(project.startDate || project.endDate) && <p className="timeline-date">
        {months[0] && months[1] ? `${months[0]} – ${months[1]}` : months[0] ? `From ${months[0]}` : `To ${months[1]}`}
      </p>}
      {(project.repoLink || project.demoLink) && <div className="project-links">
        {project.repoLink && <a className="profile-chip" href={project.repoLink} target="_blank" rel="noreferrer" aria-label={`Repository for ${project.name}`}>
          <svg aria-hidden="true" viewBox="0 0 16 16" fill="currentColor"><path d="M8 0C3.58 0 0 3.58 0 8a8 8 0 0 0 5.47 7.59c.4.07.55-.17.55-.38l-.01-1.49c-2.23.48-2.7-.95-2.7-.95-.36-.92-.89-1.16-.89-1.16-.73-.5.06-.49.06-.49.8.06 1.22.82 1.22.82.72 1.22 1.88.87 2.34.66.07-.52.28-.87.51-1.07-1.78-.2-3.65-.89-3.65-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.01.08-2.11 0 0 .67-.22 2.2.82a7.68 7.68 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.91.08 2.11.51.56.82 1.28.82 2.15 0 3.07-1.87 3.75-3.66 3.95.29.25.54.73.54 1.48l-.01 2.2c0 .21.15.46.55.38A8 8 0 0 0 16 8c0-4.42-3.58-8-8-8Z" /></svg>
          Repository
        </a>}
        {project.demoLink && <a className="profile-chip" href={project.demoLink} target="_blank" rel="noreferrer" aria-label={`Demo for ${project.name}`}>
          <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25"><circle cx="8" cy="8" r="6.5" /><ellipse cx="8" cy="8" rx="3" ry="6.5" /><path d="M1.5 8h13" /></svg>
          Demo
        </a>}
      </div>}
      {project.description && <p className="project-description">{project.description}</p>}
    </article>;
  })}</div>;
}
