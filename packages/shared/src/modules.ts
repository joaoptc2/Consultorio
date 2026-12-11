import { z } from 'zod';

/** Every module that exists in the codebase. To add a module see docs/MODULES.md ("Como criar um módulo novo"). */
export const MODULE_KEYS = ['journey', 'chat', 'agenda', 'whatsapp'] as const;
export type ModuleKey = (typeof MODULE_KEYS)[number];

export const ModuleKeySchema = z.enum(MODULE_KEYS);

export interface ModuleCatalogEntry {
  /** Display name (pt-BR) shown in the platform admin. */
  name: string;
  /** Short description (pt-BR). */
  description: string;
  /** Modules that must be enabled for the tenant before this one can be enabled. */
  dependsOn: ModuleKey[];
}

export const MODULE_CATALOG: Record<ModuleKey, ModuleCatalogEntry> = {
  journey: {
    name: 'Jornada do paciente',
    description:
      'Caso cirúrgico, etapas da jornada, orientações pré e pós-operatórias, exames exigidos e envio de exames pelo paciente.',
    dependsOn: [],
  },
  chat: {
    name: 'Mensagens',
    description: 'Conversa em tempo real entre o paciente e a equipe da clínica, com respostas rápidas e notificações.',
    dependsOn: [],
  },
  agenda: {
    name: 'Agenda cirúrgica',
    description:
      'Agenda de cirurgias, consultas e retornos por profissional, com confirmação pelo paciente e sincronização com o Google Agenda.',
    dependsOn: [],
  },
  whatsapp: {
    name: 'WhatsApp',
    description:
      'WhatsApp oficial (Cloud API da Meta) com o número da própria clínica: conversas do chat pelo WhatsApp, lembretes por modelos aprovados e consentimento registrado.',
    dependsOn: ['chat'],
  },
};

export function isModuleKey(value: unknown): value is ModuleKey {
  return typeof value === 'string' && (MODULE_KEYS as readonly string[]).includes(value);
}

/**
 * Topologically sorts module keys so dependencies come first (stable: keeps the input order
 * whenever possible). `extraDeps` lets callers add dependencies on top of the catalog.
 * Throws on unknown keys or dependency cycles.
 */
export function sortModulesByDependencies(
  keys: readonly ModuleKey[],
  extraDeps: Partial<Record<ModuleKey, readonly ModuleKey[]>> = {},
): ModuleKey[] {
  const wanted = new Set(keys);
  const depsOf = (key: ModuleKey): ModuleKey[] => {
    const deps = new Set<ModuleKey>([...(MODULE_CATALOG[key]?.dependsOn ?? []), ...(extraDeps[key] ?? [])]);
    return [...deps];
  };
  const result: ModuleKey[] = [];
  const state = new Map<ModuleKey, 'visiting' | 'done'>();
  const visit = (key: ModuleKey, path: ModuleKey[]): void => {
    if (!isModuleKey(key)) throw new Error(`Unknown module key "${String(key)}"`);
    const s = state.get(key);
    if (s === 'done') return;
    if (s === 'visiting') throw new Error(`Module dependency cycle: ${[...path, key].join(' -> ')}`);
    state.set(key, 'visiting');
    for (const dep of depsOf(key)) {
      if (!wanted.has(dep)) continue; // missing deps are validated by the caller
      visit(dep, [...path, key]);
    }
    state.set(key, 'done');
    result.push(key);
  };
  for (const key of keys) visit(key, []);
  return result;
}

/** Keys that depend (directly) on `key` according to the catalog. */
export function moduleDependents(key: ModuleKey): ModuleKey[] {
  return MODULE_KEYS.filter((k) => MODULE_CATALOG[k].dependsOn.includes(key));
}
