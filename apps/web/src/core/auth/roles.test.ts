import { describe, expect, it } from 'vitest';
import { homePathForRole, safeNextPath, safePlatformNext } from './roles';

describe('role redirects', () => {
  it('sends each role to its home', () => {
    expect(homePathForRole('patient')).toBe('/');
    expect(homePathForRole('staff')).toBe('/painel');
    expect(homePathForRole('doctor')).toBe('/painel');
    expect(homePathForRole('admin')).toBe('/painel');
  });

  it('accepts ?next= only inside the role area and same-origin', () => {
    expect(safeNextPath('/agenda', 'patient')).toBe('/agenda');
    expect(safeNextPath('/painel/agenda', 'patient')).toBe('/');
    expect(safeNextPath('/painel/pacientes/1', 'staff')).toBe('/painel/pacientes/1');
    expect(safeNextPath('/mensagens', 'staff')).toBe('/painel');
    expect(safeNextPath('//evil.example', 'patient')).toBe('/');
    expect(safeNextPath('https://evil.example', 'staff')).toBe('/painel');
    expect(safeNextPath('/entrar', 'patient')).toBe('/');
    expect(safeNextPath('/plataforma', 'admin')).toBe('/painel');
    expect(safeNextPath(null, 'patient')).toBe('/');
  });

  it('platform next stays under /plataforma', () => {
    expect(safePlatformNext('/plataforma/clinicas/1')).toBe('/plataforma/clinicas/1');
    expect(safePlatformNext('/painel')).toBe('/plataforma');
    expect(safePlatformNext('/plataforma/entrar')).toBe('/plataforma');
  });
});
