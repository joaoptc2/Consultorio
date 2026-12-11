import { and, eq, inArray } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { NOTIFICATION_SOCKET_EVENT, type NotificationDto, type Role, notificationCopyKey } from '@jornada/shared';
import type { Db } from '../db/client.js';
import { type NotificationRow, notifications, users } from '../db/schema.js';
import type { Realtime } from '../realtime/types.js';
import { fillTemplate, loadTenantTheme } from '../tenancy/theme.js';
import type { PushSender } from './push.js';

export interface NotifyInput {
  tenantId: string;
  /** Explicit recipients (must belong to the tenant). */
  userIds?: string[];
  /** Every active user of the tenant with one of these roles. */
  roles?: Role[];
  /** Machine type, prefixed by module: `chat.message`, `journey.exam.submitted`, ... */
  type: string;
  title: string;
  body: string;
  /** In-app path opened on click (e.g. `/mensagens`, `/painel/pacientes/<id>`). */
  url?: string;
  data?: Record<string, unknown>;
  /** Send Web Push too (default true). */
  push?: boolean;
  /** Push notification tag (collapses notifications with the same tag on the device). */
  tag?: string;
  /** Users to skip (e.g. the author of a message). */
  excludeUserIds?: string[];
  /**
   * Placeholders of this notification for a clinic override of its texts (WL-7):
   * `theme.copy['notify.<type>.title' | 'notify.<type>.body']` replace `title`/`body` when set, filled
   * with these values plus `{clinic}` (brand name). Keys are listed in `NOTIFICATION_COPY` (shared).
   */
  vars?: Record<string, string>;
}

export interface NotifyResult {
  userIds: string[];
  notifications: NotificationDto[];
}

export interface Notifier {
  /** Inserts `notifications` rows, emits `notification:new` on each user's socket room and sends push. */
  notify(input: NotifyInput): Promise<NotifyResult>;
}

export function notificationToDto(row: NotificationRow): NotificationDto {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    url: row.url,
    data: row.data ?? {},
    readAt: row.readAt ? row.readAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export class DefaultNotifier implements Notifier {
  constructor(
    private readonly db: Db,
    private readonly realtime: Realtime,
    private readonly push: PushSender,
    private readonly logger: FastifyBaseLogger,
  ) {}

  async notify(original: NotifyInput): Promise<NotifyResult> {
    const recipients = await this.resolveRecipients(original);
    if (recipients.length === 0) return { userIds: [], notifications: [] };
    const input = await this.withClinicCopy(original);

    const rows = await this.db
      .insert(notifications)
      .values(
        recipients.map((userId) => ({
          tenantId: input.tenantId,
          userId,
          type: input.type,
          title: input.title.slice(0, 200),
          body: input.body.slice(0, 1000),
          url: input.url ?? null,
          data: input.data ?? {},
        })),
      )
      .returning();

    const dtos = rows.map(notificationToDto);
    for (const row of rows) {
      this.realtime.toUser(input.tenantId, row.userId, NOTIFICATION_SOCKET_EVENT, notificationToDto(row));
    }

    if (input.push !== false) {
      try {
        await this.push.sendToUsers(input.tenantId, recipients, {
          title: input.title,
          body: input.body,
          ...(input.url ? { url: input.url } : {}),
          ...(input.tag ? { tag: input.tag } : {}),
          data: { type: input.type, ...(input.data ?? {}) },
        });
      } catch (err) {
        this.logger.error({ err, type: input.type }, 'push delivery failed');
      }
    }
    return { userIds: recipients, notifications: dtos };
  }

  /** Applies the clinic's text overrides for this notification type (`theme.copy`), if any. */
  private async withClinicCopy(input: NotifyInput): Promise<NotifyInput> {
    try {
      const theme = await loadTenantTheme(this.db, input.tenantId);
      const title = theme.copy[notificationCopyKey(input.type, 'title')];
      const body = theme.copy[notificationCopyKey(input.type, 'body')];
      if (title === undefined && body === undefined) return input;
      const vars = { clinic: theme.brand.name, ...(input.vars ?? {}) };
      return {
        ...input,
        title: title?.trim() ? fillTemplate(title, vars) : input.title,
        body: body?.trim() ? fillTemplate(body, vars) : input.body,
      };
    } catch (err) {
      this.logger.warn({ err, type: input.type }, 'notification copy override skipped');
      return input;
    }
  }

  private async resolveRecipients(input: NotifyInput): Promise<string[]> {
    const ids = new Set<string>();
    if (input.userIds && input.userIds.length > 0) {
      const rows = await this.db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.tenantId, input.tenantId), inArray(users.id, [...new Set(input.userIds)]), eq(users.status, 'active')));
      rows.forEach((r) => ids.add(r.id));
    }
    if (input.roles && input.roles.length > 0) {
      const rows = await this.db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.tenantId, input.tenantId), inArray(users.role, input.roles), eq(users.status, 'active')));
      rows.forEach((r) => ids.add(r.id));
    }
    for (const ex of input.excludeUserIds ?? []) ids.delete(ex);
    return [...ids];
  }
}
