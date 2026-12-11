import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { releaseDevicePush, resetDevicePushSync, syncDevicePush } from './pushDevice';

const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/device-1';

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function installPush(subscription: { endpoint: string; unsubscribe: () => Promise<boolean>; toJSON: () => unknown } | null) {
  const registration = { pushManager: { getSubscription: vi.fn(async () => subscription) } };
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { getRegistration: vi.fn(async () => registration), controller: null },
  });
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('Notification', { permission: 'granted' });
  return registration;
}

function fakeSubscription() {
  return {
    endpoint: ENDPOINT,
    unsubscribe: vi.fn(async () => true),
    toJSON: () => ({ endpoint: ENDPOINT, keys: { p256dh: 'p256', auth: 'auth' } }),
  };
}

describe('device push (session-bound subscriptions)', () => {
  let calls: { method: string; path: string; body: unknown }[];

  beforeEach(() => {
    calls = [];
    resetDevicePushSync();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), 'http://localhost');
        calls.push({ method: init?.method ?? 'GET', path: url.pathname, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        return json(200, { ok: true });
      }),
    );
  });

  afterEach(() => {
    Reflect.deleteProperty(navigator, 'serviceWorker');
  });

  it('logout: removes the subscription on the server and unsubscribes the browser', async () => {
    const subscription = fakeSubscription();
    installPush(subscription);
    await releaseDevicePush();
    expect(calls).toEqual([{ method: 'DELETE', path: '/api/push/subscriptions', body: { endpoint: ENDPOINT } }]);
    expect(subscription.unsubscribe).toHaveBeenCalledOnce();
  });

  it('logout: still unsubscribes the browser when the server call fails (offline)', async () => {
    const subscription = fakeSubscription();
    installPush(subscription);
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    await expect(releaseDevicePush()).resolves.toBeUndefined();
    expect(subscription.unsubscribe).toHaveBeenCalledOnce();
  });

  it('logout: does nothing without a subscription or service worker', async () => {
    installPush(null);
    await releaseDevicePush();
    Reflect.deleteProperty(navigator, 'serviceWorker');
    await releaseDevicePush();
    expect(calls).toEqual([]);
  });

  it('app start: re-binds an existing granted subscription once per user and endpoint', async () => {
    installPush(fakeSubscription());
    await syncDevicePush('user-1');
    await syncDevicePush('user-1');
    expect(calls).toEqual([
      { method: 'POST', path: '/api/push/subscriptions', body: { endpoint: ENDPOINT, keys: { p256dh: 'p256', auth: 'auth' } } },
    ]);
    await syncDevicePush('user-2');
    expect(calls).toHaveLength(2);
  });

  it('app start: never subscribes or prompts when permission was not granted', async () => {
    installPush(fakeSubscription());
    vi.stubGlobal('Notification', { permission: 'default' });
    await syncDevicePush('user-1');
    expect(calls).toEqual([]);
  });
});
