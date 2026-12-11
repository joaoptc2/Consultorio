import { fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { renderCore } from '@/test/renderCore';
import { EMPTY_PATIENT_FORM, type PatientFormState, PatientFields, type PhoneCheckOptions } from './PatientForm';

function Harness({ initial = EMPTY_PATIENT_FORM, phoneCheck }: { initial?: PatientFormState; phoneCheck?: PhoneCheckOptions }) {
  const [form, setForm] = useState(initial);
  return <PatientFields form={form} onChange={(f, v) => setForm((s) => ({ ...s, [f]: v }))} errors={{}} phoneCheck={phoneCheck} />;
}

const PATIENT_ID = '7d3e4a52-8a7e-4f4e-9d61-9d3c1f0b6f11';

describe('PatientFields phone', () => {
  it('shows the normalized number and warns about other patients with the same phone', async () => {
    const lookups: URL[] = [];
    renderCore(<Harness phoneCheck={{ excludeId: PATIENT_ID }} />, {
      role: 'staff',
      routes: {
        'GET /api/patients/phone-lookup': (_init: RequestInit | undefined, url: URL) => {
          lookups.push(url);
          return {
            phoneE164: '+5511988887777',
            duplicates: [
              { id: 'a', name: 'Ana Souza', status: 'active' },
              { id: 'b', name: 'Bia Lima', status: 'disabled' },
            ],
          };
        },
      },
    });
    const input = await screen.findByLabelText(/Celular \(WhatsApp\)/);
    expect(screen.getByText('Com DDD. Usado para enviar o convite pelo WhatsApp.')).toBeTruthy();
    fireEvent.change(input, { target: { value: '(11) 98888-7777' } });
    expect(screen.getByText('Será salvo como +55 (11) 98888-7777.')).toBeTruthy();
    const notice = await screen.findByText('Este celular já está cadastrado', {}, { timeout: 2000 });
    expect(notice.closest('[role="status"]')!.textContent).toContain('mais de um paciente: Ana Souza, Bia Lima (desativado)');
    expect(lookups).toHaveLength(1);
    expect(lookups[0]!.searchParams.get('phone')).toBe('+5511988887777');
    expect(lookups[0]!.searchParams.get('excludeId')).toBe(PATIENT_ID);

    // Typing something else hides the stale warning right away.
    fireEvent.change(input, { target: { value: '(11) 9' } });
    expect(screen.queryByText('Este celular já está cadastrado')).toBeNull();
  });

  it('does not look up the saved number nor invalid input', async () => {
    let calls = 0;
    renderCore(
      <Harness initial={{ ...EMPTY_PATIENT_FORM, phone: '11988887777' }} phoneCheck={{ excludeId: PATIENT_ID, savedPhone: '11988887777' }} />,
      {
        role: 'staff',
        routes: {
          'GET /api/patients/phone-lookup': () => {
            calls += 1;
            return { phoneE164: null, duplicates: [] };
          },
        },
      },
    );
    const input = await screen.findByLabelText(/Celular \(WhatsApp\)/);
    fireEvent.change(input, { target: { value: '98888-7777' } });
    expect(screen.getByText('Com DDD. Usado para enviar o convite pelo WhatsApp.')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 600));
    await waitFor(() => expect(calls).toBe(0));
  });
});
