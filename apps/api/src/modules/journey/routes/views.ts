/** Small helpers shared by the journey route files (single task/exam DTOs, actor of a request). */
import type { JourneyExamDto, JourneyTaskDto } from '@jornada/shared';
import type { FastifyRequest } from 'fastify';
import type { Actor, JourneyDomain } from '../domain.js';
import { examDto, taskDto } from '../dto.js';
import { loadExamFiles, loadTaskFiles, loadUsers } from '../repo.js';
import type { JourneyCaseExamRow, JourneyCaseTaskRow } from '../schema.js';

export function actorOf(request: FastifyRequest): Actor {
  return { id: request.user.id, role: request.user.role, name: request.user.name };
}

export async function taskView(domain: JourneyDomain, tenantId: string, row: JourneyCaseTaskRow): Promise<JourneyTaskDto> {
  const [clock, attached, people] = await Promise.all([
    domain.clock(tenantId),
    loadTaskFiles(domain.db, tenantId, [row.id]),
    loadUsers(domain.db, tenantId, [row.completedBy]),
  ]);
  return taskDto(row, clock, domain.ctx.files, attached.get(row.id), people);
}

export async function examView(domain: JourneyDomain, tenantId: string, row: JourneyCaseExamRow): Promise<JourneyExamDto> {
  const [attached, people] = await Promise.all([
    loadExamFiles(domain.db, tenantId, [row.id]),
    loadUsers(domain.db, tenantId, [row.reviewedBy]),
  ]);
  return examDto(row, domain.ctx.files, attached.get(row.id), people);
}
