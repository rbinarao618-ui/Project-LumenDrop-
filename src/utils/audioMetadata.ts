import type { AudioTags } from '../types/visualizer';

const FILENAME_NOISE =
  /\s*[\[(](official\s*(music\s*)?video|audio|lyric\s*video|lyrics|hd|hq|remaster(ed)?|explicit|320\s*kbps|flac|feat\.?[^)\]]*)[\])]/gi;

export function parseStampFieldsFromFilename(filename: string): {
  artist: string;
  title: string;
} {
  const withoutExt = filename.replace(/\.[^/.]+$/, '').trim();
  const separatorIndex = withoutExt.indexOf(' - ');
  if (separatorIndex !== -1) {
    const artist = withoutExt.slice(0, separatorIndex).trim();
    const title = withoutExt.slice(separatorIndex + 3).trim();
    if (artist || title) {
      return {
        artist,
        title: title || withoutExt,
      };
    }
  }
  return {
    artist: '',
    title: withoutExt,
  };
}

export function parseTagsFromFilename(filename: string): AudioTags {
  const withoutExt = filename.replace(/\.[^/.]+$/, '');
  const cleaned = withoutExt
    .replace(/^\d{1,3}[\s._-]+/, '')
    .replace(FILENAME_NOISE, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const dashSplit = cleaned.split(/\s+[-–—]\s+/);
  if (dashSplit.length >= 2) {
    return {
      artist: dashSplit[0].trim(),
      title: dashSplit.slice(1).join(' - ').trim(),
    };
  }

  return {
    artist: '',
    title: cleaned || withoutExt,
  };
}

function decodeText(bytes: Uint8Array, encodingByte: number): string {
  try {
    if (encodingByte === 0) {
      return new TextDecoder('iso-8859-1').decode(bytes).replace(/\0+$/g, '').trim();
    }
    if (encodingByte === 1 || encodingByte === 2) {
      if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
        return new TextDecoder('utf-16le').decode(bytes.subarray(2)).replace(/\0+$/g, '').trim();
      }
      if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
        return new TextDecoder('utf-16be').decode(bytes.subarray(2)).replace(/\0+$/g, '').trim();
      }
      const enc = encodingByte === 2 ? 'utf-16be' : 'utf-16le';
      return new TextDecoder(enc).decode(bytes).replace(/\0+$/g, '').trim();
    }
    return new TextDecoder('utf-8').decode(bytes).replace(/\0+$/g, '').trim();
  } catch {
    return '';
  }
}

function parseId3v2(buf: Uint8Array): Partial<AudioTags> {
  if (buf.length < 10 || buf[0] !== 0x49 || buf[1] !== 0x44 || buf[2] !== 0x33) {
    return {};
  }

  const majorVersion = buf[3];
  const tagSize =
    ((buf[6] & 0x7f) << 21) |
    ((buf[7] & 0x7f) << 14) |
    ((buf[8] & 0x7f) << 7) |
    (buf[9] & 0x7f);

  const end = Math.min(buf.length, 10 + tagSize);
  let offset = 10;

  // Skip extended header if bit 6 is set
  if ((buf[5] & 0x40) !== 0 && offset + 4 <= end) {
    const extSize =
      majorVersion === 4
        ? ((buf[offset] & 0x7f) << 21) |
          ((buf[offset + 1] & 0x7f) << 14) |
          ((buf[offset + 2] & 0x7f) << 7) |
          (buf[offset + 3] & 0x7f)
        : (buf[offset] << 24) |
          (buf[offset + 1] << 16) |
          (buf[offset + 2] << 8) |
          buf[offset + 3];
    offset += Math.max(4, extSize);
  }

  const tags: Partial<AudioTags> = {};
  const headerSize = majorVersion === 2 ? 6 : 10;

  while (offset + headerSize <= end) {
    let frameId = '';
    let frameSize = 0;

    if (majorVersion === 2) {
      frameId = String.fromCharCode(buf[offset], buf[offset + 1], buf[offset + 2]);
      frameSize = (buf[offset + 3] << 16) | (buf[offset + 4] << 8) | buf[offset + 5];
    } else {
      frameId = String.fromCharCode(
        buf[offset],
        buf[offset + 1],
        buf[offset + 2],
        buf[offset + 3]
      );
      if (majorVersion === 4) {
        frameSize =
          ((buf[offset + 4] & 0x7f) << 21) |
          ((buf[offset + 5] & 0x7f) << 14) |
          ((buf[offset + 6] & 0x7f) << 7) |
          (buf[offset + 7] & 0x7f);
      } else {
        frameSize =
          (buf[offset + 4] << 24) |
          (buf[offset + 5] << 16) |
          (buf[offset + 6] << 8) |
          buf[offset + 7];
      }
    }

    if (!frameId || frameId.charCodeAt(0) === 0 || frameSize <= 0) {
      break;
    }

    const dataStart = offset + headerSize;
    const dataEnd = Math.min(end, dataStart + frameSize);

    if (dataStart < dataEnd) {
      const encoding = buf[dataStart];
      const payload = buf.subarray(dataStart + 1, dataEnd);

      if (frameId === 'TIT2' || frameId === 'TT2') {
        tags.title = decodeText(payload, encoding);
      } else if (frameId === 'TPE1' || frameId === 'TP1') {
        tags.artist = decodeText(payload, encoding);
      } else if (frameId === 'TALB' || frameId === 'TAL') {
        tags.album = decodeText(payload, encoding);
      }
    }

    offset = dataEnd;
    if (tags.title && tags.artist && tags.album) break;
  }

  return tags;
}

function readAscii(buf: Uint8Array, start: number, len: number): string {
  let out = '';
  for (let i = 0; i < len && start + i < buf.length; i++) {
    out += String.fromCharCode(buf[start + i]);
  }
  return out;
}

function readUint32BE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset] << 24) |
      (buf[offset + 1] << 16) |
      (buf[offset + 2] << 8) |
      buf[offset + 3]) >>>
    0
  );
}

function parseMp4Tags(buf: Uint8Array): Partial<AudioTags> {
  if (buf.length < 12 || readAscii(buf, 4, 4) !== 'ftyp') {
    return {};
  }

  const tags: Partial<AudioTags> = {};
  const utf8 = new TextDecoder('utf-8');

  const scanAtoms = (start: number, end: number) => {
    let pos = start;
    while (pos + 8 <= end) {
      const size = readUint32BE(buf, pos);
      const type = readAscii(buf, pos + 4, 4);
      if (size < 8 || pos + size > end) break;

      if (type === 'moov' || type === 'udta' || type === 'ilst') {
        scanAtoms(pos + 8, pos + size);
      } else if (type === 'meta') {
        // 'meta' box has a 4-byte version/flags header
        scanAtoms(pos + 12, pos + size);
      } else if (type === '\xa9nam' || type === '\xa9ART' || type === '\xa9alb') {
        let inner = pos + 8;
        while (inner + 16 <= pos + size) {
          const innerSize = readUint32BE(buf, inner);
          const innerType = readAscii(buf, inner + 4, 4);
          if (innerSize < 16 || inner + innerSize > pos + size) break;
          if (innerType === 'data') {
            const text = utf8
              .decode(buf.subarray(inner + 16, inner + innerSize))
              .replace(/\0+$/g, '')
              .trim();
            if (type === '\xa9nam') tags.title = text;
            else if (type === '\xa9ART') tags.artist = text;
            else if (type === '\xa9alb') tags.album = text;
          }
          inner += innerSize;
        }
      }
      pos += size;
    }
  };

  scanAtoms(0, buf.length);
  return tags;
}

function parseVorbisComments(buf: Uint8Array): Partial<AudioTags> {
  // Quick scan for UTF-8 Vorbis comments inside FLAC or Ogg headers
  const headerStr = new TextDecoder('latin1').decode(buf.subarray(0, Math.min(buf.length, 65536)));
  if (!headerStr.includes('fLaC') && !headerStr.includes('OggS')) {
    return {};
  }
  const tags: Partial<AudioTags> = {};
  const extractField = (field: string): string | undefined => {
    const regex = new RegExp(`(?:^|[\\x00-\\x1f])${field}=([^\\x00\\r\\n]{1,160})`, 'i');
    const match = headerStr.match(regex);
    return match?.[1]?.trim();
  };
  const title = extractField('TITLE');
  const artist = extractField('ARTIST');
  const album = extractField('ALBUM');
  if (title) tags.title = title;
  if (artist) tags.artist = artist;
  if (album) tags.album = album;
  return tags;
}

export async function extractAudioTags(file: File): Promise<AudioTags> {
  const fallback = parseTagsFromFilename(file.name);
  try {
    const sliceSize = Math.min(file.size, 512 * 1024);
    const buffer = await file.slice(0, sliceSize).arrayBuffer();
    const bytes = new Uint8Array(buffer);

    let extracted: Partial<AudioTags> = {};
    if (bytes.length >= 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
      extracted = parseId3v2(bytes);
    } else if (bytes.length >= 12 && readAscii(bytes, 4, 4) === 'ftyp') {
      extracted = parseMp4Tags(bytes);
    } else {
      extracted = parseVorbisComments(bytes);
    }

    return {
      title: extracted.title || fallback.title,
      artist: extracted.artist || fallback.artist,
      album: extracted.album,
    };
  } catch {
    return fallback;
  }
}
