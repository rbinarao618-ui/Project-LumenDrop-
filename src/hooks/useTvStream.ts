import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  loadPeerJs,
  PEER_ID_PREFIX,
  TV_STREAM_ICE_SERVERS,
  type PeerDataConnection,
  type PeerInstance,
  type PeerMediaConnection,
} from '../utils/peerJsLoader';

export type TvStreamStatus = 'idle' | 'starting' | 'waiting' | 'connected' | 'error';
export type TvStreamFps = 24 | 30;

export interface TvStreamControls {
  status: TvStreamStatus;
  roomCode: string;
  peerId: string;
  connectedTvPeerId: string | null;
  streamFps: TvStreamFps;
  setStreamFps: (fps: TvStreamFps) => void;
  includeAudio: boolean;
  setIncludeAudio: (include: boolean) => void;
  isStreaming: boolean;
  isTvConnected: boolean;
  badgeVisible: boolean;
  error: string | null;
  startStream: () => Promise<void>;
  stopStream: () => void;
  toggleStream: () => Promise<void>;
  regenerateCode: () => Promise<void>;
  callTargetPeer: (targetInput: string) => Promise<void>;
  clearError: () => void;
}

const STREAM_WIDTH = 1280;
const STREAM_HEIGHT = 720;
const MAX_VIDEO_BITRATE_BPS = 2_000_000;
const MAX_VIDEO_BANDWIDTH_KBPS = 2000;

function generateFourDigitCode(): string {
  return String(Math.floor(1000 + Math.random() * 9000));
}

function parseIncomingPayload(raw: unknown): { type?: unknown; tvPeerId?: unknown } | null {
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object') return null;
  return obj as { type?: unknown; tvPeerId?: unknown };
}

/**
 * Reorders the video m-line payload types so H.264 is prioritized first
 * and caps the video media bandwidth at 2000 kbps (2 Mbps).
 */
function preferH264AndCap2MbpsSdp(sdp: string): string {
  const lines = sdp.split('\r\n');
  const mVideoIdx = lines.findIndex((line) => line.startsWith('m=video '));
  if (mVideoIdx === -1) return sdp;

  let mSectionEnd = lines.length;
  for (let i = mVideoIdx + 1; i < lines.length; i++) {
    if (lines[i].startsWith('m=')) {
      mSectionEnd = i;
      break;
    }
  }

  const h264Payloads: string[] = [];
  for (let i = mVideoIdx + 1; i < mSectionEnd; i++) {
    const match = lines[i].match(/^a=rtpmap:(\d+)\s+H264\/90000/i);
    if (match?.[1]) {
      h264Payloads.push(match[1]);
    }
  }

  if (h264Payloads.length > 0) {
    const parts = lines[mVideoIdx].split(' ');
    if (parts.length > 3) {
      const header = parts.slice(0, 3);
      const payloads = parts.slice(3);
      const h264Set = new Set(h264Payloads);
      const prioritized = [
        ...payloads.filter((pt) => h264Set.has(pt)),
        ...payloads.filter((pt) => !h264Set.has(pt)),
      ];
      lines[mVideoIdx] = [...header, ...prioritized].join(' ');
    }
  }

  const filteredSection: string[] = [];
  let insertedBandwidth = false;
  for (let i = mVideoIdx; i < mSectionEnd; i++) {
    const line = lines[i];
    if (line.startsWith('b=AS:') || line.startsWith('b=TIAS:')) {
      continue;
    }
    filteredSection.push(line);
    if (!insertedBandwidth && line.startsWith('c=IN ')) {
      filteredSection.push(`b=AS:${MAX_VIDEO_BANDWIDTH_KBPS}`);
      insertedBandwidth = true;
    }
  }
  if (!insertedBandwidth && filteredSection.length > 0) {
    filteredSection.splice(1, 0, `b=AS:${MAX_VIDEO_BANDWIDTH_KBPS}`);
  }

  return [
    ...lines.slice(0, mVideoIdx),
    ...filteredSection,
    ...lines.slice(mSectionEnd),
  ].join('\r\n');
}

function applyH264CodecAndBitrate(pc: RTCPeerConnection | undefined | null, fps: TvStreamFps): void {
  if (!pc) return;

  try {
    if (typeof RTCRtpSender !== 'undefined' && typeof RTCRtpSender.getCapabilities === 'function') {
      const capabilities = RTCRtpSender.getCapabilities('video');
      if (capabilities?.codecs) {
        const h264Codecs = capabilities.codecs.filter(
          (codec) => codec.mimeType.toLowerCase() === 'video/h264'
        );
        const otherCodecs = capabilities.codecs.filter(
          (codec) => codec.mimeType.toLowerCase() !== 'video/h264'
        );
        if (h264Codecs.length > 0) {
          for (const transceiver of pc.getTransceivers()) {
            if (
              transceiver.sender.track?.kind === 'video' &&
              typeof transceiver.setCodecPreferences === 'function'
            ) {
              transceiver.setCodecPreferences([...h264Codecs, ...otherCodecs]);
            }
          }
        }
      }
    }
  } catch {
    // Codec preference override not supported; SDP transform handles H.264 priority
  }

  try {
    const videoSender = pc.getSenders().find((sender) => sender.track?.kind === 'video');
    if (videoSender && typeof videoSender.getParameters === 'function') {
      const params = videoSender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.encodings[0].maxBitrate = MAX_VIDEO_BITRATE_BPS;
      params.encodings[0].maxFramerate = fps;
      void videoSender.setParameters(params).catch(() => {});
    }
  } catch {
    // Ignore parameter restriction
  }
}

interface UseTvStreamOptions {
  ensureAudioStream?: () => Promise<MediaStream | null>;
}

export function useTvStream(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  options: UseTvStreamOptions = {}
): TvStreamControls {
  const [status, setStatus] = useState<TvStreamStatus>('idle');
  const [roomCode, setRoomCode] = useState<string>('');
  const [connectedTvPeerId, setConnectedTvPeerId] = useState<string | null>(null);
  const [streamFps, setStreamFps] = useState<TvStreamFps>(24);
  const [includeAudio, setIncludeAudio] = useState<boolean>(false);
  const [badgeVisible, setBadgeVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const peerRef = useRef<PeerInstance | null>(null);
  const dataConnsRef = useRef<Set<PeerDataConnection>>(new Set());
  const mediaCallsRef = useRef<Set<PeerMediaConnection>>(new Set());
  const calledTvPeersRef = useRef<Set<string>>(new Set());
  const captureStreamRef = useRef<MediaStream | null>(null);
  const pumpIntervalRef = useRef<number | null>(null);
  const fadeTimerRef = useRef<number | null>(null);

  const ensureAudioStreamRef = useRef(options.ensureAudioStream);
  ensureAudioStreamRef.current = options.ensureAudioStream;

  const clearFadeTimer = useCallback(() => {
    if (fadeTimerRef.current !== null) {
      window.clearTimeout(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }
  }, []);

  const stopOffscreenCapture = useCallback(() => {
    if (pumpIntervalRef.current !== null) {
      window.clearInterval(pumpIntervalRef.current);
      pumpIntervalRef.current = null;
    }
    if (captureStreamRef.current) {
      captureStreamRef.current.getTracks().forEach((track) => track.stop());
      captureStreamRef.current = null;
    }
  }, []);

  const teardownPeer = useCallback(() => {
    clearFadeTimer();

    for (const conn of dataConnsRef.current) {
      try {
        conn.close();
      } catch {
        // Ignore close error
      }
    }
    dataConnsRef.current.clear();

    for (const call of mediaCallsRef.current) {
      try {
        call.close();
      } catch {
        // Ignore close error
      }
    }
    mediaCallsRef.current.clear();
    calledTvPeersRef.current.clear();

    stopOffscreenCapture();

    if (peerRef.current) {
      try {
        peerRef.current.destroy();
      } catch {
        // Ignore destroy error
      }
      peerRef.current = null;
    }
    setConnectedTvPeerId(null);
  }, [clearFadeTimer, stopOffscreenCapture]);

  const stopStream = useCallback(() => {
    teardownPeer();
    setStatus('idle');
    setRoomCode('');
    setBadgeVisible(false);
    setError(null);
  }, [teardownPeer]);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const initiateStreamCall = useCallback(
    (peer: PeerInstance, targetTvPeerId: string, fps: TvStreamFps) => {
      if (peerRef.current !== peer || !targetTvPeerId || calledTvPeersRef.current.has(targetTvPeerId)) {
        return;
      }
      const activeStream = captureStreamRef.current;
      if (!activeStream) return;

      calledTvPeersRef.current.add(targetTvPeerId);

      const call = peer.call(targetTvPeerId, activeStream, {
        sdpTransform: preferH264AndCap2MbpsSdp,
      });
      mediaCallsRef.current.add(call);
      applyH264CodecAndBitrate(call.peerConnection, fps);

      const markConnected = () => {
        if (peerRef.current !== peer) return;
        setConnectedTvPeerId(targetTvPeerId);
        setStatus('connected');
        clearFadeTimer();
        fadeTimerRef.current = window.setTimeout(() => {
          setBadgeVisible(false);
        }, 900);
      };

      if (call.peerConnection) {
        const pc = call.peerConnection;
        const onPcChange = () => {
          if (
            pc.connectionState === 'connected' ||
            pc.iceConnectionState === 'connected' ||
            pc.iceConnectionState === 'completed'
          ) {
            applyH264CodecAndBitrate(pc, fps);
            markConnected();
          }
        };
        pc.addEventListener('connectionstatechange', onPcChange);
        pc.addEventListener('iceconnectionstatechange', onPcChange);
      }

      call.on('close', () => {
        mediaCallsRef.current.delete(call);
        calledTvPeersRef.current.delete(targetTvPeerId);
        if (peerRef.current === peer && mediaCallsRef.current.size === 0) {
          setConnectedTvPeerId(null);
          setStatus('waiting');
          setBadgeVisible(true);
        }
      });

      call.on('error', () => {
        mediaCallsRef.current.delete(call);
        calledTvPeersRef.current.delete(targetTvPeerId);
      });
    },
    [clearFadeTimer]
  );

  const startStream = useCallback(async () => {
    const sourceCanvas = canvasRef.current;
    if (!sourceCanvas) {
      setError('Visualizer canvas is not ready yet.');
      setStatus('error');
      return;
    }

    const offscreenCanvas = document.createElement('canvas');
    offscreenCanvas.width = STREAM_WIDTH;
    offscreenCanvas.height = STREAM_HEIGHT;
    const offscreenCtx = offscreenCanvas.getContext('2d', { alpha: false });
    if (!offscreenCtx || typeof offscreenCanvas.captureStream !== 'function') {
      setError('1280x720 offscreen stream capture is not supported in this browser.');
      setStatus('error');
      return;
    }

    teardownPeer();
    setError(null);
    setStatus('starting');

    const drawToOffscreen = () => {
      const liveSource = canvasRef.current;
      if (!liveSource || liveSource.width === 0 || liveSource.height === 0) return;

      offscreenCtx.fillStyle = '#000000';
      offscreenCtx.fillRect(0, 0, STREAM_WIDTH, STREAM_HEIGHT);

      const scale = Math.min(STREAM_WIDTH / liveSource.width, STREAM_HEIGHT / liveSource.height);
      const drawW = Math.round(liveSource.width * scale);
      const drawH = Math.round(liveSource.height * scale);
      const dx = Math.round((STREAM_WIDTH - drawW) / 2);
      const dy = Math.round((STREAM_HEIGHT - drawH) / 2);
      offscreenCtx.drawImage(liveSource, dx, dy, drawW, drawH);
    };

    try {
      const PeerCtor = await loadPeerJs();

      drawToOffscreen();
      pumpIntervalRef.current = window.setInterval(drawToOffscreen, Math.round(1000 / streamFps));

      const videoStream = offscreenCanvas.captureStream(streamFps);
      const videoTracks = videoStream.getVideoTracks();
      if (videoTracks.length === 0) {
        throw new Error('Could not capture video stream from offscreen canvas.');
      }

      let audioTracks: MediaStreamTrack[] = [];
      if (includeAudio && ensureAudioStreamRef.current) {
        try {
          const audioStream = await ensureAudioStreamRef.current();
          audioTracks = audioStream?.getAudioTracks() ?? [];
        } catch {
          audioTracks = [];
        }
      }

      captureStreamRef.current = new MediaStream([...videoTracks, ...audioTracks]);

      const openPeerWithCode = async (attempt = 0): Promise<void> => {
        const nextCode = generateFourDigitCode();
        const peerId = `${PEER_ID_PREFIX}${nextCode}`;
        const peer = new PeerCtor(peerId, {
          debug: 0,
          config: { iceServers: TV_STREAM_ICE_SERVERS },
        });
        peerRef.current = peer;

        peer.on('connection', (conn) => {
          dataConnsRef.current.add(conn);
          conn.on('data', (rawData) => {
            const payload = parseIncomingPayload(rawData);
            if (!payload) return;

            if (payload.type === 'READY_FOR_STREAM') {
              const targetId =
                typeof payload.tvPeerId === 'string' && payload.tvPeerId.trim()
                  ? payload.tvPeerId.trim()
                  : conn.peer;
              initiateStreamCall(peer, targetId, streamFps);
            }
          });
          conn.on('close', () => {
            dataConnsRef.current.delete(conn);
          });
        });

        await new Promise<void>((resolve, reject) => {
          const timeoutId = window.setTimeout(() => {
            reject(new Error('Timed out connecting to PeerJS signaling server.'));
          }, 9000);

          peer.once('open', () => {
            window.clearTimeout(timeoutId);
            if (peerRef.current === peer) {
              setRoomCode(nextCode);
              setStatus('waiting');
              setBadgeVisible(true);
            }
            resolve();
          });

          peer.once('error', (err) => {
            window.clearTimeout(timeoutId);
            if (err.type === 'unavailable-id' && attempt < 3) {
              try {
                peer.destroy();
              } catch {
                // Ignore
              }
              void openPeerWithCode(attempt + 1).then(resolve, reject);
              return;
            }
            reject(err);
          });
        });
      };

      await openPeerWithCode();
    } catch (err) {
      teardownPeer();
      setStatus('error');
      setRoomCode('');
      setBadgeVisible(false);
      setError(err instanceof Error ? err.message : 'Unable to start TV stream.');
    }
  }, [canvasRef, includeAudio, initiateStreamCall, streamFps, teardownPeer]);

  const callTargetPeer = useCallback(
    async (targetInput: string) => {
      const cleaned = targetInput.trim();
      if (!cleaned) {
        setError('Enter a 4-digit TV code or PeerJS ID.');
        return;
      }
      const targetPeerId = /^\d{4}$/.test(cleaned) ? `${PEER_ID_PREFIX}${cleaned}` : cleaned;

      if (!peerRef.current || status === 'idle' || status === 'error') {
        await startStream();
      }
      const peer = peerRef.current;
      if (!peer || !captureStreamRef.current) return;

      calledTvPeersRef.current.delete(targetPeerId);
      initiateStreamCall(peer, targetPeerId, streamFps);
    },
    [initiateStreamCall, startStream, status, streamFps]
  );

  const toggleStream = useCallback(async () => {
    if (status === 'starting' || status === 'waiting' || status === 'connected') {
      stopStream();
      return;
    }
    await startStream();
  }, [startStream, status, stopStream]);

  const regenerateCode = useCallback(async () => {
    await startStream();
  }, [startStream]);

  useEffect(() => {
    return () => {
      teardownPeer();
    };
  }, [teardownPeer]);

  return {
    status,
    roomCode,
    peerId: roomCode ? `${PEER_ID_PREFIX}${roomCode}` : '',
    connectedTvPeerId,
    streamFps,
    setStreamFps,
    includeAudio,
    setIncludeAudio,
    isStreaming: status === 'starting' || status === 'waiting' || status === 'connected',
    isTvConnected: status === 'connected',
    badgeVisible,
    error,
    startStream,
    stopStream,
    toggleStream,
    regenerateCode,
    callTargetPeer,
    clearError,
  };
}
