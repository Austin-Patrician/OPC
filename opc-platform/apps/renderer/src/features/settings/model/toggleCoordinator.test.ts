import { describe, expect, it } from 'vitest';
import { createToggleCoordinator } from './toggleCoordinator';

describe('createToggleCoordinator', () => {
  it('optimistically updates only the toggled key, serializes writes, and ignores duplicate re-clicks', async () => {
    let currentState: Record<string, boolean> = {};
    const coordinator = createToggleCoordinator((next) => {
      currentState = next;
    });

    const events: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const p1 = coordinator.run('openai:gpt-image-2.6-flare', true, async () => {
      events.push('start:a');
      await firstGate;
      events.push('end:a');
    });

    // Duplicate click on the in-flight key is ignored, while a sibling row queues cleanly.
    const pDup = coordinator.run('openai:gpt-image-2.6-flare', false, async () => {
      events.push('dup:a');
    });
    const p2 = coordinator.run('openai:gpt-image-2.6-sunburst', true, async () => {
      events.push('start:b');
      events.push('end:b');
    });

    expect(currentState).toEqual({
      'openai:gpt-image-2.6-flare': true,
      'openai:gpt-image-2.6-sunburst': true,
    });
    await Promise.resolve();
    expect(events).toEqual(['start:a']);

    releaseFirst();
    await Promise.all([p1, pDup, p2]);

    expect(events).toEqual(['start:a', 'end:a', 'start:b', 'end:b']);
    expect(currentState).toEqual({});
  });

  it('clears the optimistic override even if the toggle write rejects', async () => {
    let currentState: Record<string, boolean> = {};
    const coordinator = createToggleCoordinator((next) => {
      currentState = next;
    });

    await expect(
      coordinator.run('openai:gpt-image-1', true, async () => {
        expect(currentState).toEqual({ 'openai:gpt-image-1': true });
        throw new Error('ipc failed');
      }),
    ).rejects.toThrow('ipc failed');

    expect(currentState).toEqual({});
  });
});
