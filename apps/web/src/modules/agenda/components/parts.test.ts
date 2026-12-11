import { EVENT_TEXT_COLORS } from '@jornada/shared';
import { describe, expect, it } from 'vitest';
import { KIND_ITEM_CLASSES } from './parts';

const kebab = (key: string) => key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);

describe('agenda event text colors', () => {
  it('use the same color-mix recipes the appearance editor checks (EVENT_TEXT_COLORS)', () => {
    const classes: Record<string, string> = {
      eventConsultText: KIND_ITEM_CLASSES.consult.box,
      eventConsultDetail: KIND_ITEM_CLASSES.consult.detail,
      eventReturnText: KIND_ITEM_CLASSES.return.box,
      eventReturnDetail: KIND_ITEM_CLASSES.return.detail,
    };
    for (const spec of EVENT_TEXT_COLORS) {
      const recipe = `text-[color:color-mix(in_oklab,var(--jr-${kebab(spec.mix)})_${spec.weight}%,var(--jr-${kebab(spec.base)}))]`;
      expect(classes[spec.id]).toContain(recipe);
      expect(classes[spec.id]!.includes(`bg-${kebab(spec.bg)}`) || spec.id.endsWith('Detail')).toBe(true);
    }
  });
});
