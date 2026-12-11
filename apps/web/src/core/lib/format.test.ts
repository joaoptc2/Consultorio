import { describe, expect, it } from 'vitest';
import { firstName, initials, nameWords } from './format';

describe('firstName()', () => {
  it('returns the first word of a plain name', () => {
    expect(firstName('Mariana Costa')).toBe('Mariana');
    expect(firstName('  Ana   ')).toBe('Ana');
    expect(firstName('')).toBe('');
    expect(firstName(null)).toBe('');
  });

  it('skips leading honorifics (staff dashboard greets “Samir”, not “Dr.”)', () => {
    expect(firstName('Dr. Samir Fádel')).toBe('Samir');
    expect(firstName('Dra. Helena Duarte')).toBe('Helena');
    expect(firstName('dra Helena')).toBe('Helena');
    expect(firstName('Prof. Dr. Carlos Lima')).toBe('Carlos');
    expect(firstName('Profa. Ana')).toBe('Ana');
    expect(firstName('Sr. João')).toBe('João');
    expect(firstName('Sra. Paula Antunes')).toBe('Paula');
  });

  it('keeps a word that only looks like a title when it is the whole name or not leading', () => {
    expect(firstName('Dra.')).toBe('Dra.');
    expect(firstName('Drauzio Varella')).toBe('Drauzio');
    expect(firstName('Ana Dra')).toBe('Ana');
  });
});

describe('initials()', () => {
  it('uses first and last name, ignoring honorifics and connectors', () => {
    expect(initials('Mariana Costa')).toBe('MC');
    expect(initials('Dr. Samir Fádel')).toBe('SF');
    expect(initials('Maria da Silva')).toBe('MS');
    expect(initials('Ana')).toBe('A');
    expect(initials('')).toBe('?');
  });
});

describe('nameWords()', () => {
  it('drops only the leading titles', () => {
    expect(nameWords('Dr. Samir Fádel')).toEqual(['Samir', 'Fádel']);
    expect(nameWords('Carla Dr. Mendes')).toEqual(['Carla', 'Dr.', 'Mendes']);
  });
});
