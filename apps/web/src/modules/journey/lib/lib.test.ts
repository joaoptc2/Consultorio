import { describe, expect, it } from 'vitest';
import { caseDetail, patientCase, stage } from '../test/fixtures';
import { DEFAULT_TEMPLATE, NO_TEMPLATE, OTHER_PROCEDURE, caseValuesFrom, createCaseBody, emptyCaseValues, templateChoiceFor, updateCaseBody } from './caseForm';
import { isValidDateInput, isValidTimeInput, isoToZoned, zonedToIso } from './dates';
import { downloadUrl, mimeOf, remainingSlots, validateUpload } from './files';
import { countdownOf, intOrNull, moveId, reorderBy, shortDoctorName, splitLocation, stageDate, textOrNull, todoVisual } from './format';
import { examBodyFrom, stageBodyFrom, stageValuesFrom, taskBodyFrom, taskValuesFrom } from './itemForms';
import { badgeTone, examStatusTone, summaryPhaseText, timelineStatus } from './tones';

const TZ = 'America/Sao_Paulo';

describe('format helpers', () => {
  it('shortens professional names like the prototype (“Dr. Samir”)', () => {
    expect(shortDoctorName('Dr. Samir Fádels')).toBe('Dr. Samir');
    expect(shortDoctorName('Dra. Ana Paula Souza')).toBe('Dra. Ana');
    expect(shortDoctorName('Ana Souza')).toBe('Ana Souza');
    expect(shortDoctorName(null)).toBe('');
  });

  it('splits “place · address” locations', () => {
    expect(splitLocation('Hospital Vila Serena · Av. Brigadeiro, 1200')).toEqual({ main: 'Hospital Vila Serena', detail: 'Av. Brigadeiro, 1200' });
    expect(splitLocation('Clínica')).toEqual({ main: 'Clínica', detail: null });
    expect(splitLocation('  ')).toBeNull();
  });

  it('computes the hero countdown', () => {
    expect(countdownOf(patientCase())).toEqual({ kind: 'days', value: 8 });
    expect(countdownOf(patientCase({ daysUntilSurgery: 0, headline: 'surgery_day' }))).toEqual({ kind: 'today' });
    expect(countdownOf(patientCase({ daysUntilSurgery: -6, postOpDay: 6, headline: 'post', status: 'post_op' }))).toEqual({ kind: 'post', day: 6 });
    expect(countdownOf(patientCase({ status: 'completed' }))).toEqual({ kind: 'completed' });
    expect(countdownOf(patientCase({ surgeryAt: null, daysUntilSurgery: null }))).toBeNull();
    expect(countdownOf(patientCase({ status: 'cancelled' }))).toBeNull();
  });

  it('formats stage dates (“até” for exam stages)', () => {
    expect(stageDate(stage(), TZ)).toEqual({ until: false, date: '14 nov' });
    expect(stageDate(stage({ kind: 'exams', dueAt: '2026-12-11T10:00:00.000Z' }), TZ)).toEqual({ until: true, date: '11 dez' });
    expect(stageDate(stage({ dueAt: null }), TZ)).toBeNull();
  });

  it('maps todo actions to icons', () => {
    expect(todoVisual({ action: 'send_exams' })).toBe('upload');
    expect(todoVisual({ action: 'upload' })).toBe('upload');
    expect(todoVisual({ action: 'read' })).toBe('reading');
    expect(todoVisual({ action: 'check' })).toBe('check');
  });

  it('moves and reorders ids', () => {
    expect(moveId(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(moveId(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b']);
    expect(moveId(['a', 'b'], 0, -1)).toBeNull();
    expect(moveId(['a', 'b'], 1, 1)).toBeNull();
    expect(reorderBy([{ id: 'a' }, { id: 'b' }, { id: 'c' }], ['c', 'a']).map((x) => x.id)).toEqual(['c', 'a', 'b']);
  });

  it('parses form fields', () => {
    expect(textOrNull('  x ')).toBe('x');
    expect(textOrNull('   ')).toBeNull();
    expect(intOrNull('')).toBeNull();
    expect(intOrNull('-7')).toBe(-7);
    expect(intOrNull('1.5')).toBeNaN();
  });
});

describe('dates', () => {
  it('validates inputs', () => {
    expect(isValidDateInput('2026-02-29')).toBe(false);
    expect(isValidDateInput('2028-02-29')).toBe(true);
    expect(isValidTimeInput('24:00')).toBe(false);
    expect(isValidTimeInput('07:30')).toBe(true);
  });

  it('converts wall-clock time in the clinic zone to UTC and back', () => {
    expect(zonedToIso('2026-12-18', '07:00', TZ)).toBe('2026-12-18T10:00:00.000Z');
    expect(isoToZoned('2026-12-18T10:00:00.000Z', TZ)).toEqual({ date: '2026-12-18', time: '07:00' });
    expect(isoToZoned(null, TZ)).toEqual({ date: '', time: '' });
    expect(() => zonedToIso('2026-13-01', '07:00', TZ)).toThrow(RangeError);
  });

  it('handles zones with DST', () => {
    // New York: EST (UTC−5) in January, EDT (UTC−4) in July.
    expect(zonedToIso('2026-01-15', '09:00', 'America/New_York')).toBe('2026-01-15T14:00:00.000Z');
    expect(zonedToIso('2026-07-15', '09:00', 'America/New_York')).toBe('2026-07-15T13:00:00.000Z');
  });
});

describe('files', () => {
  it('accepts images and PDFs within the size limit', () => {
    expect(validateUpload({ name: 'a.jpg', type: 'image/jpeg', size: 1000 })).toBeNull();
    expect(validateUpload({ name: 'a.pdf', type: 'application/pdf', size: 1000 })).toBeNull();
    expect(validateUpload({ name: 'a.exe', type: 'application/x-msdownload', size: 1000 })).toBe('type');
    expect(validateUpload({ name: 'a.jpg', type: 'image/jpeg', size: 16 * 1024 * 1024 }, 15)).toBe('size');
    expect(validateUpload({ name: 'a.jpg', type: 'image/jpeg', size: 0 })).toBe('empty');
  });

  it('infers the mime from the extension when the browser leaves it empty (HEIC)', () => {
    expect(mimeOf({ name: 'IMG_0001.HEIC', type: '' })).toBe('image/heic');
  });

  it('computes remaining slots and download URLs', () => {
    expect(remainingSlots(10, 3)).toBe(7);
    expect(remainingSlots(2, 5)).toBe(0);
    expect(downloadUrl('/api/files/x')).toBe('/api/files/x?download=1');
  });
});

describe('tones', () => {
  it('maps API tones and statuses to theme tones', () => {
    expect(badgeTone('accent')).toBe('accent');
    expect(badgeTone('weird')).toBe('neutral');
    expect(examStatusTone('rejected')).toBe('danger');
    expect(timelineStatus('skipped')).toBe('upcoming');
  });

  it('summarizes the phase in broad terms', () => {
    expect(summaryPhaseText({ key: 'pre_pending', postOpDay: null })).toEqual({ key: 'journey.summary.phase.pre' });
    expect(summaryPhaseText({ key: 'post', postOpDay: 6 })).toEqual({ key: 'journey.summary.phase.postDay', vars: { day: 6 } });
  });
});

describe('item forms', () => {
  it('builds stage bodies and validates offsets', () => {
    const values = { ...stageValuesFrom(null, TZ), title: ' Retorno ', offsetDays: '7' };
    expect(stageBodyFrom(values, 'template', null, TZ)).toEqual({
      ok: true,
      body: { title: 'Retorno', description: null, kind: 'milestone', offsetDays: 7 },
    });
    expect(stageBodyFrom({ ...values, offsetDays: 'x' }, 'template', null, TZ)).toEqual({ ok: false, errors: { offsetDays: 'journey.form.error.offset' } });
    expect(stageBodyFrom({ ...values, title: '' }, 'template', null, TZ)).toMatchObject({ ok: false, errors: { title: 'journey.form.error.title' } });
  });

  it('sets and clears manual dates on case stages', () => {
    const manual = stage();
    const values = stageValuesFrom(manual, TZ);
    expect(values.manualDate).toBe('2026-11-14');
    const kept = stageBodyFrom(values, 'case', manual, TZ);
    expect(kept.ok && kept.body.dueAt).toBe('2026-11-14T15:00:00.000Z');
    const cleared = stageBodyFrom({ ...values, manualDate: '' }, 'case', manual, TZ);
    expect(cleared.ok && cleared.body.dueAt).toBeNull();
    const auto = stageBodyFrom({ ...values, manualDate: '' }, 'case', { ...manual, manualDate: false }, TZ);
    expect(auto.ok && 'dueAt' in auto.body).toBe(false);
  });

  it('keeps reading content only for readings', () => {
    const base = { ...taskValuesFrom(null, TZ, { phase: 'post' }), title: 'Curativo', content: '# Texto', uploadCategory: 'curativo' };
    const check = taskBodyFrom(base, 'template', null, TZ);
    expect(check.ok && check.body).toMatchObject({ phase: 'post', kind: 'check', content: null, uploadCategory: null });
    const reading = taskBodyFrom({ ...base, kind: 'reading' }, 'template', null, TZ);
    expect(reading.ok && reading.body.content).toBe('# Texto');
    const upload = taskBodyFrom({ ...base, kind: 'upload' }, 'template', null, TZ);
    expect(upload.ok && upload.body.uploadCategory).toBe('curativo');
    expect(taskBodyFrom({ ...base, estimatedMinutes: '0' }, 'template', null, TZ)).toMatchObject({ ok: false, errors: { estimatedMinutes: 'journey.form.error.minutes' } });
  });

  it('validates exams', () => {
    expect(examBodyFrom({ name: ' ', instructions: '', required: true })).toEqual({ ok: false, errors: { name: 'journey.form.error.examName' } });
    expect(examBodyFrom({ name: 'ECG', instructions: ' ', required: false })).toEqual({ ok: true, body: { name: 'ECG', instructions: null, required: false } });
  });
});

describe('case form', () => {
  const procedures = [{ id: 'p1', defaultTemplateId: 't1' }, { id: 'p2', defaultTemplateId: null }];

  it('suggests the procedure default template', () => {
    expect(templateChoiceFor('p1', procedures)).toBe(DEFAULT_TEMPLATE);
    expect(templateChoiceFor('p2', procedures)).toBe(NO_TEMPLATE);
  });

  it('creates a case from a procedure (template omitted = procedure default)', () => {
    const values = { ...emptyCaseValues(), procedureId: 'p1', date: '2026-12-18', time: '07:00', location: ' Hospital ' };
    expect(createCaseBody(values, 'pat', TZ)).toEqual({
      ok: true,
      body: { patientId: 'pat', procedureId: 'p1', surgeryAt: '2026-12-18T10:00:00.000Z', location: 'Hospital' },
    });
  });

  it('creates a case with a free procedure name and no template', () => {
    const values = { ...emptyCaseValues(), procedureId: OTHER_PROCEDURE, procedureName: 'Rinoplastia' };
    expect(createCaseBody(values, 'pat', TZ)).toEqual({ ok: true, body: { patientId: 'pat', procedureId: null, procedureName: 'Rinoplastia', templateId: null } });
  });

  it('requires both date and time, and a procedure', () => {
    const result = createCaseBody({ ...emptyCaseValues(), date: '2026-12-18' }, 'pat', TZ);
    expect(result).toEqual({ ok: false, errors: { time: 'journey.caseForm.error.timeMissing', procedureId: 'journey.caseForm.error.procedure' } });
  });

  it('sends only changed fields when editing', () => {
    const detail = caseDetail();
    const values = caseValuesFrom(detail, TZ);
    expect(values.procedureId).toBe(OTHER_PROCEDURE);
    expect(updateCaseBody(values, detail, TZ)).toEqual({ ok: true, body: {} });
    const moved = updateCaseBody({ ...values, date: '2026-12-19', admissionTime: '', status: 'surgery_scheduled' }, detail, TZ);
    expect(moved).toEqual({ ok: true, body: { surgeryAt: '2026-12-19T10:00:00.000Z', admissionTime: null, status: 'surgery_scheduled' } });
    const cleared = updateCaseBody({ ...values, date: '', time: '', surgeonId: '' }, detail, TZ);
    expect(cleared).toEqual({ ok: true, body: { surgeonId: null, surgeryAt: null } });
  });
});
