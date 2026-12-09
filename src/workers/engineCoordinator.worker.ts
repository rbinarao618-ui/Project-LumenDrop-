/// <reference lib="webworker" />

export interface WorkerAudioPayload {
  type: 'AUDIO_FRAME';
  freqData: Uint8Array;
  sampleRate: number;
  dtMs: number;
}

export interface WorkerPerfPayload {
  type: 'PERF_SAMPLE';
  frameTimeMs: number;
  targetFps: number;
  dynamicResolution: boolean;
  baseScale: number;
  minScale: number;
  maxScale: number;
}

export interface WorkerResetPayload {
  type: 'RESET';
  baseScale: number;
}

export type CoordinatorInboundMessage =
  | WorkerAudioPayload
  | WorkerPerfPayload
  | WorkerResetPayload;

export interface CoordinatorOutboundAudio {
  type: 'AUDIO_FEATURES';
  bass: number;
  mid: number;
  treble: number;
  energy: number;
  spectralFlux: number;
  beatImpulse: number;
  isBeat: boolean;
  cpuWorkerMs: number;
}

export interface CoordinatorOutboundRes {
  type: 'DYNAMIC_SCALE';
  recommendedScale: number;
  smoothedFrameMs: number;
  cpuWorkerMs: number;
}

export type CoordinatorOutboundMessage = CoordinatorOutboundAudio | CoordinatorOutboundRes;

let prevSpectrum: Float32Array | null = null;
let fluxHistory: Float32Array = new Float32Array(24);
let fluxIdx = 0;
let fluxCount = 0;
let beatImpulse = 0;
let lastBeatAtMs = 0;
let elapsedWorkerTimeMs = 0;

// Dynamic resolution controller state (PID-style damped feedback with hysteresis)
let smoothedFrameMs = 16.67;
let currentDynamicScale = 0.67;
let cooldownFrames = 0;

function computeBandEnergy(
  freqData: Uint8Array,
  sampleRate: number,
  lowHz: number,
  highHz: number
): number {
  const binCount = freqData.length;
  if (binCount === 0) return 0;
  const nyquist = Math.max(8000, sampleRate * 0.5);
  const hzPerBin = nyquist / binCount;
  const startBin = Math.max(0, Math.floor(lowHz / hzPerBin));
  const endBin = Math.min(binCount - 1, Math.ceil(highHz / hzPerBin));
  if (endBin < startBin) return 0;

  let sum = 0;
  let count = 0;
  for (let i = startBin; i <= endBin; i++) {
    sum += freqData[i] / 255;
    count++;
  }
  return count > 0 ? sum / count : 0;
}

self.onmessage = (event: MessageEvent<CoordinatorInboundMessage>) => {
  const msg = event.data;
  const tStart = performance.now();

  if (msg.type === 'RESET') {
    currentDynamicScale = Math.max(0.33, Math.min(1.0, msg.baseScale));
    smoothedFrameMs = 16.67;
    cooldownFrames = 0;
    beatImpulse = 0;
    return;
  }

  if (msg.type === 'AUDIO_FRAME') {
    const { freqData, sampleRate, dtMs } = msg;
    elapsedWorkerTimeMs += Math.max(1, dtMs);

    if (!prevSpectrum || prevSpectrum.length !== freqData.length) {
      prevSpectrum = new Float32Array(freqData.length);
    }

    const bass = computeBandEnergy(freqData, sampleRate, 20, 240);
    const mid = computeBandEnergy(freqData, sampleRate, 240, 3200);
    const treble = computeBandEnergy(freqData, sampleRate, 3200, 14000);
    const energy = bass * 0.48 + mid * 0.34 + treble * 0.18;

    // Spectral flux (positive half-wave rectified difference)
    let flux = 0;
    const len = freqData.length;
    for (let i = 0; i < len; i++) {
      const mag = freqData[i] / 255;
      const diff = mag - prevSpectrum[i];
      if (diff > 0) flux += diff;
      prevSpectrum[i] = mag;
    }
    const normalizedFlux = Math.min(1, flux / Math.max(1, len * 0.14));

    fluxHistory[fluxIdx] = normalizedFlux;
    fluxIdx = (fluxIdx + 1) % fluxHistory.length;
    fluxCount = Math.min(fluxHistory.length, fluxCount + 1);

    let avgFlux = 0;
    for (let i = 0; i < fluxCount; i++) {
      avgFlux += fluxHistory[i];
    }
    avgFlux = fluxCount > 0 ? avgFlux / fluxCount : 0;

    const isBeat =
      normalizedFlux > Math.max(0.11, avgFlux * 1.48) &&
      bass > 0.28 &&
      elapsedWorkerTimeMs - lastBeatAtMs > 180;

    if (isBeat) {
      lastBeatAtMs = elapsedWorkerTimeMs;
      beatImpulse = 1.0;
    } else {
      const decay = Math.exp(-Math.max(1, dtMs) / 175);
      beatImpulse *= decay;
    }

    const cpuWorkerMs = performance.now() - tStart;
    const reply: CoordinatorOutboundAudio = {
      type: 'AUDIO_FEATURES',
      bass,
      mid,
      treble,
      energy,
      spectralFlux: normalizedFlux,
      beatImpulse,
      isBeat,
      cpuWorkerMs,
    };
    self.postMessage(reply);
    return;
  }

  if (msg.type === 'PERF_SAMPLE') {
    const {
      frameTimeMs,
      targetFps,
      dynamicResolution,
      baseScale,
      minScale,
      maxScale,
    } = msg;

    const clampedFrame = Math.max(1.5, Math.min(120, frameTimeMs));
    smoothedFrameMs = smoothedFrameMs * 0.86 + clampedFrame * 0.14;

    if (!dynamicResolution) {
      currentDynamicScale = Math.max(minScale, Math.min(maxScale, baseScale));
    } else {
      const targetBudgetMs = 1000 / Math.max(30, targetFps);
      if (cooldownFrames > 0) {
        cooldownFrames--;
      } else {
        // Hysteresis window: step down if > 108% budget, step up if < 74% budget
        if (smoothedFrameMs > targetBudgetMs * 1.08 && currentDynamicScale > minScale) {
          const step = smoothedFrameMs > targetBudgetMs * 1.35 ? 0.06 : 0.03;
          currentDynamicScale = Math.max(minScale, currentDynamicScale - step);
          cooldownFrames = 18;
        } else if (
          smoothedFrameMs < targetBudgetMs * 0.74 &&
          currentDynamicScale < Math.min(maxScale, baseScale)
        ) {
          currentDynamicScale = Math.min(Math.min(maxScale, baseScale), currentDynamicScale + 0.02);
          cooldownFrames = 30;
        }
      }
    }

    // Quantize to 2% increments to avoid constant render target reallocations
    const quantized = Math.round(currentDynamicScale * 50) / 50;
    const cpuWorkerMs = performance.now() - tStart;

    const reply: CoordinatorOutboundRes = {
      type: 'DYNAMIC_SCALE',
      recommendedScale: Math.max(minScale, Math.min(maxScale, quantized)),
      smoothedFrameMs,
      cpuWorkerMs,
    };
    self.postMessage(reply);
  }
};
