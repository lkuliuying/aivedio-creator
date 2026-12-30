import {
  MAX_ATTACHMENTS, type AgentId, type AttachmentRef, type Mark, type Project, type Version,
} from '../../../../shared/desktop.ts';
import { currentShot } from '../../director/model.ts';
import { timecode } from '../player/timeScale.ts';

export type Snapshot = { versionId: string; time: number };
export type Pending = Omit<Mark, 'id' | 'text'>;
export type Draft = {
  text: string;
  marker?: Pending;
  targets: AgentId[];
  mode?: 'single' | 'crew' | 'parallel';
  replyTo?: string | null;
  proposalId?: string;
  /** Freeze an inferred approval target when typing begins. Null means no unique target. */
  approvalTarget?: string | null;
  assignees?: Record<string, AgentId | 'crew'>;
  session?: string;
  fresh?: boolean;
  attachments: AttachmentRef[];
  snapshotMeta?: Record<string, Snapshot>;
  omitTarget?: boolean;
};

type Context = Pick<Draft, 'marker' | 'snapshotMeta'> & {
  project: Project;
  version?: Version;
  position: number;
  storyTime?: number;
  loop?: readonly [number, number];
  attachments?: readonly AttachmentRef[];
};

export type DirectionTarget = {
  kind: 'mark' | 'loop' | 'snapshot' | 'story' | 'position';
  time: number;
  end?: number;
  versionId?: string;
  versionLabel: string;
  fps?: number;
  index: number;
  title: string;
};

export function buildRetryDraft(
  base: Pick<Draft, 'targets' | 'mode' | 'session' | 'fresh'>,
  prompt: string,
  attachments: AttachmentRef[],
  marker: Pending | undefined,
): Draft {
  return {
    ...base,
    text: prompt,
    replyTo: null,
    proposalId: undefined,
    approvalTarget: undefined,
    attachments: [...attachments],
    snapshotMeta: undefined,
    marker,
    omitTarget: false,
  };
}

export function buildReviseDraft(prev: Draft, text: string): Draft {
  return {
    targets: prev.targets,
    mode: prev.mode,
    assignees: prev.assignees,
    text,
    replyTo: null,
    proposalId: undefined,
    approvalTarget: undefined,
    session: undefined,
    fresh: true,
    attachments: [],
    snapshotMeta: undefined,
    marker: undefined,
    omitTarget: false,
  };
}

/** Bind the frame only when its file actually entered this draft. */
export function mergeAttachments(prev: Draft, added: AttachmentRef[], snapshot?: Snapshot): Draft {
  const attachments = [...prev.attachments];
  let snapshotMeta = prev.snapshotMeta;
  for (const item of added) {
    if (attachments.length >= MAX_ATTACHMENTS) break;
    if (attachments.some(a => a.path === item.path || a.id === item.id)) continue;
    attachments.push(item);
    if (snapshot) snapshotMeta = { ...snapshotMeta, [item.id]: snapshot };
  }
  return { ...prev, attachments, snapshotMeta };
}

export function removeAttachment(draft: Draft, id: string) {
  const attachments = draft.attachments.filter(a => a.id !== id);
  const snapshotMeta = { ...draft.snapshotMeta };
  delete snapshotMeta[id];
  return { attachments, snapshotMeta: Object.keys(snapshotMeta).length ? snapshotMeta : undefined };
}

/** Clearing the cursor scope keeps the watched version as the base of the task. */
export function directionRange(target: DirectionTarget, draft: Draft) {
  const { kind, versionId, time, end } = target;
  if (draft.omitTarget && (kind === 'position' || kind === 'story')) return { versionId };
  return { versionId, time, end };
}

export function directionTime({ time, end, fps }: Pick<DirectionTarget, 'time' | 'end' | 'fps'>) {
  const values = end == null ? [time] : [time, end];
  const codes = values.map(value => timecode(value, fps));
  const full = codes.join(' – ');
  if (!fps || fps < 1 || !Number.isInteger(fps)) return { full, short: full };
  // Trim only leading fields that are zero at both ends, even if rounding crossed a minute boundary.
  const trim = codes.every(code => code.startsWith('00:00:')) ? 6 : codes.every(code => code.startsWith('00:')) ? 3 : 0;
  return { full, short: codes.map(code => code.slice(trim)).join(' – ') };
}

/** Both the dispatch preview and the task payload use the same source and temporal bounds. */
export function resolveDirectionTarget({
  project, version, position, storyTime, loop, marker, attachments, snapshotMeta,
}: Context): DirectionTarget {
  const file = attachments?.findLast(a => snapshotMeta?.[a.id]);
  const snapshot = file && snapshotMeta?.[file.id];
  const anchor: Pick<DirectionTarget, 'kind' | 'versionId' | 'time' | 'end'> =
    marker ? { kind: 'mark', ...marker }
      : loop ? { kind: 'loop', time: loop[0], end: loop[1], versionId: version?.id }
        : snapshot ? { kind: 'snapshot', ...snapshot }
          : { kind: storyTime != null ? 'story' : 'position', time: storyTime ?? position, versionId: version?.id };
  const { kind, time, versionId } = anchor;
  const source = project.versions.find(v => v.id === versionId);
  const { shot, index } = versionId && !source ? { shot: undefined, index: -1 } : currentShot(project, source, time);
  const end = (kind === 'story' || kind === 'position') && shot && shot.end > time ? shot.end : anchor.end;
  return {
    kind, time, end, versionId,
    versionLabel: source?.label ?? (versionId ? '原版本' : '分镜规划'),
    ...(source?.fps && { fps: source.fps }),
    index: index + 1,
    title: shot?.title || (versionId ? '当前位置' : '作品'),
  };
}
