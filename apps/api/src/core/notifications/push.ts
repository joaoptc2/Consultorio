import type { PushMessage } from '@jornada/shared';

/**
 * Sends Web Push to every subscription of the given users. The real implementation (web-push +
 * VAPID, `push_subscriptions` table, pruning of expired endpoints) is provided by core-api-b;
 * until then the app uses NoopPushSender. Implementations must never throw for delivery failures.
 */
export interface PushSender {
  /** VAPID public key exposed in the bootstrap (null when push is not configured). */
  readonly publicKey: string | null;
  sendToUsers(tenantId: string, userIds: string[], message: PushMessage): Promise<void>;
}

export class NoopPushSender implements PushSender {
  constructor(readonly publicKey: string | null = null) {}
  async sendToUsers(): Promise<void> {}
}

export interface SentPush {
  tenantId: string;
  userIds: string[];
  message: PushMessage;
}

/** Test double: records every push. */
export class FakePushSender implements PushSender {
  readonly sent: SentPush[] = [];
  constructor(readonly publicKey: string | null = 'test-vapid-public-key') {}
  async sendToUsers(tenantId: string, userIds: string[], message: PushMessage): Promise<void> {
    this.sent.push({ tenantId, userIds: [...userIds], message });
  }
  /** Pushes received by one user. */
  forUser(userId: string): SentPush[] {
    return this.sent.filter((p) => p.userIds.includes(userId));
  }
  reset(): void {
    this.sent.length = 0;
  }
}
