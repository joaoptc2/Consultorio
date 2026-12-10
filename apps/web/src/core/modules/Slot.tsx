import { Fragment, type ReactNode, useMemo } from 'react';
import { useEnabledModules } from './ModulesProvider';
import { collectSlot } from './registry';
import type { SlotName, SlotProps } from './types';

export interface SlotComponentProps<N extends SlotName> {
  name: N;
  props?: SlotProps[N];
  /** Wraps each contribution (e.g. a flex item). Receives the module key. */
  wrap?: (node: ReactNode, moduleKey: string) => ReactNode;
  /** Rendered when no enabled module contributes to the slot. */
  fallback?: ReactNode;
}

/**
 * Renders the contributions of ENABLED modules to a slot, in registry order; nothing when none.
 *
 * ```tsx
 * <Slot name="patient.actions" props={{ patientId }} />
 * ```
 */
export function Slot<N extends SlotName>({ name, props, wrap, fallback = null }: SlotComponentProps<N>) {
  const modules = useEnabledModules();
  const contributions = useMemo(() => collectSlot(modules, name), [modules, name]);
  if (contributions.length === 0) return <>{fallback}</>;
  return (
    <>
      {contributions.map(({ moduleKey, Component }) => {
        const node = <Component {...(props ?? {})} />;
        return <Fragment key={moduleKey}>{wrap ? wrap(node, moduleKey) : node}</Fragment>;
      })}
    </>
  );
}

/** True when at least one enabled module contributes to the slot (to hide empty containers). */
export function useHasSlot(name: SlotName): boolean {
  const modules = useEnabledModules();
  return useMemo(() => collectSlot(modules, name).length > 0, [modules, name]);
}
