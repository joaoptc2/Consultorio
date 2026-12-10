import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18nProvider';
import { GenericSettingsForm } from './GenericSettingsForm';
import {
  SETTINGS_ERRORS,
  describeSettingsFields,
  diffSettings,
  humanizeKey,
  parseDraft,
  settingsErrorsFromDetails,
  stableStringify,
  toDraft,
} from './fields';

beforeAll(() => {
  // jsdom has no ResizeObserver (used by Radix Switch to measure its thumb).
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
});

describe('settings fields (pure logic)', () => {
  const values = {
    teamName: 'Equipe Fadel',
    reminderHours: 24,
    sendWhatsapp: true,
    tags: ['pré', 'pós'],
    hours: { start: '08:00', end: '18:00' },
    footer: null,
  };
  const defaults = { ...values, footer: 'Texto padrão do rodapé', notes: 'x'.repeat(120) };

  it('infers one field per key (value first, default as fallback)', () => {
    const fields = describeSettingsFields(values, defaults);
    expect(fields.map((f) => [f.key, f.kind, f.container ?? null])).toEqual([
      ['teamName', 'string', null],
      ['reminderHours', 'number', null],
      ['sendWhatsapp', 'boolean', null],
      ['tags', 'json', 'array'],
      ['hours', 'json', 'object'],
      ['footer', 'string', null],
      ['notes', 'text', null],
    ]);
    expect(fields.find((f) => f.key === 'footer')?.nullable).toBe(true);
    expect(fields.find((f) => f.key === 'teamName')?.nullable).toBe(false);
  });

  it('restricts and orders fields with `keys`', () => {
    expect(describeSettingsFields(values, defaults, ['sendWhatsapp', 'teamName']).map((f) => f.key)).toEqual(['sendWhatsapp', 'teamName']);
  });

  it('round-trips values through the text draft', () => {
    const fields = describeSettingsFields(values, defaults, ['teamName', 'reminderHours', 'sendWhatsapp', 'tags', 'hours', 'footer']);
    const draft = toDraft(fields, values);
    expect(draft.reminderHours).toBe('24');
    expect(draft.footer).toBe('');
    expect(typeof draft.tags).toBe('string');
    const parsed = parseDraft(fields, draft);
    expect(parsed.errors).toEqual({});
    expect(parsed.values).toEqual(values);
  });

  it('validates numbers (comma accepted), required fields and JSON shape', () => {
    const fields = describeSettingsFields(values, defaults, ['reminderHours', 'tags', 'hours', 'teamName']);
    const comma = parseDraft(fields, { reminderHours: '1,5', tags: '[]', hours: '{}', teamName: '' });
    expect(comma.values.reminderHours).toBe(1.5);
    expect(comma.values.teamName).toBe('');

    const bad = parseDraft(fields, { reminderHours: 'doze', tags: '{"a":1}', hours: '[1]', teamName: 'ok' });
    expect(bad.errors.reminderHours).toBe(SETTINGS_ERRORS.number);
    expect(bad.errors.tags).toBe(SETTINGS_ERRORS.array);
    expect(bad.errors.hours).toBe(SETTINGS_ERRORS.object);
    expect(bad.values).toEqual({ teamName: 'ok' });

    const broken = parseDraft(fields, { reminderHours: '', tags: '[1,', hours: '{}', teamName: 'ok' });
    expect(broken.errors.reminderHours).toBe(SETTINGS_ERRORS.required);
    expect(broken.errors.tags).toMatch(/^JSON inválido/);
  });

  it('diffs only changed keys with stable (key-order independent) comparison', () => {
    expect(stableStringify({ b: 1, a: [{ d: 1, c: 2 }] })).toBe(stableStringify({ a: [{ c: 2, d: 1 }], b: 1 }));
    expect(diffSettings(values, { ...values, hours: { end: '18:00', start: '08:00' }, reminderHours: 48 })).toEqual({ reminderHours: 48 });
  });

  it('maps API error details to field keys', () => {
    const keys = ['teamName', 'reminders'];
    expect(
      settingsErrorsFromDetails(
        [
          { path: 'body.settings.teamName', message: 'Muito curto' },
          { path: 'reminders.hoursBefore', message: 'Inválido' },
          { path: 'other', message: 'ignorado' },
        ],
        keys,
        'Proibido',
      ),
    ).toEqual({ teamName: 'Muito curto', reminders: 'Inválido' });
    expect(settingsErrorsFromDetails({ fields: ['teamName', 'unknown'] }, keys, 'Proibido')).toEqual({ teamName: 'Proibido' });
    expect(settingsErrorsFromDetails(null, keys, 'Proibido')).toEqual({});
  });

  it('humanizes keys for modules without labels', () => {
    expect(humanizeKey('businessHoursLabel')).toBe('Business hours label');
    expect(humanizeKey('send_whatsapp-now')).toBe('Send whatsapp now');
  });
});

function renderForm(props: Partial<Parameters<typeof GenericSettingsForm>[0]> & { onSubmit: (patch: Record<string, unknown>) => void }) {
  return render(
    <I18nProvider modules={[{ key: 'journey', i18n: { 'journey.settings.teamName': 'Nome da equipe', 'journey.settings.teamName.hint': 'Aparece no app' } }]}>
      <GenericSettingsForm
        moduleKey="journey"
        values={{ teamName: 'Equipe', reminderHours: 24, sendWhatsapp: false, tags: ['a'] }}
        defaults={{ teamName: 'Equipe', reminderHours: 12, sendWhatsapp: true, tags: [] }}
        {...props}
      />
    </I18nProvider>,
  );
}

describe('<GenericSettingsForm>', () => {
  it('renders an input per type with module labels (or humanized keys)', () => {
    renderForm({ onSubmit: vi.fn() });
    expect(screen.getByLabelText('Nome da equipe')).toHaveValue('Equipe');
    expect(screen.getByText('Aparece no app')).toBeInTheDocument();
    expect(screen.getByLabelText('Reminder hours')).toHaveAttribute('type', 'number');
    expect(screen.getByRole('switch', { name: 'Send whatsapp' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByLabelText('Tags').tagName).toBe('TEXTAREA');
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeDisabled();
  });

  it('submits only the changed keys', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderForm({ onSubmit });
    const hours = screen.getByLabelText('Reminder hours');
    await user.clear(hours);
    await user.type(hours, '48');
    await user.click(screen.getByRole('switch', { name: 'Send whatsapp' }));
    expect(screen.getByText('Alterações não salvas')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(onSubmit).toHaveBeenCalledWith({ reminderHours: 48, sendWhatsapp: true });
  });

  it('blocks invalid JSON and shows the error on the field', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderForm({ onSubmit });
    const tags = screen.getByLabelText('Tags');
    await user.clear(tags);
    await user.type(tags, '{{"a": 1}');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText(SETTINGS_ERRORS.array)).toBeInTheDocument();
  });

  it('restores defaults and discards changes', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderForm({ onSubmit });
    await user.click(screen.getByRole('button', { name: 'Restaurar padrões' }));
    expect(screen.getByLabelText('Reminder hours')).toHaveValue(12);
    expect(screen.getByRole('switch', { name: 'Send whatsapp' })).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByRole('button', { name: 'Descartar' }));
    expect(screen.getByLabelText('Reminder hours')).toHaveValue(24);
  });

  it('shows server errors and a per-field badge; read-only hides the actions', () => {
    renderForm({ onSubmit: vi.fn(), serverErrors: { teamName: 'Nome reservado' }, fieldBadge: (key) => (key === 'teamName' ? <span>Editável pela clínica</span> : null) });
    expect(screen.getByText('Nome reservado')).toBeInTheDocument();
    expect(screen.getByText('Editável pela clínica')).toBeInTheDocument();
    renderForm({ onSubmit: vi.fn(), readOnly: true });
    expect(screen.getAllByRole('button', { name: 'Salvar' })).toHaveLength(1);
  });

  it('shows the empty state when there are no fields', () => {
    renderForm({ onSubmit: vi.fn(), values: {}, defaults: {}, emptyText: 'Sem ajustes' });
    expect(screen.getByText('Sem ajustes')).toBeInTheDocument();
  });
});
