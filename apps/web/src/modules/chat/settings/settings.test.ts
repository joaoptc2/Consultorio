import { CHAT_DEFAULT_AUTO_REPLY, CHAT_DEFAULT_BUSINESS_HOURS } from '@jornada/shared';
import { describe, expect, it } from 'vitest';
import { moveId } from './QuickRepliesCard';
import {
  chatSettingsErrorsFromDetails,
  copyToWeekdays,
  diffChatSettings,
  errorUnder,
  nextInterval,
  normalizeChatSettings,
  sortIntervals,
  toggleRole,
  validateChatSettings,
} from './draft';

describe('normalizeChatSettings', () => {
  it('fills every key with the shared defaults', () => {
    const s = normalizeChatSettings(undefined);
    expect(s.teamName).toBe('');
    expect(s.businessHours).toEqual(CHAT_DEFAULT_BUSINESS_HOURS);
    expect(s.outOfHoursAutoReply).toBe(CHAT_DEFAULT_AUTO_REPLY);
    expect(s.whatsappNotice).toBeNull();
    expect(s.allowAttachments).toBe(true);
    expect(s.notifyRoles).toEqual(['admin', 'staff']);
  });

  it('keeps valid keys when another one is invalid', () => {
    const s = normalizeChatSettings({ teamName: 'Equipe Fadel', businessHours: 'nope', allowAttachments: false });
    expect(s.teamName).toBe('Equipe Fadel');
    expect(s.allowAttachments).toBe(false);
    expect(s.businessHours).toEqual(CHAT_DEFAULT_BUSINESS_HOURS);
  });
});

describe('diff and validation', () => {
  it('diffs only changed keys (nested key order does not matter)', () => {
    const saved = normalizeChatSettings({ teamName: 'A' });
    const reordered = { ...saved, businessHours: Object.fromEntries(Object.entries(saved.businessHours).reverse()) as typeof saved.businessHours };
    expect(diffChatSettings(reordered, saved)).toEqual({});
    expect(diffChatSettings({ ...saved, teamName: 'B', whatsappNotice: 'Aviso' }, saved)).toEqual({ teamName: 'B', whatsappNotice: 'Aviso' });
  });

  it('reports schema errors by dotted path', () => {
    const draft = normalizeChatSettings({});
    expect(validateChatSettings(draft)).toEqual({});
    const errors = validateChatSettings({ ...draft, teamInitials: 'ABCD', businessHours: { ...draft.businessHours, mon: [{ start: '19:00', end: '08:00' }] } });
    expect(Object.keys(errors).sort()).toEqual(['businessHours.mon.0.end', 'teamInitials']);
    expect(errorUnder(errors, 'businessHours')).toBe(errors['businessHours.mon.0.end']);
    expect(errorUnder(errors, 'businessHours.tue')).toBeUndefined();
  });

  it('maps API error details to fields', () => {
    expect(
      chatSettingsErrorsFromDetails(
        [
          { path: 'body.businessHours.mon.0.end', message: 'O fim deve ser depois do início' },
          { path: ['teamName'], message: 'Muito longo' },
          { path: 'body.unknown', message: 'x' },
        ],
        'proibido',
      ),
    ).toEqual({ 'businessHours.mon.0.end': 'O fim deve ser depois do início', teamName: 'Muito longo' });
    expect(chatSettingsErrorsFromDetails({ fields: ['notifyRoles', 'other'] }, 'proibido')).toEqual({ notifyRoles: 'proibido' });
    expect(chatSettingsErrorsFromDetails(null, 'proibido')).toEqual({});
  });
});

describe('business hours editing', () => {
  it('suggests the next interval without overlapping or passing midnight', () => {
    expect(nextInterval([])).toEqual({ start: '08:00', end: '18:00' });
    expect(nextInterval([{ start: '08:00', end: '12:00' }])).toEqual({ start: '13:00', end: '15:00' });
    expect(nextInterval([{ start: '18:00', end: '22:00' }])).toEqual({ start: '23:00', end: '23:59' });
    expect(nextInterval([{ start: '08:00', end: '23:00' }])).toBeNull();
    const four = ['08', '10', '12', '14'].map((h) => ({ start: `${h}:00`, end: `${h}:30` }));
    expect(nextInterval(four)).toBeNull();
  });

  it('sorts and copies Monday to the weekdays', () => {
    expect(sortIntervals([{ start: '14:00', end: '18:00' }, { start: '08:00', end: '12:00' }]).map((i) => i.start)).toEqual(['08:00', '14:00']);
    const split = [{ start: '08:00', end: '12:00' }, { start: '14:00', end: '18:00' }];
    const hours = copyToWeekdays({ ...CHAT_DEFAULT_BUSINESS_HOURS, mon: split, sat: [{ start: '08:00', end: '12:00' }] }, 'mon');
    expect(hours.fri).toEqual(split);
    expect(hours.fri).not.toBe(hours.mon);
    expect(hours.sat).toEqual([{ start: '08:00', end: '12:00' }]);
    expect(hours.sun).toEqual([]);
  });

  it('toggles notified roles keeping the canonical order', () => {
    expect(toggleRole(['staff'], 'admin', true)).toEqual(['admin', 'staff']);
    expect(toggleRole(['admin', 'staff'], 'admin', false)).toEqual(['staff']);
  });
});

describe('quick replies ordering', () => {
  it('moves an id up or down and ignores out-of-range moves', () => {
    expect(moveId(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b']);
    expect(moveId(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(moveId(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c']);
    expect(moveId(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'b', 'c']);
  });
});
