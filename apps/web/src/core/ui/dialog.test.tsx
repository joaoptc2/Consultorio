import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../i18n/I18nProvider';
import { Dialog } from './Dialog';
import { Sheet } from './Sheet';

/**
 * Dialogs and sheets are opened by state (no Radix `Trigger`), often mounted only while open. Closing one
 * must give the focus back to the control that opened it (keyboard and screen-reader users),
 * not drop it on <body>.
 */
type Kind = 'dialog' | 'sheet';

function Harness({ unmountWhenClosed, kind = 'dialog' }: { unmountWhenClosed: boolean; kind?: Kind }) {
  const [open, setOpen] = useState(false);
  const Modal = kind === 'sheet' ? Sheet : Dialog;
  const dialog = (
    <Modal open={open} onOpenChange={setOpen} title="Enviar modelo">
      <button type="button" onClick={() => setOpen(false)}>
        Fechar aqui
      </button>
    </Modal>
  );
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Abrir
      </button>
      {unmountWhenClosed ? (open ? dialog : null) : dialog}
    </>
  );
}

describe.each<Kind>(['dialog', 'sheet'])('%s focus', (kind) => {
  it.each([
    ['kept mounted', false],
    ['mounted only while open', true],
  ])('returns the focus to the opener on close (%s)', async (_label, unmountWhenClosed) => {
    render(
      <I18nProvider modules={[]}>
        <Harness unmountWhenClosed={unmountWhenClosed} kind={kind} />
      </I18nProvider>,
    );
    const opener = screen.getByRole('button', { name: 'Abrir' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'Enviar modelo' });
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

    fireEvent.click(screen.getByRole('button', { name: 'Fechar aqui' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(document.activeElement).toBe(opener);
  });

  it('closing with Escape also returns the focus', async () => {
    render(
      <I18nProvider modules={[]}>
        <Harness unmountWhenClosed kind={kind} />
      </I18nProvider>,
    );
    const opener = screen.getByRole('button', { name: 'Abrir' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'Enviar modelo' });
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(document.activeElement).toBe(opener);
  });
});
