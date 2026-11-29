/**
 * Coordinates per-row async toggle writes without panel-wide locking.
 * Tracks optimistic `checked` overrides per key while queueing writes in order
 * so sibling switches stay interactive and concurrent multi-row clicks never race.
 */
export interface ToggleCoordinator {
  run: (key: string, next: boolean, task: () => Promise<void>) => Promise<void>;
  snapshot: () => Record<string, boolean>;
  dispose: () => void;
}

export function createToggleCoordinator(
  onChange: (optimistic: Record<string, boolean>) => void,
): ToggleCoordinator {
  let optimistic: Record<string, boolean> = {};
  const inFlight = new Set<string>();
  let queue: Promise<void> = Promise.resolve();
  let disposed = false;

  const publish = (nextState: Record<string, boolean>) => {
    optimistic = nextState;
    if (!disposed) onChange(nextState);
  };

  const run = (key: string, next: boolean, task: () => Promise<void>) => {
    if (inFlight.has(key)) return Promise.resolve();
    inFlight.add(key);
    publish({ ...optimistic, [key]: next });

    const step = queue.then(async () => {
      try {
        await task();
      } finally {
        inFlight.delete(key);
        if (Object.prototype.hasOwnProperty.call(optimistic, key)) {
          const rest = { ...optimistic };
          delete rest[key];
          publish(rest);
        }
      }
    });
    queue = step.catch(() => undefined);
    return step;
  };

  return {
    run,
    snapshot: () => optimistic,
    dispose: () => {
      disposed = true;
    },
  };
}
