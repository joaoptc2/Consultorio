import { describe, expect, it } from 'vitest';
import { AGENDA_GOOGLE_PRIVACY_NOTICE_VERSION, AgendaSettingsSchema, effectiveGooglePrivacy } from '@jornada/shared';
import type { GoogleEvent } from './google/gateway.js';
import { GoogleApiError } from './google/gateway.js';
import { GOOGLE_PROP_APPOINTMENT, GOOGLE_PROP_TENANT, buildEventInput, eventSummary, eventTimes, ourAppointmentId } from './google/mapping.js';
import { signOAuthState, verifyOAuthState } from './google/state.js';
import { googleErrorMessage, pushBackoffMs } from './google/sync.js';
import { buildIcs, escapeIcsText, foldIcsLine, formatIcsUtc } from './ics.js';
import { appointmentLabel, defaultReminderText, shortName } from './labels.js';
import type { AppointmentView } from './repo.js';
import { addDays, dayRange, localDateKey, localTime, mondayOf, weekdayOf, zonedTimeToUtc } from './time.js';

const TZ = 'America/Sao_Paulo';
const TENANT = '11111111-1111-4111-8111-111111111111';
const APPT = '22222222-2222-4222-8222-222222222222';

describe('ics', () => {
  it('escapes TEXT values (RFC 5545 §3.3.11)', () => {
    expect(escapeIcsText('a\\b;c,d\ne\r\nf')).toBe('a\\\\b\\;c\\,d\\ne\\nf');
  });

  it('formats instants in UTC', () => {
    expect(formatIcsUtc(new Date('2026-12-12T13:05:09.123Z'))).toBe('20261212T130509Z');
  });

  it('folds lines at 75 octets without splitting UTF-8 characters', () => {
    const line = `DESCRIPTION:${'ção '.repeat(40)}`;
    const folded = foldIcsLine(line);
    const parts = folded.split('\r\n');
    expect(parts.length).toBeGreaterThan(1);
    for (const [i, p] of parts.entries()) {
      expect(Buffer.byteLength(p, 'utf8')).toBeLessThanOrEqual(75);
      if (i > 0) expect(p.startsWith(' ')).toBe(true);
    }
    expect(parts.map((p, i) => (i === 0 ? p : p.slice(1))).join('')).toBe(line);
    expect(foldIcsLine('SHORT:ok')).toBe('SHORT:ok');
  });

  it('builds a calendar with one event, alarms and CRLF line endings', () => {
    const ics = buildIcs({
      uid: `${APPT}@fadel.jornada`,
      start: new Date('2026-12-12T13:00:00Z'),
      end: new Date('2026-12-12T14:00:00Z'),
      summary: 'Avaliação anestésica · Fadel Clinic',
      description: 'Profissional: Dra. Helena\nJejum de 8 horas',
      location: 'Fadel Clinic, Rua Oscar Freire, 1450',
      status: 'CONFIRMED',
      sequence: 3,
      updatedAt: new Date('2026-12-10T10:00:00Z'),
      createdAt: new Date('2026-12-01T10:00:00Z'),
      calendarName: 'Fadel Clinic',
      alarmsMinutesBefore: [1440, 120, 30, 0],
    });
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics.split('\r\n').every((l) => !l.includes('\n'))).toBe(true);
    const unfolded = ics.replace(/\r\n /g, '');
    expect(unfolded).toContain('BEGIN:VEVENT\r\nUID:22222222-2222-4222-8222-222222222222@fadel.jornada\r\n');
    expect(unfolded).toContain('DTSTART:20261212T130000Z\r\nDTEND:20261212T140000Z');
    expect(unfolded).toContain('DESCRIPTION:Profissional: Dra. Helena\\nJejum de 8 horas');
    expect(unfolded).toContain('LOCATION:Fadel Clinic\\, Rua Oscar Freire\\, 1450');
    expect(unfolded).toContain('SEQUENCE:3');
    expect(unfolded.match(/BEGIN:VALARM/g)).toHaveLength(3);
    expect(unfolded).toContain('TRIGGER:-P1D');
    expect(unfolded).toContain('TRIGGER:-PT2H');
    expect(unfolded).toContain('TRIGGER:-PT30M');

    const cancelled = buildIcs({ uid: 'x', start: new Date(), end: new Date(), summary: 's', status: 'CANCELLED', sequence: 1, updatedAt: new Date(), alarmsMinutesBefore: [60] });
    expect(cancelled).toContain('STATUS:CANCELLED');
    expect(cancelled).not.toContain('VALARM');
  });
});

describe('time helpers (clinic time zone)', () => {
  it('converts local wall time to UTC and back', () => {
    const d = zonedTimeToUtc('2026-12-12', '10:00', TZ);
    expect(d.toISOString()).toBe('2026-12-12T13:00:00.000Z');
    expect(localDateKey(d, TZ)).toBe('2026-12-12');
    expect(localTime(d, TZ)).toBe('10:00');
    expect(zonedTimeToUtc('2026-12-12', '22:30', 'Asia/Tokyo').toISOString()).toBe('2026-12-12T13:30:00.000Z');
    // Around midnight UTC the local date is still the previous day.
    expect(localDateKey(new Date('2026-12-13T02:00:00Z'), TZ)).toBe('2026-12-12');
  });

  it('day arithmetic', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(weekdayOf('2026-12-12')).toBe(6);
    expect(mondayOf('2026-12-13')).toBe('2026-12-07');
    expect(mondayOf('2026-12-07')).toBe('2026-12-07');
    const { start, end } = dayRange('2026-12-12', TZ);
    expect(end.getTime() - start.getTime()).toBe(86_400_000);
  });
});

describe('labels', () => {
  it('appointment label and names', () => {
    expect(appointmentLabel('Cirurgia', 'Mastopexia com prótese')).toBe('Cirurgia · Mastopexia com prótese');
    expect(appointmentLabel('Primeira consulta', 'primeira consulta')).toBe('Primeira consulta');
    expect(shortName('Dr. Samir Fádels')).toBe('Dr. Samir');
  });

  it('ready reminder text (prototype wording)', () => {
    const now = new Date('2026-12-11T15:00:00Z');
    const text = defaultReminderText({
      patientName: 'Mariana Costa',
      clinicName: 'Fadel Clinic',
      label: 'Avaliação anestésica',
      kind: 'consultation',
      startsAt: new Date('2026-12-12T13:00:00Z'),
      admissionAt: null,
      locationName: 'Fadel Clinic',
      needsConfirmation: true,
      now,
      timeZone: TZ,
    });
    expect(text).toBe(
      'Olá, Mariana! Lembrete da Fadel Clinic: Avaliação anestésica amanhã (sábado, 12 de dezembro), às 10:00. Local: Fadel Clinic. Por favor, confirme sua presença pelo app.',
    );
    const surgery = defaultReminderText({
      patientName: 'Juliana Prado',
      clinicName: 'Fadel Clinic',
      label: 'Cirurgia · Mamoplastia',
      kind: 'surgery',
      startsAt: new Date('2026-12-20T10:00:00Z'),
      admissionAt: new Date('2026-12-20T08:30:00Z'),
      locationName: 'Hospital Vila Serena',
      needsConfirmation: false,
      now,
      timeZone: TZ,
    });
    expect(surgery).toContain('com internação às 05:30');
    expect(surgery).toContain('Local: Hospital Vila Serena. Qualquer dúvida, é só responder.');
  });
});

function view(overrides: Partial<AppointmentView['row']> = {}, extra: Partial<AppointmentView> = {}): AppointmentView {
  const row = {
    id: APPT,
    tenantId: TENANT,
    patientId: 'p',
    professionalId: 'd',
    typeId: 't',
    kind: 'surgery',
    title: 'Mastopexia com prótese',
    startsAt: new Date('2026-12-20T10:00:00Z'),
    endsAt: new Date('2026-12-20T13:00:00Z'),
    admissionAt: new Date('2026-12-20T08:30:00Z'),
    status: 'confirmed',
    notes: 'Interno: alergia a dipirona',
    patientNotes: null,
    ...overrides,
  } as AppointmentView['row'];
  return {
    row,
    patient: { id: 'p', name: 'Mariana Costa', phone: '(11) 99111-0001' },
    professional: { id: 'd', name: 'Dr. Samir Fádels', jobTitle: null, color: null },
    location: { id: 'l', name: 'Hospital Vila Serena', address: 'Av. Brigadeiro, 1200', kind: 'hospital', active: true, sortOrder: 0 },
    typeName: 'Cirurgia',
    requiresConfirmation: true,
    reschedule: null,
    ...extra,
  } as AppointmentView;
}

describe('google mapping', () => {
  it('event title per privacy mode', () => {
    expect(eventSummary(view(), 'full')).toBe('Cirurgia · Mastopexia com prótese — Mariana Costa');
    expect(eventSummary(view(), 'name_and_type')).toBe('Mariana Costa · Cirurgia');
    expect(eventSummary(view(), 'type_only')).toBe('Cirurgia');
    expect(eventSummary(view({ title: 'Reunião', kind: 'other' }, { patient: null, typeName: null }), 'full')).toBe('Reunião');
  });

  it('event input: clinic time zone, tentative while unconfirmed, private ids, no internal notes', () => {
    const input = buildEventInput(view({ status: 'pending_confirmation' }), {
      tenantId: TENANT,
      clinicName: 'Fadel Clinic',
      timeZone: TZ,
      privacy: 'name_and_type',
      appointmentUrl: 'https://fadel.exemplo.com/painel/agenda?appointment=x',
    });
    expect(input.start).toEqual({ dateTime: '2026-12-20T10:00:00.000Z', timeZone: TZ });
    expect(input.status).toBe('tentative');
    expect(input.extendedProperties.private).toEqual({ [GOOGLE_PROP_TENANT]: TENANT, [GOOGLE_PROP_APPOINTMENT]: APPT });
    // Admission time and hospital address only in `full` (SEC-6).
    expect(input.description).not.toContain('Internação');
    expect(input.description).not.toContain('dipirona');
    expect(input.description).not.toContain('Telefone');
    expect(input.location).toBe('Hospital Vila Serena');
    const full = buildEventInput(view({ status: 'pending_confirmation' }), { tenantId: TENANT, clinicName: 'Fadel Clinic', timeZone: TZ, privacy: 'full', appointmentUrl: null });
    expect(full.description).toContain('Internação às 05:30');
    expect(full.location).toBe('Hospital Vila Serena, Av. Brigadeiro, 1200');
  });

  it('privacy modes with personal data apply only after the acknowledgement (SEC-6)', () => {
    const ack = (mode: 'full' | 'name_and_type', noticeVersion = AGENDA_GOOGLE_PRIVACY_NOTICE_VERSION) => ({ mode, userId: 'u', userName: 'Admin', at: '2026-12-01T00:00:00Z', noticeVersion });
    expect(AgendaSettingsSchema.parse({}).googleEventPrivacy).toBe('type_only');
    expect(effectiveGooglePrivacy({ googleEventPrivacy: 'full', googleEventPrivacyAck: null })).toBe('type_only');
    expect(effectiveGooglePrivacy({ googleEventPrivacy: 'name_and_type' })).toBe('type_only');
    expect(effectiveGooglePrivacy({ googleEventPrivacy: 'full', googleEventPrivacyAck: ack('name_and_type') })).toBe('type_only');
    expect(effectiveGooglePrivacy({ googleEventPrivacy: 'name_and_type', googleEventPrivacyAck: ack('full') })).toBe('name_and_type');
    expect(effectiveGooglePrivacy({ googleEventPrivacy: 'full', googleEventPrivacyAck: ack('full') })).toBe('full');
    expect(effectiveGooglePrivacy({ googleEventPrivacy: 'full', googleEventPrivacyAck: ack('full', 0) })).toBe('type_only');
  });

  it('recognises only events of the same tenant', () => {
    const event = (props?: Record<string, string>): GoogleEvent => ({ id: 'e', etag: '"1"', status: 'confirmed', extendedProperties: props ? { private: props } : undefined });
    expect(ourAppointmentId(event({ [GOOGLE_PROP_TENANT]: TENANT, [GOOGLE_PROP_APPOINTMENT]: APPT }), TENANT)).toBe(APPT);
    expect(ourAppointmentId(event({ [GOOGLE_PROP_TENANT]: 'other', [GOOGLE_PROP_APPOINTMENT]: APPT }), TENANT)).toBeNull();
    expect(ourAppointmentId(event({ [GOOGLE_PROP_TENANT]: TENANT, [GOOGLE_PROP_APPOINTMENT]: 'drop table' }), TENANT)).toBeNull();
    expect(ourAppointmentId(event(), TENANT)).toBeNull();
  });

  it('event times: timed and all-day (clinic time zone)', () => {
    expect(eventTimes({ id: 'e', etag: '', status: 'confirmed', start: { dateTime: '2026-12-12T10:00:00-03:00' }, end: { dateTime: '2026-12-12T11:00:00-03:00' } }, TZ)).toEqual({
      start: new Date('2026-12-12T13:00:00Z'),
      end: new Date('2026-12-12T14:00:00Z'),
      allDay: false,
    });
    expect(eventTimes({ id: 'e', etag: '', status: 'confirmed', start: { date: '2026-12-25' }, end: { date: '2026-12-26' } }, TZ)).toEqual({
      start: new Date('2026-12-25T03:00:00Z'),
      end: new Date('2026-12-26T03:00:00Z'),
      allDay: true,
    });
    expect(eventTimes({ id: 'e', etag: '', status: 'confirmed' }, TZ)).toBeNull();
  });
});

describe('google OAuth state + errors', () => {
  const secret = 'unit-test-secret-unit-test-secret-0123456789';
  it('round trip, expiry and key separation', async () => {
    const now = new Date('2026-12-10T12:00:00Z');
    const state = await signOAuthState({ tenantId: TENANT, userId: APPT, returnBase: 'https://fadel.exemplo.com', nonce: 'n1', sessionId: 's1' }, secret, now);
    expect(await verifyOAuthState(state, secret, new Date(now.getTime() + 9 * 60_000))).toEqual({
      tenantId: TENANT,
      userId: APPT,
      returnBase: 'https://fadel.exemplo.com',
      nonce: 'n1',
      sessionId: 's1',
    });
    expect(await verifyOAuthState(state, secret, new Date(now.getTime() + 11 * 60_000))).toBeNull();
    expect(await verifyOAuthState(state, `${secret}x`, now)).toBeNull();
    expect(await verifyOAuthState('', secret, now)).toBeNull();
    expect(await verifyOAuthState('a'.repeat(5000), secret, now)).toBeNull();
  });

  it('backoff and user-facing messages', () => {
    expect([1, 2, 3, 4].map(pushBackoffMs)).toEqual([60_000, 120_000, 240_000, 480_000]);
    expect(pushBackoffMs(50)).toBe(6 * 3600_000);
    expect(googleErrorMessage(new GoogleApiError(400, 'x', 'invalid_grant'))).toContain('conecte a conta novamente');
    expect(googleErrorMessage(new GoogleApiError(429, 'x'))).toContain('nova tentativa automática');
    expect(googleErrorMessage(new Error('boom'))).toBe('Falha inesperada ao sincronizar com o Google Agenda.');
  });
});
