/** Summary printed by `seed.js` / `demo-data.sh` (rehearsal RH-2): who is staff, who is a patient. */
import { describe, expect, it } from 'vitest';
import type { SeedResult } from './demo-seed.js';
import { formatSeedSummary } from './seed-summary.js';

const result: SeedResult = {
  skipped: false,
  password: 'Senha-Aleatoria-1',
  tenants: [
    {
      slug: 'fadel',
      name: 'Fadel Clinic',
      id: 't1',
      domains: ['fadel.203-0-113-10.sslip.io'],
      modules: ['journey', 'chat', 'agenda', 'whatsapp'],
      accounts: [
        { email: 'admin@fadel.demo', role: 'admin', jobTitle: 'Gestora da clínica' },
        { email: 'samir@fadel.demo', role: 'doctor', jobTitle: 'Cirurgião plástico' },
        { email: 'ana@fadel.demo', role: 'staff', jobTitle: 'Atendimento' },
        { email: 'mariana@fadel.demo', role: 'patient' },
        { email: 'juliana@fadel.demo', role: 'patient' },
      ],
    },
    { slug: 'aurora', name: 'Clínica Aurora', id: 't2', domains: [], modules: ['journey'], accounts: [{ email: 'luisa@aurora.demo', role: 'patient' }] },
  ],
};

const prod = { isProduction: true, platformHost: 'painel.203-0-113-10.sslip.io', platformAdminEmail: 'admin@plataforma.demo' };

describe('formatSeedSummary', () => {
  it('separates staff (with role and job title) from patients, with the clinic address and module names', () => {
    const text = formatSeedSummary(result, { ...prod, givenDomains: ['fadel.203-0-113-10.sslip.io'] }).join('\n');
    expect(text).toContain('Senha de TODAS as contas: Senha-Aleatoria-1');
    expect(text).toContain('Painel da plataforma (operador): https://painel.203-0-113-10.sslip.io/plataforma\n  admin@plataforma.demo');
    expect(text).toContain('Fadel Clinic: https://fadel.203-0-113-10.sslip.io');
    expect(text).toContain('Módulos: Jornada do paciente, Mensagens, Agenda cirúrgica, WhatsApp');
    expect(text).toMatch(/Equipe[^\n]*\n {4}admin@fadel\.demo — Administrador\(a\), Gestora da clínica\n {4}samir@fadel\.demo — Médico\(a\) \/ Profissional, Cirurgião plástico\n {4}ana@fadel\.demo — Atendimento\n/);
    expect(text).toMatch(/Pacientes[^\n]*\n {4}mariana@fadel\.demo, juliana@fadel\.demo\n/);
    // A patient is never listed as staff.
    expect(text).not.toMatch(/mariana@fadel\.demo —/);
    expect(text).toContain('Clínica Aurora: sem domínio');
  });

  it('asks for DNS records only for real domains (sslip.io / nip.io already resolve)', () => {
    const wildcard = formatSeedSummary(result, { ...prod, givenDomains: ['fadel.203-0-113-10.sslip.io', 'aurora.203-0-113-10.nip.io'] }).join('\n');
    expect(wildcard).not.toContain('Aponte o DNS');
    expect(wildcard).toContain('Guarde a senha acima');
    const real = formatSeedSummary(result, { ...prod, givenDomains: ['clinica.seudominio.com.br'] }).join('\n');
    expect(real).toContain('Aponte o DNS (registro A) de cada domínio próprio');
  });

  it('development: links to the Vite dev server and no production warnings', () => {
    const dev = { ...result, tenants: [{ ...result.tenants[0]!, domains: ['localhost', 'fadel.localhost'] }] };
    const text = formatSeedSummary(dev, { isProduction: false, platformHost: 'plataforma.localhost', platformAdminEmail: 'admin@plataforma.demo', givenDomains: [] }).join('\n');
    expect(text).toContain('Fadel Clinic: http://fadel.localhost:5173');
    expect(text).toContain('Outros endereços: http://localhost:5173');
    expect(text).not.toContain('Guarde a senha');
  });
});
