import { MODULE_CATALOG, ROLE_LABELS } from '@jornada/shared';
import type { SeedResult } from './demo-seed.js';

export interface SeedSummaryOptions {
  isProduction: boolean;
  /** PLATFORM_HOST (empty when unset). */
  platformHost: string;
  platformAdminEmail: string;
  /** Hosts given with `--domain` (DNS of real domains must point to this server). */
  givenDomains: readonly string[];
}

/** Hosts that already resolve to the IP written in the name: no DNS record to create. */
const WILDCARD_DNS_RE = /\.(sslip\.io|nip\.io)$/;

/**
 * Text printed by `seed.js` after creating the demo data (pt-BR, one line per array item): the
 * address and modules of each clinic, which accounts are staff (with role) and which are patients,
 * the shared password and, only for real domains, the DNS reminder.
 */
export function formatSeedSummary(result: SeedResult, opts: SeedSummaryOptions): string[] {
  const url = (host: string) => (opts.isProduction ? `https://${host}` : `http://${host}:5173`);
  const lines = ['', `Dados de demonstração criados. Senha de TODAS as contas: ${result.password}`, ''];
  lines.push(`Painel da plataforma (operador): ${opts.platformHost ? `${url(opts.platformHost)}/plataforma` : '/plataforma'}`);
  lines.push(`  ${opts.platformAdminEmail}`, '');
  for (const t of result.tenants) {
    const primary = t.domains.at(-1);
    lines.push(
      primary
        ? `${t.name}: ${url(primary)}`
        : `${t.name}: sem domínio — cadastre em /plataforma → clínica → Domínios (ou rode o seed com --domain)`,
    );
    if (t.domains.length > 1) lines.push(`  Outros endereços: ${t.domains.slice(0, -1).map(url).join(', ')}`);
    lines.push(`  Módulos: ${t.modules.map((m) => MODULE_CATALOG[m].name).join(', ')}`);
    lines.push('  Equipe (entra no mesmo endereço e abre o painel da clínica):');
    for (const a of t.accounts.filter((x) => x.role !== 'patient')) {
      const role = ROLE_LABELS[a.role];
      lines.push(`    ${a.email} — ${role}${a.jobTitle && a.jobTitle !== role ? `, ${a.jobTitle}` : ''}`);
    }
    lines.push('  Pacientes (abrem o app do paciente):');
    lines.push(`    ${t.accounts.filter((x) => x.role === 'patient').map((a) => a.email).join(', ')}`);
    lines.push('');
  }
  if (opts.isProduction) {
    if (opts.givenDomains.some((d) => !WILDCARD_DNS_RE.test(d))) {
      lines.push('Aponte o DNS (registro A) de cada domínio próprio acima para o IP deste servidor: o certificado HTTPS é emitido no primeiro acesso.');
    }
    lines.push('Guarde a senha acima: ela não é exibida de novo (para gerar outra: demo-data.sh --reset, que recria os dados).');
    lines.push('Antes de usar com pacientes reais, troque a senha ou desative as contas de demonstração.', '');
  }
  return lines;
}
