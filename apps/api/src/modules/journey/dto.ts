/** Row → DTO mappers of the journey module. */
import {
  type JourneyExamDto,
  type JourneyExamStatus,
  type JourneyExamsSummary,
  type JourneyFileDto,
  type JourneyPersonRef,
  type JourneyStageDto,
  type JourneyStageKind,
  type JourneyTaskDto,
  type JourneyTaskKind,
  type JourneyTaskPhase,
  type JourneyTemplateExamDto,
  type JourneyTemplateStageDto,
  type JourneyTemplateTaskDto,
} from '@jornada/shared';
import { avatarUrl } from '../../core/auth/service.js';
import type { FilesService } from '../../core/files/service.js';
import type { AttachedFile, UserRef } from './repo.js';
import { type Clock, type StageState, examsProgressLabel, isTaskOverdue } from './rules.js';
import type {
  JourneyCaseExamRow,
  JourneyCaseStageRow,
  JourneyCaseTaskRow,
  JourneyTemplateExamRow,
  JourneyTemplateStageRow,
  JourneyTemplateTaskRow,
} from './schema.js';

export function iso(date: Date | null | undefined): string | null {
  return date ? date.toISOString() : null;
}

export function personRef(user: UserRef | undefined | null): JourneyPersonRef | null {
  if (!user) return null;
  return { id: user.id, name: user.name, jobTitle: user.jobTitle, avatarUrl: avatarUrl(user.avatarFileId) };
}

function nameRef(user: UserRef | undefined | null): { id: string; name: string } | null {
  return user ? { id: user.id, name: user.name } : null;
}

export function attachedFileDto(files: FilesService, attached: AttachedFile): JourneyFileDto {
  return { ...files.toDto(attached.file), attachedAt: attached.attachedAt.toISOString() };
}

export function stageDto(row: JourneyCaseStageRow, state: StageState | undefined, exams: JourneyExamsSummary): JourneyStageDto {
  return {
    id: row.id,
    order: row.order,
    title: row.title,
    description: row.description,
    kind: row.kind as JourneyStageKind,
    offsetDays: row.offsetDays,
    dueAt: iso(row.dueAt),
    manualDate: row.manualDate,
    status: state?.status ?? (row.status as JourneyStageDto['status']),
    statusLocked: row.statusLocked,
    completedAt: iso(state ? state.completedAt : row.completedAt),
    progress:
      row.kind === 'exams' && exams.total > 0
        ? { done: exams.sent, total: exams.total, label: examsProgressLabel(exams) }
        : null,
  };
}

export function taskDto(
  row: JourneyCaseTaskRow,
  clock: Clock,
  files: FilesService,
  attached: AttachedFile[] | undefined,
  usersById: Map<string, UserRef>,
): JourneyTaskDto {
  return {
    id: row.id,
    caseId: row.caseId,
    phase: row.phase as JourneyTaskPhase,
    order: row.order,
    kind: row.kind as JourneyTaskKind,
    title: row.title,
    description: row.description,
    content: row.content,
    estimatedMinutes: row.estimatedMinutes,
    dueOffsetDays: row.dueOffsetDays,
    dueAt: iso(row.dueAt),
    manualDate: row.manualDate,
    required: row.required,
    uploadCategory: row.uploadCategory,
    completedAt: iso(row.completedAt),
    completedBy: row.completedBy ? nameRef(usersById.get(row.completedBy)) : null,
    overdue: isTaskOverdue(row, clock),
    files: (attached ?? []).map((a) => attachedFileDto(files, a)),
  };
}

export function examDto(
  row: JourneyCaseExamRow,
  files: FilesService,
  attached: AttachedFile[] | undefined,
  usersById: Map<string, UserRef>,
): JourneyExamDto {
  return {
    id: row.id,
    caseId: row.caseId,
    order: row.order,
    name: row.name,
    instructions: row.instructions,
    required: row.required,
    status: row.status as JourneyExamStatus,
    rejectionReason: row.rejectionReason,
    submittedAt: iso(row.submittedAt),
    reviewedAt: iso(row.reviewedAt),
    reviewedBy: row.reviewedBy ? nameRef(usersById.get(row.reviewedBy)) : null,
    files: (attached ?? []).map((a) => attachedFileDto(files, a)),
  };
}

export function templateStageDto(row: JourneyTemplateStageRow): JourneyTemplateStageDto {
  return {
    id: row.id,
    order: row.order,
    title: row.title,
    description: row.description,
    kind: row.kind as JourneyStageKind,
    offsetDays: row.offsetDays,
  };
}

export function templateTaskDto(row: JourneyTemplateTaskRow): JourneyTemplateTaskDto {
  return {
    id: row.id,
    phase: row.phase as JourneyTaskPhase,
    order: row.order,
    kind: row.kind as JourneyTaskKind,
    title: row.title,
    description: row.description,
    content: row.content,
    estimatedMinutes: row.estimatedMinutes,
    dueOffsetDays: row.dueOffsetDays,
    required: row.required,
    uploadCategory: row.uploadCategory,
  };
}

export function templateExamDto(row: JourneyTemplateExamRow): JourneyTemplateExamDto {
  return { id: row.id, order: row.order, name: row.name, instructions: row.instructions, required: row.required };
}
