import { describe, expect, it, vi } from 'vitest';
import { RemoteBrowserStream, type CdpWebSocketLike } from './remoteBrowserStream';

function createMockCdpSocket() {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const sent: Array<{ id: number; method: string; params: Record<string, unknown> }> = [];
  const socket: CdpWebSocketLike = {
    readyState: 1,
    send(raw: string) {
      const parsed = JSON.parse(raw) as { id: number; method: string; params: Record<string, unknown> };
      sent.push(parsed);
      if (parsed.method !== 'Page.screencastFrameAck') {
        queueMicrotask(() => {
          emit('message', { data: JSON.stringify({ id: parsed.id, result: {} }) });
        });
      }
    },
    close() {
      socket.readyState = 3;
      emit('close', {});
    },
    addEventListener(type, listener) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(listener);
      if (type === 'open') {
        queueMicrotask(() => listener({}));
      }
    },
  };
  const emit = (type: string, event: unknown) => {
    for (const fn of listeners.get(type) ?? []) fn(event);
  };
  return { socket, sent, emit };
}

describe('RemoteBrowserStream CDP screencast & input forwarding', () => {
  it('starts screencast, acks frames, drops when backpressured, maps normalized taps/drags, and stops cleanly', async () => {
    const mock = createMockCdpSocket();
    const frames: unknown[] = [];
    const states: Array<{ active: boolean }> = [];
    let backpressured = false;

    const stream = new RemoteBrowserStream({
      browser: {
        listCdpPageTargets: async () => [
          {
            id: 'tab-1',
            title: 'Login Page',
            url: 'https://example.com/login',
            webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/tab-1',
          },
        ],
        activateCdpPageTarget: async () => true,
      },
      onFrame: (_deviceId, frame) => frames.push(frame),
      onStateChanged: (state) => states.push(state),
      isBackpressured: () => backpressured,
      createWebSocket: () => mock.socket,
    });

    const started = await stream.startStream({
      deviceId: 'dev-1',
      deviceName: 'Pixel 9',
      maxWidth: 1080,
      quality: 60,
    });
    expect(started.active).toBe(true);
    expect(mock.sent.some((c) => c.method === 'Page.startScreencast')).toBe(true);

    // Deliver a screencast frame -> must ack immediately and emit frame
    mock.emit('message', {
      data: JSON.stringify({
        method: 'Page.screencastFrame',
        params: {
          sessionId: 7,
          data: 'ZmFrZS1qcGVn',
          metadata: { deviceWidth: 1000, deviceHeight: 800 },
        },
      }),
    });
    expect(mock.sent.some((c) => c.method === 'Page.screencastFrameAck' && c.params.sessionId === 7)).toBe(true);
    expect(frames).toHaveLength(1);

    // Backpressured frame -> still acked to CDP, dropped before mobile send
    backpressured = true;
    mock.emit('message', {
      data: JSON.stringify({
        method: 'Page.screencastFrame',
        params: {
          sessionId: 8,
          data: 'ZmFrZS1qcGVn',
          metadata: { deviceWidth: 1000, deviceHeight: 800 },
        },
      }),
    });
    expect(mock.sent.some((c) => c.method === 'Page.screencastFrameAck' && c.params.sessionId === 8)).toBe(true);
    expect(frames).toHaveLength(1);

    // Normalized tap (0.5, 0.25) -> pixel (500, 200)
    await stream.sendInput('dev-1', { kind: 'tap', normX: 0.5, normY: 0.25 });
    const pressed = mock.sent.find(
      (c) => c.method === 'Input.dispatchMouseEvent' && c.params.type === 'mousePressed',
    );
    expect(pressed?.params.x).toBe(500);
    expect(pressed?.params.y).toBe(200);

    // Text insertion
    await stream.sendInput('dev-1', { kind: 'insert_text', text: '123456' });
    expect(mock.sent.some((c) => c.method === 'Input.insertText' && c.params.text === '123456')).toBe(true);

    // Unrelated device cannot inject input
    await expect(stream.sendInput('other-dev', { kind: 'tap', normX: 0.1, normY: 0.1 })).rejects.toThrow();

    // Stop stream sends Page.stopScreencast and resets state
    await stream.stopStream('dev-1');
    expect(mock.sent.some((c) => c.method === 'Page.stopScreencast')).toBe(true);
    expect(stream.getState().active).toBe(false);
    expect(states[states.length - 1]?.active).toBe(false);
  });

  it('lists targets cleanly when browser broker is absent', async () => {
    const stream = new RemoteBrowserStream({
      onFrame: vi.fn(),
      onStateChanged: vi.fn(),
    });
    expect(await stream.listTargets()).toEqual([]);
  });
});
