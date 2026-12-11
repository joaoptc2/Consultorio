import type { PlatformModuleDto } from '@jornada/shared';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/core/api/client';
import { I18nProvider } from '@/core/i18n/I18nProvider';
import type { PlatformSettingsPanelProps } from '@/core/modules';
import { ModuleSettingsPanel } from './TenantModulesTab';

/**
 * PW8 — a module's platform settings panel (Plataforma → clínica → Módulos) shows the server's
 * validation errors inline (next to the field and as a message under the panel), not only in a
 * toast, and a failed save never leaks an unhandled rejection.
 */

const module = {
  key: 'whatsapp',
  name: 'WhatsApp',
  enabled: true,
  settings: { optOutKeywords: ['sair'] },
  defaults: { optOutKeywords: ['sair'] },
  state: null,
} as unknown as PlatformModuleDto;

function FakePanel({ settings, onChange, errors }: PlatformSettingsPanelProps) {
  const value = (settings as { optOutKeywords: string[] }).optOutKeywords.join(',');
  return (
    <div>
      <label htmlFor="kw">Palavras</label>
      <input id="kw" value={value} onChange={(e) => onChange({ optOutKeywords: e.target.value.split(',') })} aria-describedby="kw-error" />
      {errors?.optOutKeywords ? <p id="kw-error">{errors.optOutKeywords}</p> : null}
    </div>
  );
}

describe('ModuleSettingsPanel (platform)', () => {
  it('shows server field errors inline and clears them when the draft changes', async () => {
    const onSave = vi.fn(async () => {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Dados inválidos', [{ path: 'body.settings.optOutKeywords.1', message: 'Palavra muito longa' }]);
    });
    const unhandled = vi.fn();
    window.addEventListener('unhandledrejection', unhandled);
    render(
      <I18nProvider modules={[]}>
        <ModuleSettingsPanel tenantId="t1" module={module} Panel={FakePanel} onSave={onSave} saving={false} />
      </I18nProvider>,
    );
    fireEvent.change(screen.getByLabelText('Palavras'), { target: { value: 'sair,xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(await screen.findByText('Palavra muito longa')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Dados inválidos');
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(unhandled).not.toHaveBeenCalled();
    window.removeEventListener('unhandledrejection', unhandled);

    fireEvent.change(screen.getByLabelText('Palavras'), { target: { value: 'sair,parar' } });
    await waitFor(() => expect(screen.queryByText('Palavra muito longa')).toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
