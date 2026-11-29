import { useCallback, useEffect, useRef, useState } from 'react';
import { createToggleCoordinator, type ToggleCoordinator } from './toggleCoordinator';

/**
 * Serializes row enable/disable switches per settings panel and tracks optimistic
 * `checked` states for only the toggled rows. Keeping row toggles separate from
 * the panel-wide `saving` state stops sibling switches in the table from dimming
 * or flashing on every click.
 */
export function useModelToggle() {
  const [optimistic, setOptimistic] = useState<Record<string, boolean>>({});
  const coordinatorRef = useRef<ToggleCoordinator | null>(null);
  if (!coordinatorRef.current) {
    coordinatorRef.current = createToggleCoordinator(setOptimistic);
  }

  useEffect(() => {
    const coordinator = coordinatorRef.current;
    return () => {
      coordinator?.dispose();
    };
  }, []);

  const checkedOf = useCallback(
    (key: string, serverChecked: boolean) =>
      Object.prototype.hasOwnProperty.call(optimistic, key) ? optimistic[key]! : serverChecked,
    [optimistic],
  );

  const runToggle = useCallback(
    (key: string, next: boolean, task: () => Promise<void>) =>
      coordinatorRef.current!.run(key, next, task),
    [],
  );

  return { checkedOf, runToggle };
}
