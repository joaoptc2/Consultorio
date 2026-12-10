/**
 * Optimistic (not yet confirmed) messages, per thread. Kept outside the query cache so a refetch of
 * the messages query never drops a message that is still uploading or failed; the timeline hides a
 * pending message as soon as the server copy (same `clientId`) is in the cache.
 */
import { useSyncExternalStore } from 'react';
import type { PendingFileView, PendingMessageView } from './messages';

export interface PendingFile extends PendingFileView {
  file: File;
  /** Server file id once uploaded (kept across retries). */
  uploadedId?: string;
}

export interface PendingMessage extends Omit<PendingMessageView, 'files'> {
  files: PendingFile[];
}

type Listener = () => void;

const threads = new Map<string, PendingMessage[]>();
const listeners = new Set<Listener>();
const EMPTY: PendingMessage[] = [];

function emit() {
  for (const l of listeners) l();
}

function subscribe(listener: Listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getPendingMessages(threadKey: string): PendingMessage[] {
  return threads.get(threadKey) ?? EMPTY;
}

export function getPendingMessage(threadKey: string, clientId: string): PendingMessage | undefined {
  return getPendingMessages(threadKey).find((m) => m.clientId === clientId);
}

export function addPendingMessage(threadKey: string, message: PendingMessage): void {
  threads.set(threadKey, [...getPendingMessages(threadKey), message]);
  emit();
}

export function updatePendingMessage(threadKey: string, clientId: string, patch: (m: PendingMessage) => PendingMessage): void {
  const list = threads.get(threadKey);
  if (!list?.some((m) => m.clientId === clientId)) return;
  threads.set(
    threadKey,
    list.map((m) => (m.clientId === clientId ? patch(m) : m)),
  );
  emit();
}

function revoke(message: PendingMessage) {
  for (const f of message.files) {
    if (f.previewUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(f.previewUrl);
  }
}

/** Removes a pending message. Image previews are revoked unless `keepPreviews` (still on screen). */
export function removePendingMessage(threadKey: string, clientId: string, { keepPreviews = false } = {}): void {
  const list = threads.get(threadKey);
  const message = list?.find((m) => m.clientId === clientId);
  if (!list || !message) return;
  if (!keepPreviews) revoke(message);
  const next = list.filter((m) => m.clientId !== clientId);
  if (next.length) threads.set(threadKey, next);
  else threads.delete(threadKey);
  emit();
}

/** Test helper / logout: forget everything. */
export function clearPendingMessages(): void {
  for (const list of threads.values()) list.forEach(revoke);
  threads.clear();
  emit();
}

/** Pending messages of a thread (re-renders on change). */
export function usePendingMessages(threadKey: string): PendingMessage[] {
  return useSyncExternalStore(
    subscribe,
    () => getPendingMessages(threadKey),
    () => EMPTY,
  );
}
