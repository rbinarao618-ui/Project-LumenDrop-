import type { LyricLine, LyricWord } from '../types/visualizer';

const ALL_TIME_TAGS_REGEX = /(!?)\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const OFFSET_TAG_REGEX = /^\[offset:\s*([+-]?\d+)\s*\]$/i;
const INLINE_ANGLE_TAG_REGEX = /<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>/g;

function parseTimestamp(minStr: string, secStr: string, fracStr?: string): number {
  const mins = Number(minStr);
  const secs = Number(secStr);
  let frac = 0;
  if (fracStr) {
    if (fracStr.length === 1) frac = Number(fracStr) / 10;
    else if (fracStr.length === 2) frac = Number(fracStr) / 100;
    else frac = Number(fracStr) / 1000;
  }
  return mins * 60 + secs + frac;
}

/**
 * Distributes words proportionally across the first 75% of [startTime, endTime),
 * reserving the final 25% of the window for the MilkDrop shader release.
 */
function synthesizeWordsForLine(
  text: string,
  startTime: number,
  windowDuration: number
): { words: LyricWord[]; finalWordTime: number } {
  const clean = text.trim();
  if (!clean || clean === '♪') {
    return { words: [], finalWordTime: startTime };
  }

  const tokens = clean.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) {
    return { words: [], finalWordTime: startTime };
  }

  const safeWindow = Math.max(0.4, windowDuration);
  const activeSpan = safeWindow * 0.75;

  if (tokens.length === 1) {
    return {
      words: [{ time: startTime, text: tokens[0] }],
      finalWordTime: startTime + Math.min(activeSpan * 0.65, Math.max(0.35, activeSpan * 0.65)),
    };
  }

  const weights = tokens.map((tok) => Math.max(1, tok.length) + 1);
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);

  const words: LyricWord[] = [];
  let accumulatedWeight = 0;

  for (let i = 0; i < tokens.length; i++) {
    const wordTime = startTime + activeSpan * (accumulatedWeight / totalWeight);
    words.push({ time: wordTime, text: tokens[i] });
    accumulatedWeight += weights[i];
  }

  return {
    words,
    finalWordTime: words[words.length - 1].time,
  };
}

function finalizeTimingWindows(
  lines: LyricLine[],
  totalDurationSeconds?: number
): LyricLine[] {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const nextLine = lines[i + 1];

    const fallbackTail =
      totalDurationSeconds && totalDurationSeconds > line.time
        ? Math.min(line.time + 5.5, totalDurationSeconds)
        : line.time + 4.5;

    const rawNextTime = nextLine ? nextLine.time : fallbackTail;
    const rawWindow = Math.max(0.4, rawNextTime - line.time);
    // For standard vocal lines <= 9s, use exact window; cap huge instrumental silences
    const effectiveWindow =
      rawWindow > 9.0
        ? Math.min(rawWindow, Math.max(4.5, line.text.split(/\s+/).length * 0.85))
        : rawWindow;

    line.endTime = nextLine ? Math.max(line.time + 0.35, nextLine.time) : fallbackTail;

    if (line.words.length === 0 && line.text !== '♪') {
      const synthetic = synthesizeWordsForLine(line.text, line.time, effectiveWindow);
      line.words = synthetic.words;
      line.finalWordTime = synthetic.finalWordTime;
      line.isSyntheticWords = true;
    } else if (line.words.length > 0) {
      line.finalWordTime = Math.max(
        line.time,
        line.finalWordTime,
        line.words[line.words.length - 1].time
      );
      line.isSyntheticWords = false;
    } else {
      line.finalWordTime = line.time;
      line.isSyntheticWords = false;
    }
  }

  return lines;
}

export function parseLrc(
  rawLrc: string | null | undefined,
  translatedLrc?: string | null,
  totalDurationSeconds?: number
): LyricLine[] {
  if (!rawLrc) return [];

  const rawLines = rawLrc.split(/\r?\n/);
  let headerOffsetSec = 0;
  const parsed: LyricLine[] = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const offsetMatch = trimmed.match(OFFSET_TAG_REGEX);
    if (offsetMatch) {
      headerOffsetSec = Number(offsetMatch[1]) / 1000;
      continue;
    }

    ALL_TIME_TAGS_REGEX.lastIndex = 0;
    const matches = Array.from(trimmed.matchAll(ALL_TIME_TAGS_REGEX));
    if (matches.length === 0) continue;

    const lineTimestamps: number[] = [];
    const wordMatches: Array<{ time: number; startIdx: number; endIdx: number }> = [];

    for (const m of matches) {
      const isWordTag = m[1] === '!';
      const timeSec = parseTimestamp(m[2], m[3], m[4]);
      const startIdx = m.index ?? 0;
      const endIdx = startIdx + m[0].length;
      if (isWordTag) {
        wordMatches.push({ time: timeSec, startIdx, endIdx });
      } else {
        lineTimestamps.push(timeSec);
      }
    }

    // If a line has no ![mm:ss.xx] tags, check for Enhanced LRC inline <mm:ss.xx> tags
    if (wordMatches.length === 0) {
      INLINE_ANGLE_TAG_REGEX.lastIndex = 0;
      const angleMatches = Array.from(trimmed.matchAll(INLINE_ANGLE_TAG_REGEX));
      for (const m of angleMatches) {
        const timeSec = parseTimestamp(m[1], m[2], m[3]);
        const startIdx = m.index ?? 0;
        const endIdx = startIdx + m[0].length;
        wordMatches.push({ time: timeSec, startIdx, endIdx });
      }
    }

    // If a line only contains word tags without a leading [mm:ss.xx], anchor to the first word tag
    if (lineTimestamps.length === 0 && wordMatches.length > 0) {
      lineTimestamps.push(wordMatches[0].time);
    }
    if (lineTimestamps.length === 0) continue;

    if (wordMatches.length > 0) {
      const baseLineTime = lineTimestamps[0];
      const baseWords: LyricWord[] = [];
      let maxWordTime = baseLineTime;

      for (let w = 0; w < wordMatches.length; w++) {
        const curr = wordMatches[w];
        const next = wordMatches[w + 1];
        const rawSlice = trimmed.slice(curr.endIdx, next ? next.startIdx : trimmed.length);
        const wordText = rawSlice
          .replace(ALL_TIME_TAGS_REGEX, '')
          .replace(INLINE_ANGLE_TAG_REGEX, '')
          .replace(/\s+/g, ' ')
          .trim();

        if (wordText) {
          maxWordTime = Math.max(maxWordTime, curr.time);
          baseWords.push({
            time: curr.time,
            text: wordText,
          });
        }
      }

      if (baseWords.length > 0) {
        const fullText = baseWords.map((w) => w.text).join(' ').trim();

        for (const anchorTime of lineTimestamps) {
          const lineDelta = anchorTime - baseLineTime;
          const shiftedLineTime = Math.max(0, anchorTime - headerOffsetSec);
          const shiftedWords = baseWords.map((w) => ({
            time: Math.max(0, w.time + lineDelta - headerOffsetSec),
            text: w.text,
          }));
          const shiftedFinal = Math.max(
            shiftedLineTime,
            maxWordTime + lineDelta - headerOffsetSec
          );

          parsed.push({
            time: shiftedLineTime,
            endTime: shiftedFinal + 1.0,
            finalWordTime: shiftedFinal,
            words: shiftedWords,
            text: fullText || '♪',
            isSyntheticWords: false,
          });
        }
        continue;
      }
    }

    const text = trimmed
      .replace(ALL_TIME_TAGS_REGEX, '')
      .replace(INLINE_ANGLE_TAG_REGEX, '')
      .replace(/\s+/g, ' ')
      .trim();

    for (const time of lineTimestamps) {
      const shifted = Math.max(0, time - headerOffsetSec);
      parsed.push({
        time: shifted,
        endTime: shifted + 1.0,
        finalWordTime: shifted,
        words: [],
        text: text || '♪',
      });
    }
  }

  parsed.sort((a, b) => a.time - b.time);

  // Merge translated lyrics (e.g., Netease tlyric) by closest matching timestamp
  if (translatedLrc && parsed.length > 0) {
    const transLines = parseLrc(translatedLrc);
    if (transLines.length > 0) {
      let transIdx = 0;
      for (const line of parsed) {
        while (
          transIdx + 1 < transLines.length &&
          Math.abs(transLines[transIdx + 1].time - line.time) <=
            Math.abs(transLines[transIdx].time - line.time)
        ) {
          transIdx++;
        }
        const candidate = transLines[transIdx];
        if (candidate && Math.abs(candidate.time - line.time) <= 0.65 && candidate.text !== '♪') {
          line.translation = candidate.text;
        }
      }
    }
  }

  return finalizeTimingWindows(parsed, totalDurationSeconds);
}

export function parsePlainLyrics(
  plainText: string | null | undefined,
  totalDurationSeconds: number
): LyricLine[] {
  if (!plainText) return [];
  const rawLines = plainText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (rawLines.length === 0) return [];

  const duration = totalDurationSeconds > 10 ? totalDurationSeconds : rawLines.length * 4;
  const startLead = Math.min(4, duration * 0.04);
  const usable = Math.max(10, duration - startLead * 2);
  const step = usable / rawLines.length;

  const lines: LyricLine[] = rawLines.map((text, index) => {
    const t = startLead + index * step;
    return {
      time: t,
      endTime: t + step,
      finalWordTime: t,
      words: [],
      text,
    };
  });

  return finalizeTimingWindows(lines, totalDurationSeconds);
}

export function findActiveLyricIndex(lines: LyricLine[], timeSeconds: number): number {
  if (lines.length === 0 || timeSeconds < lines[0].time) {
    return -1;
  }

  let low = 0;
  let high = lines.length - 1;
  let result = 0;

  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lines[mid].time <= timeSeconds) {
      result = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return result;
}
