import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { WebModuleDefinition } from '../modules/types';
import { I18nProvider, listKnownI18nKeys, useT } from './I18nProvider';
import { coreMessages } from './pt-BR';
import { createTranslator, interpolate, mergeDictionaries } from './translator';

describe('i18n', () => {
  it('applies precedence core < modules (in order) < theme.copy', () => {
    const core = { 'a.title': 'Core A', 'b.title': 'Core B', 'c.title': 'Core C', 'd.title': 'Core D' };
    const merged = mergeDictionaries(core, [{ 'b.title': 'Module 1 B', 'c.title': 'Module 1 C' }, { 'c.title': 'Module 2 C' }], {
      'd.title': 'Copy D',
      'c.title': 'Copy C',
    });
    expect(merged['a.title']).toBe('Core A');
    expect(merged['b.title']).toBe('Module 1 B');
    expect(merged['c.title']).toBe('Copy C');
    expect(merged['d.title']).toBe('Copy D');
  });

  it('ignores blank overrides in theme.copy', () => {
    const merged = mergeDictionaries({ k: 'Original' }, [], { k: '   ' });
    expect(merged.k).toBe('Original');
  });

  it('interpolates {vars}, keeps unknown placeholders and blanks null values', () => {
    expect(interpolate('Olá, {firstName}! {missing}', { firstName: 'Mariana' })).toBe('Olá, Mariana! {missing}');
    expect(interpolate('{a}-{b}', { a: null, b: 2 })).toBe('-2');
  });

  it('uses default vars, plural variants and falls back to the key', () => {
    const t = createTranslator(
      { 'x.greeting': 'Bem-vinda à {clinic}', 'x.count.one': '{count} pendência', 'x.count.other': '{count} pendências' },
      { clinic: 'Clínica Aurora' },
    );
    expect(t('x.greeting')).toBe('Bem-vinda à Clínica Aurora');
    expect(t('x.greeting', { clinic: 'Outra' })).toBe('Bem-vinda à Outra');
    expect(t.plural('x.count', 1)).toBe('1 pendência');
    expect(t.plural('x.count', 2)).toBe('2 pendências');
    expect(t('does.not.exist')).toBe('does.not.exist');
    expect(t.has('x.greeting')).toBe(true);
  });

  it('useT resolves module keys and tenant overrides through the provider', () => {
    const modules: WebModuleDefinition[] = [
      { key: 'journey', i18n: { 'journey.title': 'Orientações', 'nav.home': 'Início (módulo)' } },
      { key: 'chat', i18n: { 'chat.title': 'Mensagens' } },
    ];
    function Probe() {
      const t = useT();
      return (
        <ul>
          <li>{t('journey.title')}</li>
          <li>{t('chat.title')}</li>
          <li>{t('nav.home')}</li>
          <li>{t('auth.login.subtitle')}</li>
        </ul>
      );
    }
    render(
      <I18nProvider modules={modules} copy={{ 'chat.title': 'Fale conosco' }} defaultVars={{ clinic: 'Fadel Clinic' }}>
        <Probe />
      </I18nProvider>,
    );
    expect(screen.getByText('Orientações')).toBeInTheDocument();
    expect(screen.getByText('Fale conosco')).toBeInTheDocument();
    expect(screen.getByText('Início (módulo)')).toBeInTheDocument();
    expect(screen.getByText('Acesse sua conta da Fadel Clinic.')).toBeInTheDocument();
  });

  it('lists every known key (core + modules) with defaults and source', () => {
    const keys = listKnownI18nKeys([{ key: 'agenda', i18n: { 'agenda.title': 'Minha agenda' } }]);
    const agenda = keys.find((k) => k.key === 'agenda.title');
    expect(agenda).toEqual({ key: 'agenda.title', defaultText: 'Minha agenda', source: 'agenda' });
    expect(keys.find((k) => k.key === 'auth.login.title')?.source).toBe('core');
    expect(keys.length).toBe(Object.keys(coreMessages).length + 1);
  });

  it('gives count-based core labels singular and plural forms (no “1 novos”, “1 não lidas”)', () => {
    // Counters that are not a quantity of things, so they need no plural form.
    const exempt = new Set<string>(['platform.tenants.moreDomains', 'platform.theme.texts.onlyChanged']);
    const missing = Object.entries(coreMessages)
      .filter(([key, text]) => /\{count\}/.test(text) && !/\.(one|other)$/.test(key) && !exempt.has(key))
      .map(([key]) => key);
    expect(missing).toEqual([]);
    const t = createTranslator(coreMessages);
    expect(t.plural('nav.badge', 1)).toBe('1 novo');
    expect(t.plural('nav.badge', 3)).toBe('3 novos');
    expect(t.plural('home.notificationsUnread', 1)).toBe('Notificações, 1 não lida');
    expect(t.plural('home.notificationsUnread', 2)).toBe('Notificações, 2 não lidas');
  });
});
