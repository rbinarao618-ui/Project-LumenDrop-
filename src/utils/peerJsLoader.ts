export const PEER_ID_PREFIX = 'lumendrop-';

export const TV_STREAM_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

export interface PeerDataConnection {
  readonly peer: string;
  readonly open: boolean;
  send(data: unknown): void;
  close(): void;
  on(event: 'open' | 'close', handler: () => void): void;
  on(event: 'data', handler: (data: unknown) => void): void;
  on(event: 'error', handler: (err: Error) => void): void;
}

export interface PeerMediaConnection {
  readonly peer: string;
  readonly peerConnection?: RTCPeerConnection;
  answer(stream?: MediaStream): void;
  close(): void;
  on(event: 'stream', handler: (stream: MediaStream) => void): void;
  on(event: 'close', handler: () => void): void;
  on(event: 'error', handler: (err: Error) => void): void;
}

export interface PeerCallOptions {
  metadata?: unknown;
  sdpTransform?: (sdp: string) => string;
}

export interface PeerInstance {
  readonly id: string;
  connect(peerId: string, options?: { reliable?: boolean }): PeerDataConnection;
  call(peerId: string, stream: MediaStream, options?: PeerCallOptions): PeerMediaConnection;
  destroy(): void;
  on(event: 'open', handler: (id: string) => void): void;
  on(event: 'connection', handler: (conn: PeerDataConnection) => void): void;
  on(event: 'call', handler: (call: PeerMediaConnection) => void): void;
  on(event: 'error', handler: (err: Error & { type?: string }) => void): void;
  on(event: 'disconnected' | 'close', handler: () => void): void;
  once(event: 'open', handler: (id: string) => void): void;
  once(event: 'error', handler: (err: Error & { type?: string }) => void): void;
}

export interface PeerConstructor {
  new (id?: string | PeerOptions, options?: PeerOptions): PeerInstance;
}

export interface PeerOptions {
  debug?: number;
  config?: RTCConfiguration;
}

declare global {
  interface Window {
    Peer?: PeerConstructor;
  }
}

const PEERJS_CDN_URL = 'https://unpkg.com/peerjs@1.5.5/dist/peerjs.min.js';

let loadingPromise: Promise<PeerConstructor> | null = null;

export function loadPeerJs(): Promise<PeerConstructor> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('PeerJS requires a browser environment.'));
  }

  if (typeof window.Peer === 'function') {
    return Promise.resolve(window.Peer);
  }

  if (loadingPromise) {
    return loadingPromise;
  }

  loadingPromise = (async () => {
    try {
      const mod = await import('peerjs');
      const Ctor = (mod.default ?? mod.Peer) as unknown as PeerConstructor | undefined;
      if (typeof Ctor === 'function') {
        window.Peer = Ctor;
        return Ctor;
      }
    } catch {
      // Fall back to CDN script injection if module import is blocked
    }

    return await new Promise<PeerConstructor>((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>(`script[src="${PEERJS_CDN_URL}"]`);
      if (existing) {
        existing.addEventListener('load', () => {
          if (typeof window.Peer === 'function') {
            resolve(window.Peer);
          } else {
            loadingPromise = null;
            reject(new Error('PeerJS failed to initialize.'));
          }
        });
        existing.addEventListener('error', () => {
          loadingPromise = null;
          reject(new Error('Unable to load PeerJS.'));
        });
        return;
      }

      const script = document.createElement('script');
      script.src = PEERJS_CDN_URL;
      script.async = true;
      script.crossOrigin = 'anonymous';
      script.onload = () => {
        if (typeof window.Peer === 'function') {
          resolve(window.Peer);
        } else {
          loadingPromise = null;
          reject(new Error('PeerJS did not expose window.Peer.'));
        }
      };
      script.onerror = () => {
        loadingPromise = null;
        reject(new Error('Unable to load PeerJS.'));
      };
      document.head.appendChild(script);
    });
  })();

  return loadingPromise;
}
