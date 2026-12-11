import type { ReactNode } from 'react';
import { useMatches } from 'react-router';
import { useT } from '../i18n/I18nProvider';
import type { Translate } from '../i18n/translator';
import type { NavItem, RouteLayoutHandle } from '../modules/types';
import { CountBadge } from '../ui/Badge';

/** Nav labels may be i18n keys (so tenants can override them via `theme.copy`) or plain text. */
export function navLabel(t: Translate, label: string): string {
  return t.has(label) ? t(label) : label;
}

function HookBadge({ useBadge, render }: { useBadge: () => number | undefined; render: (count: number | undefined) => ReactNode }) {
  const count = useBadge();
  return <>{render(count)}</>;
}

/** Accent count with a pluralised screen-reader label (“1 novo”, “3 novos”). */
function DefaultBadge({ count }: { count: number | undefined }) {
  const t = useT();
  return <CountBadge count={count} label={count ? t.plural('nav.badge', count) : undefined} />;
}

/** Calls `item.useBadge` (a hook) inside its own component, keeping hook order stable. */
export function NavItemBadge({
  item,
  render,
}: {
  item: NavItem;
  render?: (count: number | undefined) => ReactNode;
}) {
  const r = render ?? ((count: number | undefined) => <DefaultBadge count={count} />);
  if (!item.useBadge) return null;
  return <HookBadge useBadge={item.useBadge} render={r} />;
}

/** Layout flags from the deepest matched route `handle.layout`. */
export function useRouteLayout(): NonNullable<RouteLayoutHandle['layout']> {
  const matches = useMatches();
  for (let i = matches.length - 1; i >= 0; i--) {
    const handle = matches[i]?.handle as RouteLayoutHandle | undefined;
    if (handle?.layout) return handle.layout;
  }
  return {};
}
