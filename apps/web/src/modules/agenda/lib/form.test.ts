import { describe, expect, it } from 'vitest';
import { IDS, TZ, appointment, types } from '../test/fixtures';
import { applyStart, applyType, createBody, draftDuration, draftErrorsFromApi, draftFromAppointment, newDraft, updateBody, validateDraft } from './form';

const surgery = types[0]!;
const consult = types[1]!;
const messages = {
  required: 'required',
  patient: 'patient',
  title: 'title',
  time: 'time',
  endBeforeStart: 'endBeforeStart',
  admissionAfterStart: 'admissionAfterStart',
  date: 'date',
};

describe('newDraft / applyType', () => {
  it('starts with one hour and no type', () => {
    const draft = newDraft({ date: '2026-12-16', start: '09:00' });
    expect(draft).toMatchObject({ start: '09:00', end: '10:00', typeId: '', admission: '', notifyPatient: true });
  });

  it('applies the type default duration and the admission of surgeries', () => {
    const draft = applyType(newDraft({ date: '2026-12-16', start: '07:00' }), surgery);
    expect(draft).toMatchObject({ typeId: surgery.id, end: '11:00', admission: '06:00' });
    const back = applyType(draft, consult);
    expect(back).toMatchObject({ typeId: consult.id, end: '08:00', admission: '' });
  });

  it('keeps an end typed by the user', () => {
    const draft = applyType({ ...newDraft({ date: '2026-12-16', start: '07:00' }), end: '09:30', endTouched: true }, surgery);
    expect(draft.end).toBe('09:30');
  });

  it('moves end and admission together with the start', () => {
    const draft = applyStart(applyType(newDraft({ date: '2026-12-16', start: '07:00' }), surgery), '08:30');
    expect(draft).toMatchObject({ start: '08:30', end: '12:30', admission: '07:30' });
    expect(draftDuration(draft)).toBe(240);
  });
});

describe('validateDraft', () => {
  it('requires patient, type and professional', () => {
    const errors = validateDraft(newDraft({ date: '2026-12-16' }), types, messages);
    expect(errors).toEqual({ patientId: 'patient', typeId: 'required', professionalId: 'required' });
  });

  it('checks times and the admission of surgeries', () => {
    const draft = {
      ...applyType(newDraft({ date: '2026-12-16', start: '07:00', professionalId: IDS.samuel, patient: { id: IDS.juliana, name: 'Juliana' } }), surgery),
      end: '06:00',
      admission: '07:30',
    };
    expect(validateDraft(draft, types, messages)).toEqual({ end: 'endBeforeStart', admission: 'admissionAfterStart' });
  });

  it('accepts blocks without patient when they have a title', () => {
    const block = { ...newDraft({ date: '2026-12-16', professionalId: IDS.samir }), isBlock: true };
    expect(validateDraft(block, types, messages)).toEqual({ title: 'title' });
    expect(validateDraft({ ...block, title: 'Congresso' }, types, messages)).toEqual({});
  });
});

describe('API bodies', () => {
  it('converts wall time to instants on create', () => {
    const draft = applyType(newDraft({ date: '2026-12-16', start: '07:00', professionalId: IDS.samuel, patient: { id: IDS.juliana, name: 'Juliana' } }), surgery);
    expect(createBody(draft, types, TZ)).toMatchObject({
      patientId: IDS.juliana,
      professionalId: IDS.samuel,
      typeId: surgery.id,
      startsAt: '2026-12-16T10:00:00.000Z',
      endsAt: '2026-12-16T14:00:00.000Z',
      admissionAt: '2026-12-16T09:00:00.000Z',
      notifyPatient: true,
    });
    expect(createBody(draft, types, TZ, true).force).toBe(true);
  });

  it('sends blocks as kind other without patient or notification', () => {
    const block = { ...newDraft({ date: '2026-12-16', professionalId: IDS.samir }), isBlock: true, title: 'Congresso' };
    expect(createBody(block, types, TZ)).toMatchObject({ kind: 'other', patientId: null, title: 'Congresso', notifyPatient: false });
  });

  it('sends only what changed on edit, start and end together', () => {
    const original = draftFromAppointment(appointment(), TZ);
    expect(original).toMatchObject({ date: '2026-12-16', start: '07:00', end: '11:30', admission: '06:00', title: 'Lipo U-Graft + miniabdômen' });
    expect(updateBody(original, original, types, TZ)).toEqual({});
    const moved = { ...original, end: '12:00' };
    expect(updateBody(moved, original, types, TZ)).toEqual({
      startsAt: '2026-12-16T10:00:00.000Z',
      endsAt: '2026-12-16T15:00:00.000Z',
      notifyPatient: true,
    });
    const noted = { ...original, notes: '  Jejum de 8h  ' };
    expect(updateBody(noted, original, types, TZ, true)).toEqual({ notes: 'Jejum de 8h', notifyPatient: true, force: true });
  });

  it('maps API field errors to form fields', () => {
    expect(draftErrorsFromApi({ startsAt: 'a', 'endsAt.0': 'b', durationMin: 'c', unknown: 'd' })).toEqual({ start: 'a', end: 'b' });
  });
});
