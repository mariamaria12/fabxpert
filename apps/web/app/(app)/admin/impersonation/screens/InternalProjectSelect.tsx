import type { ProjectOptionDto } from '@fabxpert/shared';
import { projectOptionTintStyle } from '../utils/colorUtils';

interface InternalProjectSelectProps {
  projects: ProjectOptionDto[];
  /** Rendered inside the home screen, which brings its own wrapper. */
  embedded?: boolean;
  onChoose: (project: ProjectOptionDto) => void;
}

/** Which internal project the hours go on; asked only when there are several. */
export function InternalProjectSelect({
  projects,
  embedded = false,
  onChoose,
}: InternalProjectSelectProps) {
  const content = (
    <>
      <p className="flow-step-label">PASUL 1</p>
      <div className="flow-heading-row">
        <h2 className="flow-heading">Unde trec orele?</h2>
      </div>

      {projects.length === 0 && <p className="flow-status">Nu există proiecte disponibile.</p>}

      <ul className="option-list" role="listbox" aria-label="Proiecte interne">
        {projects.map((project) => {
          const tintStyle = projectOptionTintStyle(project.color);
          const hasTint = Boolean(project.color && tintStyle.background);

          return (
            <li key={project.id}>
              <button
                type="button"
                role="option"
                className={`option-row${hasTint ? ' option-row-project-tinted' : ''}`}
                style={hasTint ? tintStyle : undefined}
                onClick={() => onChoose(project)}
              >
                <span
                  className="option-color-bar option-color-bar-project"
                  style={{ background: project.color ?? 'var(--color-border)' }}
                  aria-hidden="true"
                />
                <span className="option-row-body">
                  <span className="option-row-title">{project.name}</span>
                  {project.denumireLucrare && (
                    <span className="option-row-subtitle">{project.denumireLucrare}</span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );

  return embedded ? content : <div className="flow-content">{content}</div>;
}
