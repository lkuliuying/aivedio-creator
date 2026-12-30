import { isVersionPending, type Project } from '../../../../shared/desktop.ts';
import { running, selected, stages } from '../../director/model.ts';

export type ProjectGroup = 'attention' | 'working' | 'settled';
export type ProjectTone = 'missing' | 'working' | 'pending' | 'approved' | '';

export type ProjectStatusInfo = {
  group: ProjectGroup;
  label: string;
  shortLabel: string;
  tone: ProjectTone;
  pendingCount: number;
};

/** Compute consistent project status across Library cards and status-grouped Sidebar. */
export function getProjectStatus(project: Project): ProjectStatusInfo {
  const currentSelected = selected(project);
  const cutoff = currentSelected?.created ?? 0;
  const pendingCount = project.versions.filter((item) => item.id !== project.selected && isVersionPending(item, cutoff)).length;
  const working = project.jobs.some(running);

  if (project.missing?.length) {
    return {
      group: 'attention',
      label: '缺少素材',
      shortLabel: '缺素材',
      tone: 'missing',
      pendingCount,
    };
  }
  if (working) {
    return {
      group: 'working',
      label: '制作中',
      shortLabel: '制作中',
      tone: 'working',
      pendingCount,
    };
  }
  if (pendingCount > 0) {
    return {
      group: 'attention',
      label: `${pendingCount} 版待审`,
      shortLabel: `${pendingCount} 待审`,
      tone: 'pending',
      pendingCount,
    };
  }
  return {
    group: 'settled',
    label: stages[project.stage],
    shortLabel: stages[project.stage],
    tone: project.stage === 'approved' ? 'approved' : '',
    pendingCount: 0,
  };
}
