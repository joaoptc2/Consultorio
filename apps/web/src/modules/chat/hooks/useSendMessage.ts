/**
 * Optimistic send pipeline: the message appears immediately (pending store), attachments are
 * uploaded (`POST /api/files`, purpose `chat.attachment`), then the message is posted with a
 * `clientId` (idempotent: a retry never duplicates it). Failures stay on screen with “Tentar de novo”.
 */
import { CHAT_ATTACHMENT_PURPOSE, type ChatMessage } from '@jornada/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { api, errorMessage, uploadFile } from '@/core/api';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { isImageMime, newClientId } from '../lib/format';
import {
  type PendingFile,
  addPendingMessage,
  getPendingMessage,
  removePendingMessage,
  updatePendingMessage,
} from '../lib/pending';
import { invalidateStaffCounters, putMessage } from './cache';
import type { ThreadSource } from './queries';

/** In-flight sends (a double click on “retry” must not run the pipeline twice). */
const running = new Set<string>();

function createPreview(file: File): string | null {
  if (!isImageMime(file.type) || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
  try {
    return URL.createObjectURL(file);
  } catch {
    return null;
  }
}

export function useSendMessage(source: ThreadSource | null) {
  const queryClient = useQueryClient();
  const t = useT();
  const { user } = useAuth();

  const run = useCallback(
    async (clientId: string) => {
      if (!source) return;
      const { threadKey } = source;
      const runKey = `${threadKey}:${clientId}`;
      if (running.has(runKey)) return;
      running.add(runKey);
      updatePendingMessage(threadKey, clientId, (m) => ({ ...m, status: 'sending', error: undefined }));
      try {
        const pending = getPendingMessage(threadKey, clientId);
        if (!pending) return;
        const fileIds: string[] = [];
        for (const file of pending.files) {
          if (file.uploadedId) {
            fileIds.push(file.uploadedId);
            continue;
          }
          const dto = await uploadFile(file.file, {
            purpose: CHAT_ATTACHMENT_PURPOSE,
            patientId: source.patientId,
            onProgress: ({ percent }) =>
              updatePendingMessage(threadKey, clientId, (m) => ({
                ...m,
                files: m.files.map((f) => (f.localId === file.localId ? { ...f, progress: Math.min(99, percent) } : f)),
              })),
          });
          fileIds.push(dto.id);
          updatePendingMessage(threadKey, clientId, (m) => ({
            ...m,
            files: m.files.map((f) => (f.localId === file.localId ? { ...f, uploadedId: dto.id, progress: 100 } : f)),
          }));
        }
        const message = await api.post<ChatMessage>(source.sendPath, {
          body: pending.body,
          ...(fileIds.length > 0 ? { fileIds } : {}),
          clientId,
          ...(pending.via === 'app' && source.viewer === 'staff' ? { via: 'app' } : {}),
        });
        putMessage(queryClient, source.messagesKey, message);
        removePendingMessage(threadKey, clientId);
        if (source.viewer === 'staff') invalidateStaffCounters(queryClient);
      } catch (error) {
        updatePendingMessage(threadKey, clientId, (m) => ({ ...m, status: 'failed', error: errorMessage(error, t('chat.send.error')) }));
      } finally {
        running.delete(runKey);
      }
    },
    [queryClient, source, t],
  );

  /**
   * Queues a message (text and/or files) and starts sending it. Returns its client id.
   * `options.via = 'app'` (staff): keep the reply in the app even in a WhatsApp conversation.
   */
  const send = useCallback(
    (body: string, files: File[] = [], options: { via?: 'auto' | 'app' } = {}): string | null => {
      if (!source) return null;
      const clientId = newClientId();
      const pendingFiles: PendingFile[] = files.map((file, index) => ({
        localId: `${clientId}-${index}`,
        file,
        name: file.name || t('chat.attachment.unnamed'),
        mime: file.type,
        size: file.size,
        previewUrl: createPreview(file),
        progress: 0,
      }));
      addPendingMessage(source.threadKey, {
        clientId,
        body: body.trim(),
        files: pendingFiles,
        createdAt: new Date().toISOString(),
        status: 'sending',
        ...(options.via === 'app' ? { via: 'app' as const } : {}),
      });
      void run(clientId);
      return clientId;
    },
    [run, source, t],
  );

  const discard = useCallback(
    (clientId: string) => {
      if (source) removePendingMessage(source.threadKey, clientId);
    },
    [source],
  );

  return { send, retry: run, discard, userId: user?.id ?? null };
}
