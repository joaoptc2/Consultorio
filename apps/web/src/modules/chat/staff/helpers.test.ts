import type { StaffDto } from '@jornada/shared';
import { describe, expect, it } from 'vitest';
import { groupAssignees } from './AssignDialog';
import { replyAsLabel } from './ConversationThread';
import { parseInboxFilter, parseInboxRoute } from './InboxPage';

describe('inbox routing', () => {
  it('parses the splat after /painel/mensagens/', () => {
    expect(parseInboxRoute(undefined)).toEqual({ kind: 'list' });
    expect(parseInboxRoute('')).toEqual({ kind: 'list' });
    expect(parseInboxRoute('abc')).toEqual({ kind: 'conversation', id: 'abc' });
    expect(parseInboxRoute('abc/')).toEqual({ kind: 'conversation', id: 'abc' });
    expect(parseInboxRoute('paciente/p1')).toEqual({ kind: 'patient', patientId: 'p1' });
    expect(parseInboxRoute('paciente')).toEqual({ kind: 'list' });
  });

  it('accepts only known filters', () => {
    expect(parseInboxFilter(null)).toBe('all');
    expect(parseInboxFilter('awaiting')).toBe('awaiting');
    expect(parseInboxFilter('closed')).toBe('closed');
    expect(parseInboxFilter('drop table')).toBe('all');
  });
});

describe('replyAsLabel', () => {
  it('uses first name · job title, or the short name for doctors', () => {
    expect(replyAsLabel({ name: 'Ana Ribeiro', jobTitle: 'Atendimento', role: 'staff' })).toBe('Ana · Atendimento');
    expect(replyAsLabel({ name: 'Dr. Samir Fádels', jobTitle: 'Cirurgião plástico', role: 'doctor' })).toBe('Dr. Samir');
    expect(replyAsLabel({ name: 'Marta Siqueira', jobTitle: null, role: 'admin' })).toBe('Marta');
  });
});

describe('groupAssignees', () => {
  it('puts doctors and professionals first', () => {
    const team = [
      { id: '1', name: 'Ana', role: 'staff', isProfessional: false },
      { id: '2', name: 'Dr. Samir', role: 'doctor', isProfessional: true },
      { id: '3', name: 'Helena', role: 'staff', isProfessional: true },
      { id: '4', name: 'Marta', role: 'admin', isProfessional: false },
    ] as unknown as StaffDto[];
    const { professionals, others } = groupAssignees(team);
    expect(professionals.map((s) => s.id)).toEqual(['2', '3']);
    expect(others.map((s) => s.id)).toEqual(['1', '4']);
  });
});
