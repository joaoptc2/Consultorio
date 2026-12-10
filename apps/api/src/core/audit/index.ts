import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import type { Db } from '../db/client.js';
import { auditLogs } from '../db/schema.js';

export type AuditActorType = 'user' | 'platform_admin' | 'system' | 'anonymous';

export interface AuditEntry {
  tenantId: string | null;
  actorType: AuditActorType;
  actorId?: string | null;
  /** Dot-separated verb, e.g. `auth.login`, `patient.view`, `journey.exam.review`. */
  action: string;
  entity?: string | null;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
  ip?: string | null;
}

export interface Audit {
  /** Persists an audit entry. Never throws (failures are logged). */
  log(entry: AuditEntry): Promise<void>;
}

export class DbAudit implements Audit {
  constructor(private readonly db: Db, private readonly logger: FastifyBaseLogger) {}

  async log(entry: AuditEntry): Promise<void> {
    try {
      await this.db.insert(auditLogs).values({
        tenantId: entry.tenantId,
        actorType: entry.actorType,
        actorId: entry.actorId ?? null,
        action: entry.action,
        entity: entry.entity ?? null,
        entityId: entry.entityId ?? null,
        metadata: entry.metadata ?? {},
        ip: entry.ip ?? null,
      });
    } catch (err) {
      this.logger.error({ err, action: entry.action }, 'failed to write audit log');
    }
  }
}

/**
 * Actor fields from the request (tenant, logged user or platform admin, IP):
 * `await ctx.audit.log({ ...auditActor(request), action: 'patient.view', entity: 'user', entityId })`.
 */
export function auditActor(request: FastifyRequest): Pick<AuditEntry, 'tenantId' | 'actorType' | 'actorId' | 'ip'> {
  const user = request.userOrNull;
  if (user) return { tenantId: user.tenantId, actorType: 'user', actorId: user.id, ip: request.ip };
  const admin = request.platformAdmin;
  if (admin) return { tenantId: request.tenantOrNull?.id ?? null, actorType: 'platform_admin', actorId: admin.id, ip: request.ip };
  return { tenantId: request.tenantOrNull?.id ?? null, actorType: 'anonymous', actorId: null, ip: request.ip };
}
