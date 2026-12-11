import { and, eq } from 'drizzle-orm';
import type { AgendaAppointmentDto, AgendaGoogleCalendarListResponse, AgendaGoogleStatusDto } from '@jornada/shared';
import { AGENDA_SOCKET_EVENTS } from '@jornada/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { decrypt, sha256 } from '../../core/crypto/index.js';
import { auditLogs, notifications } from '../../core/db/schema.js';
import type { DomainEvents } from '../../core/events/types.js';
import { rooms } from '../../core/realtime/types.js';
import { type TestApp, type TestUser, buildTestApp, uniq } from '../../test/helpers.js';
import { FakeGoogleCalendarGateway } from './google/fake-gateway.js';
import { GoogleApiError } from './google/gateway.js';
import { GOOGLE_PROP_APPOINTMENT, GOOGLE_PROP_TENANT, type buildEventInput } from './google/mapping.js';
import { signOAuthState, verifyOAuthState } from './google/state.js';
import { AGENDA_JOBS, pushBackoffMs } from './google/sync.js';
import { agendaAppointments, agendaCalendarLinks, agendaExternalEvents, agendaGoogleConnections, agendaOauthStates } from './schema.js';
import { type AgendaWorld, BASE, agendaWorld, at, buildGoogleTestApp, consultBody, createAppointment, iso, privacySettings } from './test-utils.js';

const CAL = 'clinica@exemplo.test';
const PUBLIC = `${BASE}/public/google`;
const PLATFORM_HOST = 'app.plataforma.test';

const fake = new FakeGoogleCalendarGateway();
let t: TestApp;
beforeAll(async () => {
  // Every connect goes through the public callback (30/min per IP): this file runs many flows.
  t = await buildGoogleTestApp(fake, { rateLimit: false });
});
afterAll(async () => {
  await t.close();
});
beforeEach(() => {
  fake.reset();
});

// ------------------------------------------------------------------------------------------ helpers

function stateOf(url: string): string {
  return new URL(url).searchParams.get('state')!;
}

/** Session (login headers) that started each flow: the finish step must come from it (SEC-9). */
const sessionOfState = new Map<string, Record<string, string>>();

async function startConnect(user: TestUser): Promise<string> {
  const headers = await t.login(user);
  const res = await t.app.inject({ method: 'POST', url: `${BASE}/google/connect`, headers });
  expect(res.statusCode, res.body).toBe(200);
  const state = stateOf(res.json().url as string);
  sessionOfState.set(state, headers);
  return state;
}

/** POST /google/finish as the settings page does after `?google=finish&code&state`. */
function finish(headers: Record<string, string>, code: string, state: string) {
  return t.app.inject({ method: 'POST', url: `${BASE}/google/finish`, headers, payload: { code, state } });
}

/**
 * Google redirecting the browser to the callback. When the callback hands the flow back to the
 * clinic app (`google=finish`), the page's POST /google/finish is replayed with the session that
 * started the flow, and the response's `location` is what the page ends up showing
 * (`google=connected` / `google=error&reason=…`).
 */
async function callback(query: Record<string, string>) {
  const res = await t.app.inject({ method: 'GET', url: `${PUBLIC}/callback?${new URLSearchParams(query).toString()}`, headers: { host: PLATFORM_HOST } });
  const location = res.statusCode === 302 ? new URL(res.headers.location as string) : null;
  const headers = query.state ? sessionOfState.get(query.state) : undefined;
  if (!location || location.searchParams.get('google') !== 'finish' || !headers) return res;
  expect(location.searchParams.get('code')).toBe(query.code);
  const done = await finish(headers, location.searchParams.get('code')!, location.searchParams.get('state')!);
  expect(done.statusCode, done.body).toBe(200);
  const body = done.json() as { result: string; reason: string | null };
  const page = `${location.origin}${location.pathname}?google=${body.result}${body.reason ? `&reason=${body.reason}` : ''}`;
  return Object.assign(res, { headers: { ...res.headers, location: page } });
}

/** Full OAuth round trip for `user`; returns the connection id. */
async function connect(user: TestUser, code = `ok-${uniq('code')}`): Promise<string> {
  const state = await startConnect(user);
  const res = await callback({ code, state });
  expect(res.statusCode, res.body).toBe(302);
  expect(new URL(res.headers.location as string).searchParams.get('google')).toBe('connected');
  const [conn] = await t.db
    .select()
    .from(agendaGoogleConnections)
    .where(and(eq(agendaGoogleConnections.tenantId, user.tenantId), eq(agendaGoogleConnections.ownerUserId, user.id)));
  return conn!.id;
}

/** World whose Dr. Samir connected his Google account (primary calendar auto-linked) and everything drained. */
async function linkedWorld(opts: Parameters<typeof agendaWorld>[1] = {}) {
  const w = await agendaWorld(t, opts);
  const connectionId = await connect(w.doctor, `ok-${uniq('code')}`);
  await t.jobs.drain();
  const [link] = await t.db.select().from(agendaCalendarLinks).where(eq(agendaCalendarLinks.tenantId, w.tenant.id));
  return { ...w, connectionId, link: link! };
}

async function appointmentRow(id: string) {
  const [row] = await t.db.select().from(agendaAppointments).where(eq(agendaAppointments.id, id));
  return row!;
}

async function pull(w: AgendaWorld & { link: { id: string } }, full = false) {
  await t.jobs.send(AGENDA_JOBS.pull, { tenantId: w.tenant.id, linkId: w.link.id, ...(full ? { full: true } : {}) });
  await t.jobs.drain();
}

function captureEvents() {
  const events: DomainEvents['agenda.appointment.changed'][] = [];
  const off = t.core.events.on('agenda.appointment.changed', (e) => {
    events.push(e);
  });
  return { events, off };
}

async function googleStatus(user: TestUser): Promise<AgendaGoogleStatusDto> {
  const res = await t.app.inject({ method: 'GET', url: `${BASE}/google/status`, headers: await t.login(user) });
  expect(res.statusCode).toBe(200);
  return res.json() as AgendaGoogleStatusDto;
}

// ------------------------------------------------------------------------------------------ tests

describe('agenda — Google Calendar without configuration', () => {
  it('is a no-op: status not_configured, 503 on explicit actions, appointments never queued', async () => {
    const plain = await buildTestApp({ env: { GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', GOOGLE_OAUTH_REDIRECT_URL: '' } });
    try {
      const w = await agendaWorld(plain);
      const h = await plain.login(w.admin);
      const status = (await plain.app.inject({ method: 'GET', url: `${BASE}/google/status`, headers: h })).json() as AgendaGoogleStatusDto;
      expect(status).toMatchObject({ configured: false, webhookEnabled: false, canConnect: false, overall: 'not_configured', connections: [], links: [] });
      for (const [method, url, payload] of [
        ['POST', `${BASE}/google/connect`, undefined],
        ['POST', `${BASE}/google/sync-now`, undefined],
        ['PUT', `${BASE}/google/links`, { links: [{ professionalId: w.doctor.id, calendarId: 'x@y.z' }] }],
      ] as const) {
        const res = await plain.app.inject({ method, url, headers: h, payload });
        expect(res.statusCode, url).toBe(503);
        expect(res.json().error.code).toBe('GOOGLE_NOT_CONFIGURED');
      }
      const appt = await createAppointment(plain, w, consultBody(w, 3, '10:00'));
      expect(appt.sync.state).toBe('disabled');
      expect(plain.jobs.pending(AGENDA_JOBS.push)).toHaveLength(0);
      await plain.jobs.trigger(AGENDA_JOBS.tick);
      expect(plain.jobs.pending()).toHaveLength(0);

      const cb = await plain.app.inject({ method: 'GET', url: `${PUBLIC}/callback?code=x&state=y`, headers: { host: PLATFORM_HOST } });
      expect(cb.statusCode).toBe(400);
      expect(cb.headers['content-type']).toContain('text/html');
      expect(cb.body).toContain('não está configurado');
    } finally {
      await plain.close();
    }
  });
});

describe('agenda — Google OAuth', () => {
  it('connects a professional: signed state, encrypted tokens, primary calendar linked, sync queued', async () => {
    const w = await agendaWorld(t);
    const doctorSession = await t.login(w.doctor);
    const res = await t.app.inject({ method: 'POST', url: `${BASE}/google/connect`, headers: doctorSession });
    expect(res.statusCode).toBe(200);
    const url = res.json().url as string;
    expect(url.startsWith('https://accounts.google.test/')).toBe(true);
    const state = stateOf(url);
    sessionOfState.set(state, doctorSession);
    const claims = await verifyOAuthState(state, t.env.JWT_SECRET);
    expect(claims).toMatchObject({ tenantId: w.tenant.id, userId: w.doctor.id, returnBase: `http://${w.tenant.host}` });
    const [stored] = await t.db.select().from(agendaOauthStates).where(eq(agendaOauthStates.tenantId, w.tenant.id));
    expect(stored!.nonceHash).toBe(sha256(claims!.nonce));
    expect(stored!.expiresAt.getTime() - Date.now()).toBeGreaterThan(9 * 60_000);

    t.realtime.reset();
    const cb = await callback({ code: 'ok-samir', state, scope: 'https://www.googleapis.com/auth/calendar.events' });
    expect(cb.statusCode).toBe(302);
    expect(cb.headers.location).toBe(`http://${w.tenant.host}/painel/configuracoes/agenda?google=connected`);
    expect(cb.headers['cache-control']).toBe('no-store');
    expect(cb.headers['referrer-policy']).toBe('no-referrer');

    const [conn] = await t.db.select().from(agendaGoogleConnections).where(eq(agendaGoogleConnections.tenantId, w.tenant.id));
    expect(conn).toMatchObject({ ownerUserId: w.doctor.id, googleEmail: CAL, status: 'active' });
    expect(conn!.refreshTokenEnc).not.toContain('rt-ok-samir');
    expect(decrypt(conn!.refreshTokenEnc!, t.env.APP_ENCRYPTION_KEY)).toBe('rt-ok-samir');
    expect(decrypt(conn!.accessTokenEnc!, t.env.APP_ENCRYPTION_KEY)).toMatch(/^at-\d+$/);
    expect(await t.db.select().from(agendaOauthStates).where(eq(agendaOauthStates.tenantId, w.tenant.id))).toHaveLength(0);

    const [link] = await t.db.select().from(agendaCalendarLinks).where(eq(agendaCalendarLinks.tenantId, w.tenant.id));
    expect(link).toMatchObject({ professionalId: w.doctor.id, connectionId: conn!.id, googleCalendarId: CAL, googleCalendarName: 'Agenda da clínica', importExternal: true });
    expect(t.jobs.pending(AGENDA_JOBS.pull).map((j) => j.data)).toEqual([{ tenantId: w.tenant.id, linkId: link!.id, full: true }]);
    expect(t.jobs.pending(AGENDA_JOBS.watch)).toHaveLength(1);
    expect(t.realtime.to(rooms.staff(w.tenant.id), AGENDA_SOCKET_EVENTS.sync)).toHaveLength(1);
    const audit = await t.db.select().from(auditLogs).where(and(eq(auditLogs.tenantId, w.tenant.id), eq(auditLogs.action, 'agenda.google.connected')));
    expect(audit[0]).toMatchObject({ actorId: w.doctor.id, entityId: conn!.id });

    // The state is single-use.
    const replay = await callback({ code: 'ok-samir-2', state });
    expect(replay.statusCode).toBe(400);
    expect(replay.body).toContain('já foi usado');

    await t.jobs.drain();
    const status = await googleStatus(w.staff);
    expect(status).toMatchObject({ configured: true, webhookEnabled: true, canManage: false, canConnect: false, overall: 'synced' });
    expect(status.connections[0]).toMatchObject({ googleEmail: CAL, owner: { id: w.doctor.id, name: 'Dr. Samir Fádels' }, canManage: false });
    expect(status.links[0]).toMatchObject({ calendarId: CAL, state: 'ok', channelActive: true, professional: { id: w.doctor.id } });
    expect((await googleStatus(w.doctor)).connections[0]!.canManage).toBe(true);
    expect((await googleStatus(w.admin))).toMatchObject({ canManage: true, canConnect: true });
  });

  it('rejects tampered, expired, foreign-secret and unknown states (400 page, nothing stored)', async () => {
    const w = await agendaWorld(t);
    const state = await startConnect(w.doctor);
    const [header, payload, signature] = state.split('.') as [string, string, string];
    const tampered = `${header}.${payload}.${signature.slice(0, -2)}${signature.endsWith('AA') ? 'BB' : 'AA'}`;
    const claims = (await verifyOAuthState(state, t.env.JWT_SECRET))!;
    const expired = await signOAuthState(
      { tenantId: w.tenant.id, userId: w.doctor.id, returnBase: `http://${w.tenant.host}`, nonce: claims.nonce, sessionId: claims.sessionId },
      t.env.JWT_SECRET,
      new Date(Date.now() - 11 * 60_000),
    );
    const otherSecret = await signOAuthState({ ...claims }, 'another-secret-another-secret-another-secret');
    const unknownNonce = await signOAuthState({ ...claims, nonce: 'never-issued' }, t.env.JWT_SECRET);

    for (const [name, s, text] of [
      ['tampered', tampered, 'inválido ou expirado'],
      ['expired', expired, 'inválido ou expirado'],
      ['other secret', otherSecret, 'inválido ou expirado'],
      ['garbage', 'not-a-jwt', 'inválido ou expirado'],
      ['unknown nonce', unknownNonce, 'já foi usado'],
    ] as const) {
      const res = await callback({ code: 'ok-x', state: s });
      expect(res.statusCode, name).toBe(400);
      expect(res.headers['content-type']).toContain('text/html');
      expect(res.body, name).toContain(text);
    }
    expect(await callback({ code: 'ok-x' }).then((r) => r.statusCode)).toBe(400);
    expect(fake.callsOf('exchangeCode')).toHaveLength(0);
    expect(await t.db.select().from(agendaGoogleConnections)).toHaveLength(0);
    // The genuine state is still usable after the failed attempts.
    expect((await callback({ code: 'ok-x', state })).statusCode).toBe(302);

    // The state expires 10 minutes after it was issued.
    expect(await verifyOAuthState(state, t.env.JWT_SECRET, new Date(Date.now() + 11 * 60_000))).toBeNull();
  });

  it('redirects back with an error reason; never to a host outside the tenant', async () => {
    const w = await agendaWorld(t);
    let res = await callback({ error: 'access_denied', state: await startConnect(w.doctor) });
    expect(res.headers.location).toBe(`http://${w.tenant.host}/painel/configuracoes/agenda?google=error&reason=access_denied`);
    res = await callback({ code: 'bad-code', state: await startConnect(w.doctor) });
    expect(res.headers.location).toContain('google=error&reason=exchange_failed');

    // A state whose return base is not a domain of the tenant falls back to the tenant URL.
    const nonce = 'n-evil';
    await t.db.insert(agendaOauthStates).values({ tenantId: w.tenant.id, userId: w.doctor.id, nonceHash: sha256(nonce), expiresAt: new Date(Date.now() + 60_000) });
    const evil = await signOAuthState({ tenantId: w.tenant.id, userId: w.doctor.id, returnBase: 'https://evil.test', nonce, sessionId: 'x' }, t.env.JWT_SECRET);
    res = await callback({ code: 'ok-evil', state: evil });
    expect(res.statusCode).toBe(302);
    expect(new URL(res.headers.location as string).host).toBe(w.tenant.host);

    // A user who lost the right to connect between start and callback.
    const state = await startConnect(w.doctor);
    await t.factory.disableModule(w.tenant.id, 'agenda');
    res = await callback({ code: 'ok-late', state });
    expect(res.headers.location).toContain('reason=module_disabled');
  });

  it('a consent link opened by someone else cannot finish the flow (SEC-9)', async () => {
    const w = await agendaWorld(t);
    const state = await startConnect(w.doctor);
    // The doctor forwards the Google consent URL; the victim completes it in her own browser.
    const cb = await t.app.inject({ method: 'GET', url: `${PUBLIC}/callback?code=ok-victim&state=${state}`, headers: { host: PLATFORM_HOST } });
    expect(cb.statusCode).toBe(302);
    const page = new URL(cb.headers.location as string);
    expect(page.searchParams.get('google')).toBe('finish');
    // The callback itself never exchanges the code.
    expect(fake.callsOf('exchangeCode')).toHaveLength(0);

    // No session in the victim's browser → 401; another user of the clinic → refused.
    const anon = await t.app.inject({ method: 'POST', url: `${BASE}/google/finish`, headers: { host: w.tenant.host, 'x-requested-with': 'jornada' }, payload: { code: 'ok-victim', state } });
    expect(anon.statusCode).toBe(401);
    const other = await finish(await t.login(w.admin), 'ok-victim', state);
    expect(other.json()).toEqual({ result: 'error', reason: 'session_mismatch' });
    // Even the same user in another browser/session is refused, and the flow is closed.
    const sameUserOtherBrowser = await finish(await t.login(w.doctor), 'ok-victim', state);
    expect(sameUserOtherBrowser.json()).toEqual({ result: 'error', reason: 'session_mismatch' });
    const original = await finish(sessionOfState.get(state)!, 'ok-victim', state);
    expect(original.json()).toEqual({ result: 'error', reason: 'expired' });

    expect(fake.callsOf('exchangeCode')).toHaveLength(0);
    expect(await t.db.select().from(agendaGoogleConnections).where(eq(agendaGoogleConnections.tenantId, w.tenant.id))).toHaveLength(0);
    const audit = await t.db.select().from(auditLogs).where(and(eq(auditLogs.tenantId, w.tenant.id), eq(auditLogs.action, 'agenda.google.connect_rejected')));
    expect(audit[0]).toMatchObject({ actorId: w.admin.id, metadata: { reason: 'session_mismatch', startedBy: w.doctor.id } });

    // The browser that started it finishes normally.
    const fresh = await startConnect(w.doctor);
    const ok = await finish(sessionOfState.get(fresh)!, 'ok-doctor', fresh);
    expect(ok.json()).toEqual({ result: 'connected', reason: null });
  });

  it('only the clinic management and professionals can connect', async () => {
    const w = await agendaWorld(t);
    const staff = await t.app.inject({ method: 'POST', url: `${BASE}/google/connect`, headers: await t.login(w.staff) });
    expect(staff.statusCode).toBe(403);
    const patient = await t.app.inject({ method: 'POST', url: `${BASE}/google/connect`, headers: await t.login(w.patient) });
    expect(patient.statusCode).toBe(403);
    const anon = await t.app.inject({ method: 'POST', url: `${BASE}/google/connect`, headers: { host: w.tenant.host, 'x-requested-with': 'jornada' } });
    expect(anon.statusCode).toBe(401);
    expect((await t.app.inject({ method: 'GET', url: `${BASE}/google/status`, headers: await t.login(w.patient) })).statusCode).toBe(403);
  });
});

describe('agenda — Google push (app → Google)', () => {
  it('create → insert, edit → patch, notes only → nothing, confirm → patch, cancel → delete', async () => {
    const w = await linkedWorld();
    const sh = await t.login(w.staff);
    const appt = await createAppointment(t, w, consultBody(w, 3, '10:00', { notes: 'Paciente ansiosa (interno)' }));
    expect(appt.sync.state).toBe('pending');
    expect(t.jobs.pending(AGENDA_JOBS.push).map((j) => j.data)).toEqual([{ tenantId: w.tenant.id, appointmentId: appt.id }]);
    await t.jobs.drain();

    const [insert] = fake.callsOf('insertEvent');
    expect(insert!.calendarId).toBe(CAL);
    const input = insert!.input as ReturnType<typeof buildEventInput>;
    expect(input).toMatchObject({
      // Default privacy (SEC-6): only the type, the location name, no patient data.
      summary: 'Primeira consulta',
      location: 'Fadel Clinic',
      start: { dateTime: iso(at(3, '10:00')), timeZone: 'America/Sao_Paulo' },
      end: { dateTime: iso(at(3, '11:00')), timeZone: 'America/Sao_Paulo' },
      status: 'tentative',
      extendedProperties: { private: { [GOOGLE_PROP_TENANT]: w.tenant.id, [GOOGLE_PROP_APPOINTMENT]: appt.id } },
    });
    expect(input.description).toContain('Status: Aguardando confirmação');
    expect(input.description).toContain(`/painel/agenda?appointment=${appt.id}`);
    expect(input.description).not.toContain('ansiosa');
    expect(input.description).not.toContain('99111');

    let row = await appointmentRow(appt.id);
    const live = fake.liveEvents(CAL);
    expect(live).toHaveLength(1);
    expect(row).toMatchObject({ googleEventId: live[0]!.id, googleCalendarId: CAL, googleEtag: live[0]!.etag, syncState: 'synced', syncAttempts: 0 });
    const eventId = live[0]!.id;
    const detail = (await t.app.inject({ method: 'GET', url: `${BASE}/appointments/${appt.id}`, headers: sh })).json() as AgendaAppointmentDto;
    expect(detail.sync).toMatchObject({ state: 'synced', inGoogle: true, error: null });

    // Time change → patch of the same event.
    await t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${appt.id}`, headers: sh, payload: { startsAt: iso(at(3, '15:00')) } });
    await t.jobs.drain();
    const [patch] = fake.callsOf('patchEvent');
    expect(patch).toMatchObject({ calendarId: CAL, eventId });
    expect((patch!.input as ReturnType<typeof buildEventInput>).start.dateTime).toBe(iso(at(3, '15:00')));
    expect(fake.event(CAL, eventId)!.start!.dateTime).toBe(iso(at(3, '15:00')));

    // Internal notes only → no push at all.
    await t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${appt.id}`, headers: sh, payload: { notes: 'Outra nota' } });
    expect(t.jobs.pending(AGENDA_JOBS.push)).toHaveLength(0);
    expect((await appointmentRow(appt.id)).syncState).toBe('synced');

    // Patient confirms → the event becomes "confirmed".
    await t.app.inject({ method: 'POST', url: `${BASE}/me/appointments/${appt.id}/confirm`, headers: await t.login(w.patient) });
    await t.jobs.drain();
    expect(fake.callsOf('patchEvent')).toHaveLength(2);
    expect(fake.event(CAL, eventId)!.status).toBe('confirmed');

    // Cancel → delete.
    await t.app.inject({ method: 'POST', url: `${BASE}/appointments/${appt.id}/cancel`, headers: sh, payload: {} });
    await t.jobs.drain();
    expect(fake.callsOf('deleteEvent')).toEqual([expect.objectContaining({ calendarId: CAL, eventId })]);
    expect(fake.liveEvents(CAL)).toHaveLength(0);
    row = await appointmentRow(appt.id);
    expect(row).toMatchObject({ googleEventId: null, googleCalendarId: null, syncState: 'synced' });

    // Our own writes come back in the next pull and are ignored (etag / deleted reference).
    const cap = captureEvents();
    try {
      await pull(w);
      expect(cap.events).toHaveLength(0);
      expect(await t.db.select().from(agendaExternalEvents).where(eq(agendaExternalEvents.tenantId, w.tenant.id))).toHaveLength(0);
    } finally {
      cap.off();
    }
  });

  it('applies the privacy mode to the event title and description; professionals without calendar are not synced', async () => {
    const w = await linkedWorld({ settings: privacySettings('full') });
    const surgery = await createAppointment(t, w, {
      patientId: w.patient.id,
      professionalId: w.doctor.id,
      typeId: w.types.surgery.id,
      startsAt: iso(at(9, '07:00')),
      admissionAt: iso(at(9, '05:30')),
      locationId: w.hospital.id,
      title: 'Mastopexia com prótese',
    });
    await t.jobs.drain();
    let event = fake.liveEvents(CAL).find((e) => e.extendedProperties?.private?.[GOOGLE_PROP_APPOINTMENT] === surgery.id)!;
    expect(event.summary).toBe('Cirurgia · Mastopexia com prótese — Mariana Costa');
    expect(event.description).toContain('Internação às 05:30');
    expect(event.description).toContain('Telefone: (11) 99111-0001');

    await t.factory.enableModule(w.tenant.id, 'agenda', { googleEventPrivacy: 'type_only' });
    await t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${surgery.id}`, headers: await t.login(w.staff), payload: { durationMin: 200 } });
    await t.jobs.drain();
    event = fake.event(CAL, event.id)!;
    expect(event.summary).toBe('Cirurgia');
    expect(event.description).not.toContain('Mariana');
    expect(event.description).not.toContain('Mastopexia');
    expect(event.description).not.toContain('Telefone');

    // Blocks keep their own title.
    const block = await createAppointment(t, w, { professionalId: w.doctor.id, startsAt: iso(at(4, '12:00')), durationMin: 60, title: 'Reunião da equipe' });
    await t.jobs.drain();
    expect(fake.liveEvents(CAL).find((e) => e.extendedProperties?.private?.[GOOGLE_PROP_APPOINTMENT] === block.id)?.summary).toBe('Reunião da equipe');

    // Dr. Samuel has no calendar: disabled, nothing queued.
    const other = await createAppointment(t, w, consultBody(w, 3, '10:00', { professionalId: w.doctor2.id }));
    expect(other.sync.state).toBe('disabled');
    expect(t.jobs.pending(AGENDA_JOBS.push)).toHaveLength(0);
  });

  it('moving an appointment to a professional without calendar removes the event; relinking re-pushes', async () => {
    const w = await linkedWorld();
    const appt = await createAppointment(t, w, consultBody(w, 3, '10:00'));
    await t.jobs.drain();
    expect(fake.liveEvents(CAL)).toHaveLength(1);
    await t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${appt.id}`, headers: await t.login(w.staff), payload: { professionalId: w.doctor2.id } });
    await t.jobs.drain();
    expect(fake.liveEvents(CAL)).toHaveLength(0);
    expect(await appointmentRow(appt.id)).toMatchObject({ googleEventId: null, syncState: 'disabled' });
  });

  it('failed pushes are recorded with backoff and retried by the tick', async () => {
    const w = await linkedWorld();
    fake.failNext('insertEvent', new GoogleApiError(503, 'Backend Error', 'backendError'));
    const appt = await createAppointment(t, w, consultBody(w, 3, '10:00'));
    t.realtime.reset();
    const before = Date.now();
    await t.jobs.drain();
    let row = await appointmentRow(appt.id);
    expect(row).toMatchObject({ syncState: 'error', syncAttempts: 1, googleEventId: null });
    expect(row.syncError).toBe('Google Agenda indisponível no momento — nova tentativa automática.');
    expect(row.syncNextAt!.getTime()).toBeGreaterThanOrEqual(before + pushBackoffMs(1) - 1000);
    expect(t.realtime.to(rooms.staff(w.tenant.id), AGENDA_SOCKET_EVENTS.sync).at(-1)?.payload).toEqual({ overall: 'error' });
    const status = await googleStatus(w.admin);
    expect(status).toMatchObject({ overall: 'error', errorCount: 1 });
    expect(pushBackoffMs(2)).toBe(120_000);
    expect(pushBackoffMs(20)).toBe(6 * 3600_000);

    // Not due yet → the tick does not retry it.
    await t.jobs.trigger(AGENDA_JOBS.tick);
    expect(t.jobs.pending(AGENDA_JOBS.push)).toHaveLength(0);
    await t.db.update(agendaAppointments).set({ syncNextAt: new Date(Date.now() - 1000) }).where(eq(agendaAppointments.id, appt.id));
    await t.jobs.trigger(AGENDA_JOBS.tick);
    expect(t.jobs.pending(AGENDA_JOBS.push)).toHaveLength(1);
    await t.jobs.drain();
    row = await appointmentRow(appt.id);
    expect(row).toMatchObject({ syncState: 'synced', syncAttempts: 0, syncError: null, syncNextAt: null });
    expect(fake.liveEvents(CAL)).toHaveLength(1);
  });

  it('refreshes expired access tokens (persisted encrypted) and retries a 401 once; revoked → reconnect needed', async () => {
    const w = await linkedWorld();
    const [conn0] = await t.db.select().from(agendaGoogleConnections).where(eq(agendaGoogleConnections.id, w.connectionId));
    await t.db.update(agendaGoogleConnections).set({ tokenExpiresAt: new Date(Date.now() - 1000) }).where(eq(agendaGoogleConnections.id, w.connectionId));
    await createAppointment(t, w, consultBody(w, 3, '10:00'));
    await t.jobs.drain();
    expect(fake.callsOf('refreshAccessToken')).toHaveLength(1);
    const [conn1] = await t.db.select().from(agendaGoogleConnections).where(eq(agendaGoogleConnections.id, w.connectionId));
    expect(conn1!.accessTokenEnc).not.toBe(conn0!.accessTokenEnc);
    expect(conn1!.tokenExpiresAt!.getTime()).toBeGreaterThan(Date.now());
    const fresh = decrypt(conn1!.accessTokenEnc!, t.env.APP_ENCRYPTION_KEY);
    expect(fake.callsOf('insertEvent')[0]!.accessToken).toBe(fresh);

    // Token rejected before its expiry (401) → refresh + retry.
    fake.expireAccessTokens();
    await createAppointment(t, w, consultBody(w, 4, '10:00'));
    await t.jobs.drain();
    expect(fake.callsOf('insertEvent')).toHaveLength(3); // 1st ok, 2nd 401, retry ok
    expect(fake.liveEvents(CAL)).toHaveLength(2);

    // Refresh token revoked in Google.
    fake.expireAccessTokens();
    fake.revokeRefreshToken(decrypt(conn1!.refreshTokenEnc!, t.env.APP_ENCRYPTION_KEY));
    const appt = await createAppointment(t, w, consultBody(w, 5, '10:00'));
    await t.jobs.drain();
    const [conn2] = await t.db.select().from(agendaGoogleConnections).where(eq(agendaGoogleConnections.id, w.connectionId));
    expect(conn2).toMatchObject({ status: 'revoked', accessTokenEnc: null });
    expect((await appointmentRow(appt.id)).syncError).toBe('Conexão com o Google expirada ou revogada — conecte a conta novamente.');
    expect((await googleStatus(w.admin)).overall).toBe('error');
    // New appointments are no longer queued; a reconnection restores the connection.
    const later = await createAppointment(t, w, consultBody(w, 6, '10:00'));
    expect(later.sync.state).toBe('disabled');
    await connect(w.doctor, 'ok-again');
    const [conn3] = await t.db.select().from(agendaGoogleConnections).where(eq(agendaGoogleConnections.id, w.connectionId));
    expect(conn3!.status).toBe('active');
  });
});

describe('agenda — Google pull (Google → app)', () => {
  it('moved in Google → appointment updated (event, patient notified); same etag → ignored', async () => {
    const w = await linkedWorld();
    const appt = await createAppointment(t, w, consultBody(w, 3, '10:00', { status: 'confirmed' }));
    await t.jobs.drain();
    const eventId = (await appointmentRow(appt.id)).googleEventId!;

    const cap = captureEvents();
    try {
      // Nothing changed in Google: our own insert comes back with the same etag.
      await pull(w);
      expect(cap.events).toHaveLength(0);

      fake.externalMove(CAL, eventId, at(4, '16:00'), at(4, '17:00'));
      t.realtime.reset();
      await t.jobs.send(AGENDA_JOBS.pull, { tenantId: w.tenant.id, linkId: w.link.id });
      await t.jobs.drain({ name: AGENDA_JOBS.pull });
      const row = await appointmentRow(appt.id);
      expect(row).toMatchObject({ startsAt: at(4, '16:00'), endsAt: at(4, '17:00'), googleEtag: fake.event(CAL, eventId)!.etag, status: 'pending_confirmation' });
      expect(cap.events).toEqual([expect.objectContaining({ appointmentId: appt.id, change: 'updated', fromGoogle: true, startsAt: iso(at(4, '16:00')) })]);
      expect(t.realtime.to(rooms.staff(w.tenant.id), AGENDA_SOCKET_EVENTS.appointment).at(-1)?.payload).toMatchObject({ fromGoogle: true });
      expect(t.push.forUser(w.patient.id).some((p) => p.message.title === 'Agendamento alterado')).toBe(true);
      // Confirmation reset (status changed) → pushed back once as tentative, never the time.
      await t.jobs.drain();
      const patches = fake.callsOf('patchEvent');
      expect(patches).toHaveLength(1);
      expect(fake.event(CAL, eventId)!.status).toBe('tentative');
      expect(fake.event(CAL, eventId)!.start!.dateTime).toBe(iso(at(4, '16:00')));

      // …and that patch coming back is ignored.
      cap.events.length = 0;
      await pull(w);
      expect(cap.events).toHaveLength(0);
      const audit = await t.db.select().from(auditLogs).where(and(eq(auditLogs.entityId, appt.id), eq(auditLogs.action, 'agenda.appointment.update')));
      expect(audit.at(-1)).toMatchObject({ actorType: 'system', metadata: { fromGoogle: true, changed: ['time'] } });
    } finally {
      cap.off();
    }
  });

  it('privacy with patient data needs the admin acknowledgement: stored, audited, events re-sent (SEC-6)', async () => {
    const w = await linkedWorld();
    const appt = await createAppointment(t, w, consultBody(w, 3, '10:00'));
    await t.jobs.drain();
    const eventId = (await appointmentRow(appt.id)).googleEventId!;
    expect(fake.event(CAL, eventId)!.summary).toBe('Primeira consulta');
    const ah = await t.login(w.admin);
    const put = (headers: Record<string, string>, payload: Record<string, unknown>) => t.app.inject({ method: 'PUT', url: `${BASE}/google/privacy`, headers, payload });

    // The generic clinic settings route can no longer change it.
    const generic = await t.app.inject({ method: 'PUT', url: '/api/admin/modules/agenda/settings', headers: ah, payload: { googleEventPrivacy: 'full' } });
    expect(generic.statusCode).toBe(403);
    expect((await put(await t.login(w.staff), { mode: 'name_and_type', acknowledged: true })).statusCode).toBe(403);

    const noAck = await put(ah, { mode: 'name_and_type' });
    expect(noAck.statusCode).toBe(400);
    expect(noAck.json().error.code).toBe('AGENDA_PRIVACY_ACK_REQUIRED');
    expect((await googleStatus(w.admin)).privacy).toBe('type_only');

    const ok = await put(ah, { mode: 'name_and_type', acknowledged: true });
    expect(ok.statusCode, ok.body).toBe(200);
    const status = ok.json() as AgendaGoogleStatusDto;
    expect(status).toMatchObject({ privacy: 'name_and_type', privacyRequested: 'name_and_type', privacyAck: { mode: 'name_and_type', userId: w.admin.id, userName: 'Marta Siqueira', noticeVersion: 1 } });
    const [audit] = await t.db.select().from(auditLogs).where(and(eq(auditLogs.tenantId, w.tenant.id), eq(auditLogs.action, 'agenda.google.privacy_update')));
    expect(audit).toMatchObject({ actorId: w.admin.id, metadata: { from: 'type_only', to: 'name_and_type', acknowledged: true, noticeVersion: 1 } });
    // Upcoming events are pushed again with the new mode.
    await t.jobs.drain();
    expect(fake.event(CAL, eventId)!.summary).toBe('Mariana Costa · Primeira consulta');

    // Back to "só o tipo": the acknowledgement is dropped (a new one is needed to go up again).
    const back = (await put(ah, { mode: 'type_only' })).json() as AgendaGoogleStatusDto;
    expect(back).toMatchObject({ privacy: 'type_only', privacyAck: null });
    await t.jobs.drain();
    expect(fake.event(CAL, eventId)!.summary).toBe('Primeira consulta');
  });

  it('moved in Google while a local edit is waiting: Google wins on time, the local edit still goes out', async () => {
    const w = await linkedWorld();
    const appt = await createAppointment(t, w, consultBody(w, 3, '10:00'));
    await t.jobs.drain();
    const eventId = (await appointmentRow(appt.id)).googleEventId!;
    await t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${appt.id}`, headers: await t.login(w.staff), payload: { locationId: w.hospital.id } });
    expect((await appointmentRow(appt.id)).syncState).toBe('pending');
    fake.externalMove(CAL, eventId, at(3, '17:00'), at(3, '18:00'));
    await t.jobs.send(AGENDA_JOBS.pull, { tenantId: w.tenant.id, linkId: w.link.id });
    await t.jobs.drain({ name: AGENDA_JOBS.pull });
    expect(await appointmentRow(appt.id)).toMatchObject({ startsAt: at(3, '17:00'), syncState: 'pending' });
    await t.jobs.drain();
    const event = fake.event(CAL, eventId)!;
    expect(event.start!.dateTime).toBe(iso(at(3, '17:00')));
    expect(event.location).toBe('Hospital Vila Serena');
    expect(await appointmentRow(appt.id)).toMatchObject({ syncState: 'synced', googleEtag: event.etag });
  });

  it('cancelled in Google → appointment cancelled, team notified, journey event emitted', async () => {
    const w = await linkedWorld();
    const appt = await createAppointment(t, w, consultBody(w, 3, '10:00'));
    await t.jobs.drain();
    const eventId = (await appointmentRow(appt.id)).googleEventId!;
    fake.externalCancel(CAL, eventId);
    const cap = captureEvents();
    try {
      await pull(w);
      expect(cap.events).toEqual([expect.objectContaining({ appointmentId: appt.id, change: 'cancelled', fromGoogle: true, status: 'cancelled' })]);
    } finally {
      cap.off();
    }
    const row = await appointmentRow(appt.id);
    expect(row).toMatchObject({ status: 'cancelled', cancelReason: 'Cancelado no Google Agenda', googleEventId: null, syncState: 'synced' });
    const notes = await t.db
      .select()
      .from(notifications)
      .where(and(eq(notifications.tenantId, w.tenant.id), eq(notifications.type, 'agenda.appointment.cancelled_in_google')));
    expect(new Set(notes.map((n) => n.userId))).toEqual(new Set([w.admin.id, w.staff.id, w.doctor.id]));
    expect(fake.callsOf('deleteEvent')).toHaveLength(0);
  });

  it('foreign events become "Ocupado" external events (conflicts), updated and removed with Google', async () => {
    const w = await linkedWorld();
    const sh = await t.login(w.staff);
    const dentist = fake.externalUpsert(CAL, {
      summary: 'Dentista (particular)',
      start: { dateTime: iso(at(5, '14:00')) },
      end: { dateTime: iso(at(5, '15:00')) },
    });
    fake.externalUpsert(CAL, { summary: 'Lembrete', transparency: 'transparent', start: { dateTime: iso(at(5, '09:00')) }, end: { dateTime: iso(at(5, '09:30')) } });
    fake.externalUpsert(CAL, { summary: 'Feriado', start: { date: '2030-01-01' }, end: { date: '2030-01-02' } });
    // An event created by Jornada for ANOTHER clinic is foreign here.
    fake.externalUpsert(CAL, {
      summary: 'Outra clínica',
      start: { dateTime: iso(at(6, '08:00')) },
      end: { dateTime: iso(at(6, '09:00')) },
      extendedProperties: { private: { [GOOGLE_PROP_TENANT]: '00000000-0000-4000-8000-000000000000', [GOOGLE_PROP_APPOINTMENT]: '00000000-0000-4000-8000-000000000001' } },
    });
    t.realtime.reset();
    await pull(w);
    // New busy blocks reach the team grid in real time (agenda:sync → the web refetches external events).
    expect(t.realtime.to(rooms.staff(w.tenant.id), AGENDA_SOCKET_EVENTS.sync)).toHaveLength(1);
    // Nothing changed in Google → no event.
    t.realtime.reset();
    await pull(w);
    expect(t.realtime.to(rooms.staff(w.tenant.id), AGENDA_SOCKET_EVENTS.sync)).toHaveLength(0);

    const list = await t.app.inject({ method: 'GET', url: `${BASE}/external-events?from=${iso(at(0, '00:00'))}&to=${iso(at(30, '00:00'))}`, headers: sh });
    const items = list.json().items as { title: string | null; startsAt: string; allDay: boolean; professionalId: string }[];
    expect(items).toHaveLength(2);
    // Privacy "name_and_type": titles of personal events are not stored.
    expect(items.every((i) => i.title === null && i.professionalId === w.doctor.id)).toBe(true);
    const all = await t.db.select().from(agendaExternalEvents).where(eq(agendaExternalEvents.tenantId, w.tenant.id));
    expect(all.map((e) => e.allDay).sort()).toEqual([false, false, true]);

    const res = await t.app.inject({ method: 'POST', url: `${BASE}/appointments`, headers: sh, payload: consultBody(w, 5, '14:30') });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.details.conflicts).toEqual([expect.objectContaining({ type: 'external', title: 'Ocupado' })]);

    fake.externalMove(CAL, dentist.id, at(5, '16:00'), at(5, '17:00'));
    await pull(w);
    const [moved] = await t.db.select().from(agendaExternalEvents).where(eq(agendaExternalEvents.googleEventId, dentist.id));
    expect(moved!.startsAt).toEqual(at(5, '16:00'));
    expect((await t.app.inject({ method: 'POST', url: `${BASE}/appointments`, headers: sh, payload: consultBody(w, 5, '14:30') })).statusCode).toBe(201);

    fake.externalCancel(CAL, dentist.id);
    t.realtime.reset();
    await pull(w);
    expect(await t.db.select().from(agendaExternalEvents).where(eq(agendaExternalEvents.googleEventId, dentist.id))).toHaveLength(0);
    expect(t.realtime.to(rooms.staff(w.tenant.id), AGENDA_SOCKET_EVENTS.sync)).toHaveLength(1);

    // importExternal off → external events dropped and no longer imported.
    const off = await t.app.inject({
      method: 'PUT',
      url: `${BASE}/google/links`,
      headers: await t.login(w.admin),
      payload: { links: [{ professionalId: w.doctor.id, connectionId: w.connectionId, calendarId: CAL, importExternal: false }] },
    });
    expect(off.statusCode, off.body).toBe(200);
    expect(await t.db.select().from(agendaExternalEvents).where(eq(agendaExternalEvents.tenantId, w.tenant.id))).toHaveLength(0);
    fake.externalUpsert(CAL, { summary: 'Academia', start: { dateTime: iso(at(7, '07:00')) }, end: { dateTime: iso(at(7, '08:00')) } });
    await t.jobs.drain();
    await pull(w);
    expect(await t.db.select().from(agendaExternalEvents).where(eq(agendaExternalEvents.tenantId, w.tenant.id))).toHaveLength(0);
  });

  it('expired sync token (410) → full resync; external events deleted meanwhile are cleaned up', async () => {
    const w = await linkedWorld();
    const keep = fake.externalUpsert(CAL, { summary: 'Congresso', start: { dateTime: iso(at(8, '08:00')) }, end: { dateTime: iso(at(8, '18:00')) } });
    await pull(w);
    // A row for an event Google no longer has (e.g. missed deletion).
    await t.db.insert(agendaExternalEvents).values({
      tenantId: w.tenant.id,
      calendarLinkId: w.link.id,
      professionalId: w.doctor.id,
      googleEventId: 'gone-event',
      startsAt: at(9, '08:00'),
      endsAt: at(9, '09:00'),
    });
    const [before] = await t.db.select().from(agendaCalendarLinks).where(eq(agendaCalendarLinks.id, w.link.id));
    fake.expireSyncTokens(CAL);
    fake.calls.length = 0;
    await pull(w);

    const lists = fake.callsOf('listEvents').map((c) => c.input as { syncToken?: string | null; timeMin?: string });
    expect(lists).toHaveLength(2);
    expect(lists[0]!.syncToken).toBe(before!.syncToken);
    expect(lists[1]!.syncToken).toBeUndefined();
    expect(new Date(lists[1]!.timeMin!).getTime()).toBeLessThan(Date.now() - 29 * 86_400_000);
    const [after] = await t.db.select().from(agendaCalendarLinks).where(eq(agendaCalendarLinks.id, w.link.id));
    expect(after!.syncToken).toBe(`sync:${CAL}:${fake.calendars.get(CAL)!.seq}`);
    expect(after!.lastFullSyncAt!.getTime()).toBeGreaterThanOrEqual(before!.lastFullSyncAt!.getTime());
    expect(after!.lastError).toBeNull();
    const rows = await t.db.select().from(agendaExternalEvents).where(eq(agendaExternalEvents.tenantId, w.tenant.id));
    expect(rows.map((r) => r.googleEventId)).toEqual([keep.id]);
  });

  it('pull failures are recorded on the link (status error) and cleared by the next success', async () => {
    const w = await linkedWorld();
    fake.failNext('listEvents', new GoogleApiError(403, 'Forbidden', 'forbidden'));
    await pull(w);
    let status = await googleStatus(w.admin);
    expect(status.overall).toBe('error');
    expect(status.links[0]).toMatchObject({ state: 'error', lastError: 'Sem permissão para editar este calendário no Google.' });
    await pull(w);
    status = await googleStatus(w.admin);
    expect(status.overall).toBe('synced');
    expect(status.links[0]!.state).toBe('ok');
  });
});

describe('agenda — Google webhook and channels', () => {
  async function watchedWorld() {
    const w = await linkedWorld();
    const [link] = await t.db.select().from(agendaCalendarLinks).where(eq(agendaCalendarLinks.id, w.link.id));
    expect(link!.channelId).not.toBeNull();
    const channel = fake.channels.get(link!.channelId!)!;
    expect(channel.address).toBe('https://app.plataforma.test/api/m/agenda/public/google/webhook');
    expect(link!.channelToken).toBe(sha256(channel.token));
    return { ...w, link: link!, channel };
  }

  function webhook(headers: Record<string, string>, payload?: string) {
    return t.app.inject({ method: 'POST', url: `${PUBLIC}/webhook`, headers: { host: PLATFORM_HOST, ...headers }, payload });
  }

  it('validates the channel token and enqueues a pull (fast 200, no session/CSRF needed)', async () => {
    const w = await watchedWorld();
    const good = {
      'x-goog-channel-id': w.link.channelId!,
      'x-goog-channel-token': w.channel.token,
      'x-goog-resource-id': w.channel.resourceId,
      'x-goog-resource-state': 'exists',
    };
    t.jobs.reset();
    const ok = await webhook({ ...good, 'content-type': 'application/json' }, '{"ignored": true}');
    expect(ok.statusCode).toBe(200);
    expect(t.jobs.pending(AGENDA_JOBS.pull).map((j) => j.data)).toEqual([{ tenantId: w.tenant.id, linkId: w.link.id }]);
    // Repeated notifications collapse into the queued pull.
    await webhook(good);
    expect(t.jobs.pending(AGENDA_JOBS.pull)).toHaveLength(1);

    expect((await webhook({ ...good, 'x-goog-channel-token': 'wrong' })).statusCode).toBe(403);
    expect((await webhook({ ...good, 'x-goog-channel-token': '' })).statusCode).toBe(403);
    expect((await webhook({ ...good, 'x-goog-resource-id': 'other-resource' })).statusCode).toBe(403);
    expect((await webhook({ ...good, 'x-goog-channel-id': 'unknown-channel' })).statusCode).toBe(404);
    const { 'x-goog-channel-id': _omit, ...noChannel } = good;
    expect((await webhook(noChannel)).statusCode).toBe(400);

    // The initial "sync" message only acknowledges the channel.
    t.jobs.reset();
    expect((await webhook({ ...good, 'x-goog-resource-state': 'sync' })).statusCode).toBe(200);
    expect(t.jobs.pending(AGENDA_JOBS.pull)).toHaveLength(0);

    // Module disabled → acknowledged, nothing queued.
    await t.factory.disableModule(w.tenant.id, 'agenda');
    expect((await webhook(good)).statusCode).toBe(200);
    expect(t.jobs.pending(AGENDA_JOBS.pull)).toHaveLength(0);
  });

  it('the tick pulls every link, renews channels expiring within 24h and stops the old one', async () => {
    const w = await watchedWorld();
    t.jobs.reset();
    await t.jobs.trigger(AGENDA_JOBS.tick);
    expect(t.jobs.pending(AGENDA_JOBS.pull)).toHaveLength(1);
    expect(t.jobs.pending(AGENDA_JOBS.watch)).toHaveLength(0);
    await t.jobs.drain();

    const oldChannel = w.link.channelId!;
    await t.db.update(agendaCalendarLinks).set({ channelExpiresAt: new Date(Date.now() + 2 * 3600_000) }).where(eq(agendaCalendarLinks.id, w.link.id));
    await t.jobs.trigger(AGENDA_JOBS.tick);
    expect(t.jobs.pending(AGENDA_JOBS.watch).map((j) => j.data)).toEqual([{ tenantId: w.tenant.id, linkId: w.link.id }]);
    await t.jobs.drain();
    const [link] = await t.db.select().from(agendaCalendarLinks).where(eq(agendaCalendarLinks.id, w.link.id));
    expect(link!.channelId).not.toBe(oldChannel);
    expect(link!.channelExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);
    expect(fake.channels.get(oldChannel)!.stopped).toBe(true);
    expect(fake.channels.get(link!.channelId!)!.stopped).toBe(false);
    // The old channel no longer authenticates.
    const res = await webhook({ 'x-goog-channel-id': oldChannel, 'x-goog-channel-token': w.channel.token, 'x-goog-resource-state': 'exists' });
    expect(res.statusCode).toBe(404);
    // Expired OAuth states are purged.
    await t.db.insert(agendaOauthStates).values({ tenantId: w.tenant.id, userId: w.admin.id, nonceHash: 'x', expiresAt: new Date(Date.now() - 1000) });
    await t.jobs.trigger(AGENDA_JOBS.tick);
    expect(await t.db.select().from(agendaOauthStates).where(eq(agendaOauthStates.tenantId, w.tenant.id))).toHaveLength(0);
  });
});

describe('agenda — Google links management', () => {
  it('admin connects the clinic account, lists calendars and maps professionals; permissions apply', async () => {
    const w = await agendaWorld(t);
    fake.addCalendar({ id: 'samir@gmail.test', summary: 'Dr. Samir', primary: false, accessRole: 'owner', timeZone: 'America/Sao_Paulo' });
    fake.addCalendar({ id: 'feriados@group.test', summary: 'Feriados', primary: false, accessRole: 'reader', timeZone: null });
    const connectionId = await connect(w.admin);
    // The admin is not a professional: nothing linked automatically.
    expect(await t.db.select().from(agendaCalendarLinks).where(eq(agendaCalendarLinks.tenantId, w.tenant.id))).toHaveLength(0);
    expect((await googleStatus(w.admin)).overall).toBe('not_connected');

    const ah = await t.login(w.admin);
    const cals = (await t.app.inject({ method: 'GET', url: `${BASE}/google/connections/${connectionId}/calendars`, headers: ah })).json() as AgendaGoogleCalendarListResponse;
    expect(cals.items.map((c) => c.id)).toEqual([CAL, 'samir@gmail.test', 'feriados@group.test']);
    expect(cals.items[0]).toMatchObject({ primary: true, linkedProfessionalId: null });

    const appt = await createAppointment(t, w, consultBody(w, 3, '10:00'));
    expect(appt.sync.state).toBe('disabled');
    const res = await t.app.inject({
      method: 'PUT',
      url: `${BASE}/google/links`,
      headers: ah,
      payload: { links: [{ professionalId: w.doctor.id, connectionId, calendarId: 'samir@gmail.test' }] },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect((res.json() as AgendaGoogleStatusDto).links).toEqual([expect.objectContaining({ calendarId: 'samir@gmail.test', calendarName: 'Dr. Samir', state: 'pending' })]);
    // Linking queues a full pull, a watch and the professional's upcoming appointments.
    expect(t.jobs.pending(AGENDA_JOBS.push).map((j) => (j.data as { appointmentId: string }).appointmentId)).toEqual([appt.id]);
    await t.jobs.drain();
    expect(fake.liveEvents('samir@gmail.test')).toHaveLength(1);
    expect((await googleStatus(w.admin)).overall).toBe('synced');

    const readOnly = await t.app.inject({
      method: 'PUT',
      url: `${BASE}/google/links`,
      headers: ah,
      payload: { links: [{ professionalId: w.doctor2.id, connectionId, calendarId: 'feriados@group.test' }] },
    });
    expect(readOnly.statusCode).toBe(400);
    expect(readOnly.json().error.details).toEqual([{ path: 'body.links.0.calendarId', message: 'Sem permissão de edição neste calendário.' }]);
    const notAPro = await t.app.inject({ method: 'PUT', url: `${BASE}/google/links`, headers: ah, payload: { links: [{ professionalId: w.patient.id, connectionId, calendarId: CAL }] } });
    expect(notAPro.statusCode).toBe(400);

    // Professionals manage only themselves and their own connection.
    const dh = await t.login(w.doctor);
    const forOther = await t.app.inject({ method: 'PUT', url: `${BASE}/google/links`, headers: dh, payload: { links: [{ professionalId: w.doctor2.id, calendarId: CAL }] } });
    expect(forOther.statusCode).toBe(403);
    expect((await t.app.inject({ method: 'GET', url: `${BASE}/google/connections/${connectionId}/calendars`, headers: dh })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'DELETE', url: `${BASE}/google/connections/${connectionId}`, headers: dh })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'POST', url: `${BASE}/google/sync-now`, headers: await t.login(w.doctor2) })).statusCode).toBe(403);

    // Moving the link to another calendar moves the event (delete there, insert here).
    await t.app.inject({ method: 'PUT', url: `${BASE}/google/links`, headers: ah, payload: { links: [{ professionalId: w.doctor.id, connectionId, calendarId: CAL }] } });
    await t.jobs.drain();
    expect(fake.liveEvents('samir@gmail.test')).toHaveLength(0);
    expect(fake.liveEvents(CAL)).toHaveLength(1);

    // Sync now (admin) queues every link.
    const now = await t.app.inject({ method: 'POST', url: `${BASE}/google/sync-now`, headers: ah });
    expect(now.json()).toEqual({ queuedPulls: 1, queuedPushes: 0 });

    // Unlink → appointments of the professional stop syncing; the event stays in Google.
    const unlink = await t.app.inject({ method: 'PUT', url: `${BASE}/google/links`, headers: ah, payload: { links: [{ professionalId: w.doctor.id, calendarId: null }] } });
    expect(unlink.json().links).toEqual([]);
    const later = await createAppointment(t, w, consultBody(w, 4, '10:00'));
    expect(later.sync.state).toBe('disabled');
  });

  it('disconnect revokes the token, stops channels, removes links and stops syncing', async () => {
    const w = await linkedWorld();
    const appt = await createAppointment(t, w, consultBody(w, 3, '10:00'));
    fake.failNext('insertEvent', new GoogleApiError(500, 'oops'));
    await t.jobs.drain();
    expect((await appointmentRow(appt.id)).syncState).toBe('error');
    const [link] = await t.db.select().from(agendaCalendarLinks).where(eq(agendaCalendarLinks.id, w.link.id));

    const res = await t.app.inject({ method: 'DELETE', url: `${BASE}/google/connections/${w.connectionId}`, headers: await t.login(w.doctor) });
    expect(res.statusCode).toBe(200);
    expect(fake.callsOf('revokeToken')).toHaveLength(1);
    expect(fake.channels.get(link!.channelId!)!.stopped).toBe(true);
    expect(await t.db.select().from(agendaGoogleConnections).where(eq(agendaGoogleConnections.tenantId, w.tenant.id))).toHaveLength(0);
    expect(await t.db.select().from(agendaCalendarLinks).where(eq(agendaCalendarLinks.tenantId, w.tenant.id))).toHaveLength(0);
    expect((await appointmentRow(appt.id)).syncState).toBe('disabled');
    expect((await googleStatus(w.admin)).overall).toBe('not_connected');
    const audit = await t.db.select().from(auditLogs).where(and(eq(auditLogs.tenantId, w.tenant.id), eq(auditLogs.action, 'agenda.google.disconnected')));
    expect(audit).toHaveLength(1);
  });

  it('is isolated per tenant (connections, calendars, events of other clinics)', async () => {
    const a = await linkedWorld();
    const b = await agendaWorld(t, { name: 'Clínica Aurora' });
    const bh = await t.login(b.admin);
    expect((await t.app.inject({ method: 'GET', url: `${BASE}/google/connections/${a.connectionId}/calendars`, headers: bh })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'DELETE', url: `${BASE}/google/connections/${a.connectionId}`, headers: bh })).statusCode).toBe(404);
    expect((await googleStatus(b.admin))).toMatchObject({ overall: 'not_connected', connections: [], links: [] });
    const link = await t.app.inject({
      method: 'PUT',
      url: `${BASE}/google/links`,
      headers: bh,
      payload: { links: [{ professionalId: b.doctor.id, connectionId: a.connectionId, calendarId: CAL }] },
    });
    expect(link.statusCode).toBe(404);
    expect(link.json().error.code).toBe('NOT_FOUND');
  });
});
