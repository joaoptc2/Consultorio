import { EventEmitter } from 'node:events';
import type { AddressInfo } from 'node:net';
import { type Socket as ClientSocket, io } from 'socket.io-client';
import type { Socket } from 'socket.io';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_SOCKET_EVENTS, type ChatMessageEvent, type ChatTypingEvent, type Role } from '@jornada/shared';
import { rooms } from '../../core/realtime/types.js';
import { type TestApp, type TestUser, buildTestApp } from '../../test/helpers.js';
import { chatModule } from './index.js';
import { BASE, type ChatWorld, chatWorld, startConversation } from './test-utils.js';

/** Minimal stand-in for a server-side socket: the module only listens to events on it. */
class FakeSocket extends EventEmitter {
  data: Record<string, unknown> = {};
  join(): void {}
}

const SETTLE_MS = 150;
const settle = () => new Promise((r) => setTimeout(r, SETTLE_MS));

describe('chat — realtime typing relay', () => {
  let t: TestApp;
  let w: ChatWorld;
  beforeAll(async () => {
    t = await buildTestApp({ modules: [chatModule] });
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    w = await chatWorld(t);
  });

  function connect(user: TestUser): FakeSocket {
    const socket = new FakeSocket();
    for (const handler of t.realtime.handlers) {
      void handler(socket as unknown as Socket, { id: user.id, tenantId: user.tenantId, role: user.role as Role, name: user.name });
    }
    return socket;
  }

  function typingTo(room: string): ChatTypingEvent[] {
    return t.realtime.to(room, CHAT_SOCKET_EVENTS.typing).map((e) => e.payload as ChatTypingEvent);
  }

  it('relays the patient typing to the staff room (own conversation only)', async () => {
    const { conversationId } = await startConversation(t, w.patient);
    const other = await startConversation(t, w.otherPatient);
    t.realtime.reset();
    const socket = connect(w.patient);
    // A conversationId sent by the patient is ignored: the relay always targets their own conversation.
    socket.emit(CHAT_SOCKET_EVENTS.typing, { conversationId: other.conversationId, typing: true });
    await vi.waitFor(() => expect(typingTo(rooms.staff(w.tenant.id))).toHaveLength(1));
    expect(typingTo(rooms.staff(w.tenant.id))[0]).toEqual({ conversationId, from: 'patient', userId: w.patient.id, name: 'Mariana', typing: true });
    expect(typingTo(rooms.user(w.tenant.id, w.otherPatient.id))).toHaveLength(0);
  });

  it('relays the staff typing to the patient (anonymous) and to colleagues (named)', async () => {
    const { conversationId } = await startConversation(t, w.patient);
    t.realtime.reset();
    connect(w.staff).emit(CHAT_SOCKET_EVENTS.typing, { conversationId, typing: true });
    await vi.waitFor(() => expect(typingTo(rooms.user(w.tenant.id, w.patient.id))).toHaveLength(1));
    expect(typingTo(rooms.user(w.tenant.id, w.patient.id))[0]).toEqual({ conversationId, from: 'staff', userId: null, name: null, typing: true });
    expect(typingTo(rooms.staff(w.tenant.id))).toEqual([{ conversationId, from: 'staff', userId: w.staff.id, name: 'Ana', typing: true }]);

    t.realtime.reset();
    connect(w.doctor).emit(CHAT_SOCKET_EVENTS.typing, { conversationId, typing: true });
    await vi.waitFor(() => expect(typingTo(rooms.staff(w.tenant.id))).toHaveLength(1));
    expect(typingTo(rooms.staff(w.tenant.id))[0]).toMatchObject({ userId: w.doctor.id, name: 'Dr. Samir' });
  });

  it('throttles repeated "typing: true" but always relays "typing: false"', async () => {
    const { conversationId } = await startConversation(t, w.patient);
    t.realtime.reset();
    const socket = connect(w.staff);
    socket.emit(CHAT_SOCKET_EVENTS.typing, { conversationId, typing: true });
    await vi.waitFor(() => expect(typingTo(rooms.user(w.tenant.id, w.patient.id))).toHaveLength(1));
    socket.emit(CHAT_SOCKET_EVENTS.typing, { conversationId, typing: true });
    await settle();
    expect(typingTo(rooms.user(w.tenant.id, w.patient.id))).toHaveLength(1);
    socket.emit(CHAT_SOCKET_EVENTS.typing, { conversationId, typing: false });
    await vi.waitFor(() => expect(typingTo(rooms.user(w.tenant.id, w.patient.id))).toHaveLength(2));
    socket.emit(CHAT_SOCKET_EVENTS.typing, { conversationId, typing: true });
    await vi.waitFor(() => expect(typingTo(rooms.user(w.tenant.id, w.patient.id))).toHaveLength(3));
    expect(typingTo(rooms.user(w.tenant.id, w.patient.id)).map((e) => e.typing)).toEqual([true, false, true]);
  });

  it('ignores invalid payloads, unknown or foreign conversations and disabled modules', async () => {
    const { conversationId } = await startConversation(t, w.patient);
    const foreign = await chatWorld(t);
    const foreignConv = await startConversation(t, foreign.patient);
    t.realtime.reset();

    const staff = connect(w.staff);
    staff.emit(CHAT_SOCKET_EVENTS.typing, { conversationId: foreignConv.conversationId, typing: true });
    staff.emit(CHAT_SOCKET_EVENTS.typing, { conversationId: crypto.randomUUID(), typing: true });
    staff.emit(CHAT_SOCKET_EVENTS.typing, { typing: true });
    staff.emit(CHAT_SOCKET_EVENTS.typing, { conversationId, typing: 'yes' });
    staff.emit(CHAT_SOCKET_EVENTS.typing, { conversationId: 'not-a-uuid', typing: true });
    staff.emit(CHAT_SOCKET_EVENTS.typing, null);
    // A patient without a conversation has nobody to notify.
    connect(w.otherPatient).emit(CHAT_SOCKET_EVENTS.typing, { typing: true });
    await settle();
    expect(t.realtime.emitted.filter((e) => e.event === CHAT_SOCKET_EVENTS.typing)).toHaveLength(0);

    await t.factory.disableModule(w.tenant.id, 'chat');
    connect(w.patient).emit(CHAT_SOCKET_EVENTS.typing, { typing: true });
    connect(w.admin).emit(CHAT_SOCKET_EVENTS.typing, { conversationId, typing: true });
    await settle();
    expect(t.realtime.emitted.filter((e) => e.event === CHAT_SOCKET_EVENTS.typing)).toHaveLength(0);
  });
});

describe('chat — realtime over a real Socket.IO connection', () => {
  let t: TestApp;
  let url: string;
  const clients: ClientSocket[] = [];
  beforeAll(async () => {
    t = await buildTestApp({ modules: [chatModule] });
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    url = `http://127.0.0.1:${(t.app.server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    for (const c of clients) c.disconnect();
    await t.close();
  });

  async function connectClient(user: TestUser): Promise<ClientSocket> {
    const headers = await t.login(user);
    const client = io(url, {
      path: '/socket.io',
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      extraHeaders: { cookie: headers.cookie!, host: headers.host! },
    });
    clients.push(client);
    await new Promise<void>((resolve, reject) => {
      client.once('connect', () => resolve());
      client.once('connect_error', (err) => reject(err));
    });
    return client;
  }

  /** Next `event` received by the client (optionally the first one matching `where`). */
  function next<T>(client: ClientSocket, event: string, where: (payload: T) => boolean = () => true): Promise<T> {
    return new Promise((resolve) => {
      const listener = (payload: T) => {
        if (!where(payload)) return;
        client.off(event, listener);
        resolve(payload);
      };
      client.on(event, listener);
    });
  }

  it('delivers chat:message to the staff room and typing to the patient, scoped to the tenant', async () => {
    const w = await chatWorld(t);
    const foreign = await chatWorld(t);
    const staff = await connectClient(w.staff);
    const patient = await connectClient(w.patient);
    const foreignStaff = await connectClient(foreign.staff);
    const leaked: unknown[] = [];
    foreignStaff.on(CHAT_SOCKET_EVENTS.message, (p: unknown) => leaked.push(p));

    const staffGotMessage = next<ChatMessageEvent>(staff, CHAT_SOCKET_EVENTS.message);
    const patientGotMessage = next<ChatMessageEvent>(patient, CHAT_SOCKET_EVENTS.message);
    const sent = await t.app.inject({ method: 'POST', url: `${BASE}/me/messages`, headers: await t.login(w.patient), payload: { body: 'Olá pelo socket!' } });
    expect(sent.statusCode).toBe(201);
    const toStaff = await staffGotMessage;
    expect(toStaff.message.body).toBe('Olá pelo socket!');
    expect(toStaff.conversation).toMatchObject({ patient: { id: w.patient.id }, awaitingReply: true });
    const toPatient = await patientGotMessage;
    expect(toPatient.message.id).toBe(toStaff.message.id);
    expect(toPatient.conversation).toBeUndefined();

    const patientGotTyping = next<ChatTypingEvent>(patient, CHAT_SOCKET_EVENTS.typing);
    staff.emit(CHAT_SOCKET_EVENTS.typing, { conversationId: toStaff.conversationId, typing: true });
    expect(await patientGotTyping).toEqual({ conversationId: toStaff.conversationId, from: 'staff', userId: null, name: null, typing: true });

    // (the staff room also echoes Ana's own typing above; wait for the patient's)
    const staffGotTyping = next<ChatTypingEvent>(staff, CHAT_SOCKET_EVENTS.typing, (p) => p.from === 'patient');
    patient.emit(CHAT_SOCKET_EVENTS.typing, { typing: true });
    expect(await staffGotTyping).toEqual({ conversationId: toStaff.conversationId, from: 'patient', userId: w.patient.id, name: 'Mariana', typing: true });

    await settle();
    expect(leaked).toHaveLength(0);
  });
});
