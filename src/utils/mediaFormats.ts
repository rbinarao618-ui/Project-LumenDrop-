export interface RecordingFormat {
  mimeType: string;
  extension: 'mp4' | 'webm';
  label: string;
}

const MIME_CANDIDATES: Array<{ mimeType: string; extension: 'mp4' | 'webm'; label: string }> = [
  {
    mimeType: 'video/mp4;codecs=avc1,mp4a.40.2',
    extension: 'mp4',
    label: 'MP4 (H.264 / AAC)',
  },
  {
    mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    extension: 'mp4',
    label: 'MP4 (H.264 Baseline)',
  },
  {
    mimeType: 'video/mp4',
    extension: 'mp4',
    label: 'MP4',
  },
  {
    mimeType: 'video/webm;codecs=vp9,opus',
    extension: 'webm',
    label: 'WebM (VP9 / Opus)',
  },
  {
    mimeType: 'video/webm;codecs=vp8,opus',
    extension: 'webm',
    label: 'WebM (VP8 / Opus)',
  },
  {
    mimeType: 'video/webm',
    extension: 'webm',
    label: 'WebM',
  },
];

export function detectBestRecordingFormat(): RecordingFormat {
  if (typeof MediaRecorder === 'undefined') {
    return {
      mimeType: '',
      extension: 'webm',
      label: 'Unsupported',
    };
  }

  for (const candidate of MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(candidate.mimeType)) {
        return candidate;
      }
    } catch {
      // Ignore browser-specific TypeError on malformed codec strings
    }
  }

  return {
    mimeType: '',
    extension: 'webm',
    label: 'Browser Default',
  };
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '0:00';
  }
  const totalSeconds = Math.floor(seconds);
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function formatRecordingTimer(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '00:00';
  }
  const totalSeconds = Math.floor(seconds);
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

export function buildExportFilename(
  trackName: string | undefined,
  resolutionShortLabel: string,
  fps: number,
  extension: 'mp4' | 'webm'
): string {
  const baseName = (trackName ?? 'lumendrop-visual')
    .replace(/\.[^/.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

  const safeBase = baseName || 'lumendrop-visual';
  const safeRes = resolutionShortLabel.replace(/[^a-z0-9]/gi, '').toLowerCase();
  const timestamp = new Date().toISOString().slice(11, 19).replace(/:/g, '');
  return `${safeBase}-${safeRes}-${fps}fps-${timestamp}.${extension}`;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  // Delay revocation slightly so mobile Chrome/Android download manager finishes grabbing the blob
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 4000);
}
