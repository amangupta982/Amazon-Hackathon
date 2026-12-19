export type SyncTransport = 'appsync-ws' | 'polling';

export interface RealtimeSyncOptions {
  intervalMs?: number;
  onSync: () => void;
}

const WS_URL = import.meta.env.VITE_APPSYNC_WS_URL as string | undefined;
const CHANNEL_NAME = 'blanket-run-live-sync';

/**
 * Broadcasts a local state mutation across tabs/components immediately.
 */
export function notifyRealtimeChange(event: string): void {
  if (typeof BroadcastChannel !== 'undefined') {
    const ch = new BroadcastChannel(CHANNEL_NAME);
    ch.postMessage({ event, ts: Date.now() });
    ch.close();
  }
}

/**
 * Subscribes to live claim status & `needs_review` updates via AppSync/WebSocket
 * when `VITE_APPSYNC_WS_URL` is configured, and via periodic polling +
 * BroadcastChannel so updates appear without refreshing the page.
 */
export function startRealtimeSync({
  intervalMs = 4000,
  onSync,
}: RealtimeSyncOptions): { transport: SyncTransport; stop: () => void } {
  let ws: WebSocket | null = null;
  let transport: SyncTransport = 'polling';

  if (WS_URL) {
    try {
      ws = new WebSocket(WS_URL);
      transport = 'appsync-ws';
      ws.onmessage = () => {
        onSync();
      };
      ws.onerror = () => {
        // Polling fallback below keeps updates flowing
      };
    } catch {
      transport = 'polling';
    }
  }

  const timer = window.setInterval(() => {
    onSync();
  }, intervalMs);

  let bc: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    bc = new BroadcastChannel(CHANNEL_NAME);
    bc.onmessage = () => {
      onSync();
    };
  }

  return {
    transport,
    stop: () => {
      window.clearInterval(timer);
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.close();
      }
      if (bc) {
        bc.close();
      }
    },
  };
}
