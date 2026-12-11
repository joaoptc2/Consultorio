import { describe, expect, it } from 'vitest';
import { ApiError } from '@/core/api';
import { createTranslator } from '@/core/i18n';
import { agendaMessages } from '../i18n';
import { TZ, appointment, consultation, patientAppointment, patientSurgery, returnVisit, stats } from '../test/fixtures';
import {
  conflictLine,
  conflictsOf,
  consultationsHint,
  isActiveStatus,
  isSafeWhatsappUrl,
  itemDetail,
  itemName,
  kindFamily,
  patientWhenLine,
  statusLabel,
  statusTone,
  surgeriesByProfessionalHint,
  todayLines,
} from './format';

const t = createTranslator(agendaMessages);

describe('kinds and statuses', () => {
  it('maps kinds to the event color families', () => {
    expect(kindFamily('surgery')).toBe('surgery');
    expect(kindFamily('consultation')).toBe('consult');
    expect(kindFamily('exam')).toBe('consult');
    expect(kindFamily('return')).toBe('return');
    expect(kindFamily('other')).toBe('neutral');
  });

  it('labels statuses in pt-BR with the shared tones', () => {
    expect(statusLabel(t, 'pending_confirmation')).toBe('Aguardando confirmação');
    expect(statusTone('confirmed')).toBe('success');
    expect(isActiveStatus('reschedule_requested')).toBe(true);
    expect(isActiveStatus('cancelled')).toBe(false);
  });
});

describe('patient lines (prototype 4)', () => {
  it('shows the admission time for surgeries', () => {
    expect(patientWhenLine(t, patientSurgery, TZ)).toBe('Quinta, internação às 06:00');
  });

  it('shows time and duration for consultations', () => {
    expect(patientWhenLine(t, patientAppointment(), TZ)).toBe('Sábado, 10:00 · 30 min');
  });

  it('shows the professional for returns', () => {
    const ret = patientAppointment({ kind: 'return', startsAt: '2026-12-24T17:30:00.000Z' });
    expect(patientWhenLine(t, ret, TZ)).toBe('Quinta, 14:30 · Dr. Samir Fádels');
  });
});

describe('staff lines', () => {
  it('names grid items by patient, or by title for blocks', () => {
    expect(itemName(appointment())).toBe('Juliana Prado');
    expect(itemDetail(appointment())).toBe('Lipo U-Graft + miniabdômen');
    expect(itemDetail(consultation)).toBe('Primeira consulta');
    const block = appointment({ patient: null, title: 'Reunião da equipe', typeName: 'Bloqueio' });
    expect(itemName(block)).toBe('Reunião da equipe');
    expect(itemDetail(block)).toBe('Bloqueio');
  });

  it('builds the "Hoje" lines (prototype 5)', () => {
    expect(todayLines(t, appointment())).toEqual({ title: 'Cirurgia · Juliana Prado', subtitle: 'Lipo U-Graft + miniabdômen · Dr. Samuel' });
    expect(todayLines(t, consultation)).toEqual({ title: 'Primeira consulta · Lívia Santos', subtitle: 'Dr. Samir · aguardando confirmação' });
    expect(todayLines(t, returnVisit).subtitle).toBe('Dr. Samir · confirmado');
  });

  it('builds the KPI hints', () => {
    expect(surgeriesByProfessionalHint(t, stats.surgeriesNextWeek)).toBe('2 com Dr. Samir · 2 com Dr. Samuel');
    expect(surgeriesByProfessionalHint(t, { ...stats.surgeriesNextWeek, total: 0, byProfessional: [] })).toBe(t('agenda.stats.surgeries.none'));
    expect(consultationsHint(t, { total: 9, awaitingConfirmation: 3 })).toBe('3 aguardando confirmação');
    expect(consultationsHint(t, { total: 9, awaitingConfirmation: 1 })).toBe('1 aguardando confirmação');
    expect(consultationsHint(t, { total: 2, awaitingConfirmation: 0 })).toBe(t('agenda.stats.consultations.allConfirmed'));
  });
});

describe('conflicts', () => {
  const conflict = {
    type: 'appointment' as const,
    id: appointment().id,
    title: 'Cirurgia',
    startsAt: '2026-12-16T10:00:00.000Z',
    endsAt: '2026-12-16T14:30:00.000Z',
    professionalId: null,
    patientName: 'Juliana Prado',
  };

  it('reads the overlapping items of a 409 AGENDA_CONFLICT only', () => {
    const error = new ApiError(409, 'AGENDA_CONFLICT', 'Conflito', { conflicts: [conflict] });
    expect(conflictsOf(error)).toEqual([conflict]);
    expect(conflictsOf(new ApiError(409, 'OTHER', 'x'))).toBeNull();
    expect(conflictsOf(new Error('x'))).toBeNull();
  });

  it('describes each conflict', () => {
    expect(conflictLine(t, conflict, TZ)).toContain('07:00–11:30');
    expect(conflictLine(t, conflict, TZ)).toContain('Juliana Prado');
    expect(conflictLine(t, { ...conflict, type: 'external', title: '', patientName: null }, TZ)).toContain(t('agenda.grid.busy'));
  });
});

describe('isSafeWhatsappUrl', () => {
  it('accepts only https wa.me links', () => {
    expect(isSafeWhatsappUrl('https://wa.me/5511999999999?text=Ol%C3%A1')).toBe(true);
    expect(isSafeWhatsappUrl('https://api.whatsapp.com/send?phone=1')).toBe(true);
    expect(isSafeWhatsappUrl('http://wa.me/1')).toBe(false);
    expect(isSafeWhatsappUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeWhatsappUrl('https://wa.me.evil.com/1')).toBe(false);
    expect(isSafeWhatsappUrl(null)).toBe(false);
  });
});
