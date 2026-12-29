'use client';

import type { ProjectSummaryActivityRow, ProjectStatus } from '@fabxpert/shared';
import { PROJECT_TERMINAL_STATUSES } from '@fabxpert/shared';
import { ActivityBreakdownRows } from './ActivityBreakdownRows';
import { NEUTRAL_ACCENT, panouAccentTint } from './panouColors';
import { usePanouDashboard } from './PanouDashboardContext';
import { PanouProjectCard } from './PanouProjectCard';

export type ProjectHoursCardProject = {
  id: string;
  name: string;
  denumireLucrare: string | null;
  code: string;
  color: string | null;
  status: ProjectStatus;
  /** Hours outside any job: the card is titled for that, not for a project. */
  isInternal?: boolean;
  company: { name: string };
  /** Progress on the assembly list, 0–100; null without one. */
  progressPercent: number | null;
  totalMinutes: number;
  activities: ProjectSummaryActivityRow[];
};

export function ProjectHoursCard({
  project,
  expanded,
  onToggle,
}: {
  project: ProjectHoursCardProject;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { period } = usePanouDashboard();
  const showStatusBadge = PROJECT_TERMINAL_STATUSES.includes(project.status);
  const color = project.color ?? NEUTRAL_ACCENT;

  return (
    <PanouProjectCard
      accentColor={project.color}
      title={project.isInternal ? 'Lucru fără proiect' : project.code}
      status={showStatusBadge ? project.status : undefined}
      titleSubline={project.isInternal ? project.name : project.denumireLucrare}
      subtitle={project.company.name}
      totalMinutes={project.totalMinutes}
      expanded={expanded}
      onToggle={onToggle}
      leadingSlot={
        <span
          className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md"
          style={{
            backgroundColor: panouAccentTint(project.color, '24%'),
            color,
          }}
          aria-hidden="true"
        >
          <i className="ti ti-tools text-base" />
        </span>
      }
      expandedContent={
        <ActivityBreakdownRows
          activities={project.activities}
          progressPercent={project.progressPercent}
          timesheets={{
            projectId: project.id,
            period,
            returnPoint: { projectId: project.id, source: 'hours', period },
          }}
        />
      }
    />
  );
}
