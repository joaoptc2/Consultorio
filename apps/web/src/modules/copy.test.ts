import { describe, expect, it } from 'vitest';
import { coreMessages } from '@/core/i18n';
import { webModules } from './index';

/**
 * WL-8: default copy seen by clinic staff and patients (everything outside `platform.*`, which is
 * the platform operators' console) must not leak server internals (env vars, repo paths) nor name
 * a fixed color: every color comes from the clinic theme and may be anything.
 */
const clinicCopy = (): [string, string][] =>
  [...Object.entries(coreMessages), ...webModules.flatMap((m) => Object.entries(m.i18n ?? {}))].filter(
    ([key]) => !key.startsWith('platform.'),
  );

describe('default clinic copy', () => {
  it('has no env var names or repository paths', () => {
    const leaks = clinicCopy().filter(([, text]) => /\b[A-Z][A-Z0-9]{2,}_[A-Z0-9_]{2,}\b|\bdocs\/|\.md\b/.test(text));
    expect(leaks).toEqual([]);
  });

  it('never names a fixed color', () => {
    const colors = /\b(verde|vermelh[ao]s?|azu(l|is)|amarel[ao]s?|laranjas?|rox[ao]s?|dourad[ao]s?|pret[ao]s?|rosa)\b/i;
    const named = clinicCopy().filter(([, text]) => colors.test(text));
    expect(named).toEqual([]);
  });

  it('tells clinic admins whom to ask when Google Calendar is not configured', () => {
    const agenda = webModules.find((m) => m.key === 'agenda')?.i18n ?? {};
    expect(agenda['agenda.settings.google.notConfiguredHint']).toContain('Peça ao administrador da plataforma para configurar a integração com o Google');
  });
});
