/**
 * Batched loaders for the journey tables. Every query filters by `tenantId` (ARCHITECTURE §4.6).
 */
import { and, asc, desc, eq, inArray, type ExtractTablesWithRelations } from 'drizzle-orm';
import type { PgDatabase } from 'drizzle-orm/pg-core';
import type { PostgresJsQueryResultHKT } from 'drizzle-orm/postgres-js';
import type { CoreSchema } from '../../core/db/client.js';
import { type FileRow, files, users } from '../../core/db/schema.js';
import {
  type JourneyCaseExamRow,
  type JourneyCaseStageRow,
  type JourneyCaseTaskRow,
  journeyCaseExamFiles,
  journeyCaseExams,
  journeyCaseStages,
  journeyCaseTaskFiles,
  journeyCaseTasks,
} from './schema.js';

/** The database handle or a transaction (both expose the query builder). */
export type DbLike = PgDatabase<PostgresJsQueryResultHKT, CoreSchema, ExtractTablesWithRelations<CoreSchema>>;

export interface CaseContent {
  stages: JourneyCaseStageRow[];
  tasks: JourneyCaseTaskRow[];
  exams: JourneyCaseExamRow[];
}

export interface AttachedFile {
  file: FileRow;
  attachedAt: Date;
}

export interface UserRef {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: string;
  status: string;
  jobTitle: string | null;
  avatarFileId: string | null;
}

function emptyContent(): CaseContent {
  return { stages: [], tasks: [], exams: [] };
}

/** Stages, tasks and exams of several cases (3 queries), each list sorted by order. */
export async function loadContent(db: DbLike, tenantId: string, caseIds: string[]): Promise<Map<string, CaseContent>> {
  const out = new Map<string, CaseContent>();
  const ids = [...new Set(caseIds)];
  for (const id of ids) out.set(id, emptyContent());
  if (ids.length === 0) return out;
  const [stages, tasks, exams] = await Promise.all([
    db
      .select()
      .from(journeyCaseStages)
      .where(and(eq(journeyCaseStages.tenantId, tenantId), inArray(journeyCaseStages.caseId, ids)))
      .orderBy(asc(journeyCaseStages.order), asc(journeyCaseStages.createdAt)),
    db
      .select()
      .from(journeyCaseTasks)
      .where(and(eq(journeyCaseTasks.tenantId, tenantId), inArray(journeyCaseTasks.caseId, ids)))
      .orderBy(asc(journeyCaseTasks.phase), asc(journeyCaseTasks.order), asc(journeyCaseTasks.createdAt)),
    db
      .select()
      .from(journeyCaseExams)
      .where(and(eq(journeyCaseExams.tenantId, tenantId), inArray(journeyCaseExams.caseId, ids)))
      .orderBy(asc(journeyCaseExams.order), asc(journeyCaseExams.createdAt)),
  ]);
  for (const s of stages) out.get(s.caseId)?.stages.push(s);
  for (const t of tasks) out.get(t.caseId)?.tasks.push(t);
  for (const e of exams) out.get(e.caseId)?.exams.push(e);
  return out;
}

export async function loadCaseContent(db: DbLike, tenantId: string, caseId: string): Promise<CaseContent> {
  return (await loadContent(db, tenantId, [caseId])).get(caseId) ?? emptyContent();
}

/** Files attached to exams (newest first). */
export async function loadExamFiles(db: DbLike, tenantId: string, examIds: string[]): Promise<Map<string, AttachedFile[]>> {
  const out = new Map<string, AttachedFile[]>();
  if (examIds.length === 0) return out;
  const rows = await db
    .select({ examId: journeyCaseExamFiles.examId, attachedAt: journeyCaseExamFiles.createdAt, file: files })
    .from(journeyCaseExamFiles)
    .innerJoin(files, and(eq(files.id, journeyCaseExamFiles.fileId), eq(files.tenantId, tenantId)))
    .where(and(eq(journeyCaseExamFiles.tenantId, tenantId), inArray(journeyCaseExamFiles.examId, [...new Set(examIds)])))
    .orderBy(desc(journeyCaseExamFiles.createdAt));
  for (const r of rows) {
    const list = out.get(r.examId) ?? [];
    list.push({ file: r.file, attachedAt: r.attachedAt });
    out.set(r.examId, list);
  }
  return out;
}

/** Files attached to tasks (newest first). */
export async function loadTaskFiles(db: DbLike, tenantId: string, taskIds: string[]): Promise<Map<string, AttachedFile[]>> {
  const out = new Map<string, AttachedFile[]>();
  if (taskIds.length === 0) return out;
  const rows = await db
    .select({ taskId: journeyCaseTaskFiles.taskId, attachedAt: journeyCaseTaskFiles.createdAt, file: files })
    .from(journeyCaseTaskFiles)
    .innerJoin(files, and(eq(files.id, journeyCaseTaskFiles.fileId), eq(files.tenantId, tenantId)))
    .where(and(eq(journeyCaseTaskFiles.tenantId, tenantId), inArray(journeyCaseTaskFiles.taskId, [...new Set(taskIds)])))
    .orderBy(desc(journeyCaseTaskFiles.createdAt));
  for (const r of rows) {
    const list = out.get(r.taskId) ?? [];
    list.push({ file: r.file, attachedAt: r.attachedAt });
    out.set(r.taskId, list);
  }
  return out;
}

/** Users of the tenant by id (any role/status). */
export async function loadUsers(db: DbLike, tenantId: string, ids: (string | null | undefined)[]): Promise<Map<string, UserRef>> {
  const wanted = [...new Set(ids.filter((v): v is string => Boolean(v)))];
  const out = new Map<string, UserRef>();
  if (wanted.length === 0) return out;
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      phone: users.phone,
      role: users.role,
      status: users.status,
      jobTitle: users.jobTitle,
      avatarFileId: users.avatarFileId,
    })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), inArray(users.id, wanted)));
  for (const r of rows) out.set(r.id, r);
  return out;
}

/** LIKE pattern with escaped wildcards. */
export function likePattern(value: string): string {
  return `%${value.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
}
