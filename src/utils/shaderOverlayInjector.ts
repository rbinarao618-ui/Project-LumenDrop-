import type { ButterchurnVisualizer } from 'butterchurn';
import type { AudioReactiveFeatures } from '../types/graphics';
import type {
  BratThemeId,
  CustomFontSettings,
  LyricLine,
  LyricsAnimationType,
  LyricsPosition,
  LyricsSettings,
  LyricsStyle,
  ShaderFpsSettings,
} from '../types/visualizer';
import {
  GlslTextEffectRunner,
  type GlslCompileStatus,
} from './glslTextEffectRunner';
import { findActiveLyricIndex } from './lrcParser';
import { evaluateTextAnimatorChar } from './textAnimator';

interface ButterchurnRendererInternal {
  gl: WebGL2RenderingContext;
  texsizeX: number;
  texsizeY: number;
  targetFrameBuffer: WebGLFramebuffer;
  bindFrambufferAndSetViewport(
    fb: WebGLFramebuffer | null,
    width: number,
    height: number
  ): void;
  renderToScreen(): void;
  __overlayHooked?: boolean;
}

const DEFAULT_AUDIO: AudioReactiveFeatures = {
  bass: 0,
  mid: 0,
  treble: 0,
  energy: 0,
  spectralFlux: 0,
  beatImpulse: 0,
  isBeat: false,
  cpuWorkerMs: 0,
};

export interface OverlaySyncParams {
  fpsSettings: ShaderFpsSettings;
  fps: number;
  lyricLines: LyricLine[];
  lyricsSettings: LyricsSettings;
  currentTimeSeconds: number;
  customFonts: CustomFontSettings;
  audioFeatures?: AudioReactiveFeatures;
  nowSeconds?: number;
  onGlslStatusChange?: (status: GlslCompileStatus) => void;
}

interface ActivePhraseSnapshot {
  line: LyricLine;
  nextLine: LyricLine | null;
  visibleCount: number;
  activeWordIdx: number;
  wordProgress: number;
  lineProgress: number;
  syncedTime: number;
  style: LyricsStyle;
  position: LyricsPosition;
  animation: LyricsAnimationType;
  bratTheme: BratThemeId;
  bratBgColor: string;
  bratTextColor: string;
  bratMirror: boolean;
  lyricsFontRevision: number;
  showTranslation: boolean;
}

function parseHexRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!m) return [255, 255, 255];
  return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
}

function getRelativeLuminance(hex: string): number {
  const [r, g, b] = parseHexRgb(hex);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

function resolveBratColors(phrase: ActivePhraseSnapshot): {
  bgColor: string;
  isTransparentBg: boolean;
  inkColor: string;
  inkLuma: number;
} {
  const rawBg = phrase.bratBgColor?.trim();
  const bgColor =
    rawBg === 'transparent'
      ? 'transparent'
      : rawBg && /^#[0-9a-f]{6}$/i.test(rawBg)
      ? rawBg
      : phrase.bratTheme === 'green'
      ? '#8ace00'
      : '#ffffff';
  const isTransparentBg = bgColor === 'transparent';

  const rawText = phrase.bratTextColor?.trim();
  let inkColor: string;
  if (rawText && rawText !== 'auto' && /^#[0-9a-f]{6}$/i.test(rawText)) {
    inkColor = rawText;
  } else if (isTransparentBg) {
    inkColor = '#ffffff';
  } else {
    inkColor = getRelativeLuminance(bgColor) > 0.44 ? '#000000' : '#ffffff';
  }

  return {
    bgColor,
    isTransparentBg,
    inkColor,
    inkLuma: getRelativeLuminance(inkColor),
  };
}

export class ShaderOverlayInjector {
  private renderer: ButterchurnRendererInternal;
  private gl: WebGL2RenderingContext;
  private originalRenderToScreen: () => void;

  private canvas2d: HTMLCanvasElement;
  private ctx2d: CanvasRenderingContext2D;
  private bratTextCanvas: HTMLCanvasElement | null = null;
  private bratTextCtx: CanvasRenderingContext2D | null = null;
  private bratBlurFallbackCanvas: HTMLCanvasElement | null = null;
  private bratBlurFallbackCtx: CanvasRenderingContext2D | null = null;
  private texture: WebGLTexture | null = null;
  private sampler: WebGLSampler | null = null;
  private glslRunner: GlslTextEffectRunner;

  private lastStateKey = '';
  private lastGlslStatusKey = '';
  private hasContent = false;
  private pendingFpsSettings: ShaderFpsSettings = { enabled: false, corner: 'top-left' };
  private pendingFps = 60;
  private pendingFpsFont = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
  private pendingLyricsFont = '"Plus Jakarta Sans", "Outfit", system-ui, sans-serif';
  private pendingPhrase: ActivePhraseSnapshot | null = null;
  private pendingLyricsSettings: LyricsSettings | null = null;
  private pendingAudio: AudioReactiveFeatures = DEFAULT_AUDIO;
  private pendingNowSec = 0;

  constructor(visualizer: ButterchurnVisualizer) {
    const internal = visualizer as unknown as { renderer?: ButterchurnRendererInternal };
    if (!internal.renderer) {
      throw new Error('Butterchurn renderer unavailable for shader overlay injection.');
    }
    this.renderer = internal.renderer;
    this.gl = internal.renderer.gl;
    this.originalRenderToScreen = internal.renderer.renderToScreen.bind(internal.renderer);

    this.canvas2d = document.createElement('canvas');
    this.canvas2d.width = Math.max(1, internal.renderer.texsizeX || 1280);
    this.canvas2d.height = Math.max(1, internal.renderer.texsizeY || 720);
    const ctx = this.canvas2d.getContext('2d');
    if (!ctx) {
      throw new Error('Unable to create 2D overlay canvas for shader injection.');
    }
    this.ctx2d = ctx;

    this.glslRunner = new GlslTextEffectRunner(this.gl);
    this.initTextureAndSampler();
    this.hookRenderPipeline();
  }

  private initTextureAndSampler(): void {
    const gl = this.gl;

    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);

    // Override Butterchurn's mipmap mainSampler on Texture Unit 0
    const sampler = gl.createSampler();
    if (sampler) {
      gl.samplerParameteri(sampler, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.samplerParameteri(sampler, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.sampler = sampler;
    }
  }

  private hookRenderPipeline(): void {
    if (this.renderer.__overlayHooked) return;
    this.renderer.__overlayHooked = true;

    this.renderer.renderToScreen = () => {
      if (this.hasContent) {
        this.injectIntoTargetFrameBuffer();
      }
      this.originalRenderToScreen();
    };
  }

  public getGlslStatus(): GlslCompileStatus {
    return this.glslRunner.getStatus();
  }

  /**
   * Computes Phase 1 (active animated phrase) vs Phase 2 (Butterchurn shader release),
   * compiles/updates the GLSL Effect Runner shader, and uploads the 2D overlay texture.
   */
  public syncFrameState({
    fpsSettings,
    fps,
    lyricLines,
    lyricsSettings,
    currentTimeSeconds,
    customFonts,
    audioFeatures,
    nowSeconds,
    onGlslStatusChange,
  }: OverlaySyncParams): void {
    const texW = Math.max(1, this.renderer.texsizeX || 1280);
    const texH = Math.max(1, this.renderer.texsizeY || 720);

    const glslStatus = this.glslRunner.applyPreset(
      lyricsSettings.glslEffect.presetId,
      lyricsSettings.glslEffect.dialect,
      lyricsSettings.glslEffect.customFragmentSource,
      lyricsSettings.glslEffect.applyRevision
    );
    const statusKey = `${glslStatus.ok}:${glslStatus.presetId}:${glslStatus.detectedDialect}:${glslStatus.error || ''}`;
    if (statusKey !== this.lastGlslStatusKey) {
      this.lastGlslStatusKey = statusKey;
      onGlslStatusChange?.(glslStatus);
    }

    const clampedFps = Math.max(0, Math.min(999, Math.round(fps)));
    const showFps = fpsSettings.enabled;
    const fpsFont = customFonts.fpsHud.fontFamily;
    const lyricsFont = customFonts.lyricsShader.fontFamily;
    const fpsKey = showFps
      ? `${clampedFps}:${fpsSettings.corner}:${fpsFont}:${customFonts.fpsHud.revision}`
      : 'off';

    let nextPhrase: ActivePhraseSnapshot | null = null;
    let lyricKey = 'off';

    if (lyricsSettings.enabled && lyricLines.length > 0) {
      const syncedTime = currentTimeSeconds + lyricsSettings.offsetMs / 1000;
      const activeIdx = findActiveLyricIndex(lyricLines, syncedTime);

      if (activeIdx >= 0) {
        const line = lyricLines[activeIdx];
        const nextLine = activeIdx + 1 < lyricLines.length ? lyricLines[activeIdx + 1] : null;
        const holdDelaySec = Math.max(0, Math.min(1000, lyricsSettings.holdDelayMs)) / 1000;
        const releaseTime = line.finalWordTime + holdDelaySec;

        // Phase 1: Active Loop (before final timestamp + Hold Delay finishes)
        // Phase 2: Once syncedTime > releaseTime, stop drawing so Butterchurn shaders warp it away
        if (line.text !== '♪' && line.words.length > 0 && syncedTime <= releaseTime) {
          let visibleCount = 0;
          for (let i = 0; i < line.words.length; i++) {
            if (line.words[i].time <= syncedTime) {
              visibleCount = i + 1;
            } else {
              break;
            }
          }

          if (visibleCount > 0) {
            const activeWordIdx = visibleCount - 1;
            const wordStart = line.words[activeWordIdx].time;
            const wordEnd =
              activeWordIdx + 1 < line.words.length
                ? line.words[activeWordIdx + 1].time
                : Math.max(wordStart + 0.35, releaseTime - holdDelaySec * 0.35);
            const wordProgress = Math.min(
              1,
              Math.max(0, (syncedTime - wordStart) / Math.max(0.1, wordEnd - wordStart))
            );
            const lineProgress = Math.min(
              1,
              Math.max(0, (syncedTime - line.time) / Math.max(0.25, releaseTime - line.time))
            );

            nextPhrase = {
              line,
              nextLine,
              visibleCount,
              activeWordIdx,
              wordProgress,
              lineProgress,
              syncedTime,
              style: lyricsSettings.style,
              position: lyricsSettings.position,
              animation: lyricsSettings.animation,
              bratTheme: lyricsSettings.bratTheme ?? 'white',
              bratBgColor:
                lyricsSettings.bratBgColor ??
                (lyricsSettings.bratTheme === 'green' ? '#8ace00' : '#ffffff'),
              bratTextColor: lyricsSettings.bratTextColor ?? 'auto',
              bratMirror:
                typeof lyricsSettings.bratMirror === 'boolean'
                  ? lyricsSettings.bratMirror
                  : lyricsSettings.bratTheme === 'mirror',
              lyricsFontRevision: customFonts.lyricsShader.revision,
              showTranslation: lyricsSettings.showTranslation,
            };

            const isContinuousAnimation = lyricsSettings.animation !== 'classic';
            lyricKey = isContinuousAnimation
              ? `anim:${lyricsSettings.animation}:${nextPhrase.bratBgColor}:${nextPhrase.bratTextColor}:${nextPhrase.bratMirror}:${lyricsSettings.style}:${lyricsSettings.position}:${lyricsFont}:${customFonts.lyricsShader.revision}:${activeIdx}:${visibleCount}:${Math.round((nowSeconds ?? syncedTime) * 60)}`
              : `${activeIdx}:${visibleCount}:${line.text}:${lyricsSettings.style}:${lyricsSettings.position}:${lyricsSettings.showTranslation}:${lyricsFont}:${customFonts.lyricsShader.revision}`;
          }
        }
      }
    }

    this.pendingFpsSettings = fpsSettings;
    this.pendingFps = clampedFps;
    this.pendingFpsFont = fpsFont;
    this.pendingLyricsFont = lyricsFont;
    this.pendingPhrase = nextPhrase;
    this.pendingLyricsSettings = lyricsSettings;
    this.pendingAudio = audioFeatures ?? DEFAULT_AUDIO;
    this.pendingNowSec = nowSeconds ?? performance.now() / 1000;
    this.hasContent = showFps || nextPhrase !== null;

    const nextStateKey = `${texW}x${texH}|${fpsKey}|${lyricKey}`;
    if (nextStateKey !== this.lastStateKey) {
      this.lastStateKey = nextStateKey;
      if (this.hasContent) {
        this.redrawOverlayTexture(texW, texH);
      }
    }
  }

  private drawFpsCorner(width: number, height: number): void {
    const ctx = this.ctx2d;
    const { corner } = this.pendingFpsSettings;
    const shortEdge = Math.min(width, height);
    const fontSize = Math.round(Math.max(24, shortEdge * 0.044));
    const padX = Math.max(24, Math.round(shortEdge * 0.036));
    const padY = Math.max(54, Math.round(shortEdge * 0.082));

    const isRight = corner === 'top-right' || corner === 'bottom-right';
    const isBottom = corner === 'bottom-left' || corner === 'bottom-right';

    const x = isRight ? width - padX : padX;
    const y = isBottom ? height - padY : padY;
    const label = `${this.pendingFps} FPS`;

    ctx.save();
    ctx.font = `700 ${fontSize}px ${this.pendingFpsFont}`;
    ctx.textBaseline = isBottom ? 'bottom' : 'top';
    ctx.textAlign = isRight ? 'right' : 'left';

    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(4, Math.round(fontSize * 0.14));
    ctx.strokeStyle = 'rgba(6, 7, 10, 0.9)';
    ctx.strokeText(label, x, y);

    ctx.shadowColor = 'rgba(251, 191, 36, 0.95)';
    ctx.shadowBlur = 12;
    ctx.fillStyle = '#fef3c7';
    ctx.fillText(label, x, y);
    ctx.restore();
  }

  private computeBaseFontSize(
    style: LyricsStyle,
    shortEdge: number,
    scaleMultiplier = 1
  ): number {
    const styleScale = style === 'cinematic' ? 0.052 : style === 'subtitle' ? 0.046 : 0.042;
    return Math.round(Math.max(24, Math.min(64, shortEdge * styleScale * scaleMultiplier)));
  }

  private drawTranslationLine(
    width: number,
    bandCenterY: number,
    fontSize: number,
    maxTextWidth: number,
    translation: string,
    extraOffsetY = 0
  ): void {
    const ctx = this.ctx2d;
    let transSize = Math.round(Math.max(15, fontSize * 0.56));
    ctx.save();
    ctx.font = `500 ${transSize}px ${this.pendingLyricsFont}`;
    const transWidth = ctx.measureText(translation).width;
    if (transWidth > maxTextWidth && transWidth > 0) {
      transSize = Math.max(14, Math.floor(transSize * (maxTextWidth / transWidth)));
      ctx.font = `500 ${transSize}px ${this.pendingLyricsFont}`;
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = Math.max(2, transSize * 0.14);
    ctx.strokeStyle = 'rgba(6, 7, 10, 0.9)';
    ctx.shadowColor = 'rgba(251, 191, 36, 0.65)';
    ctx.shadowBlur = 10;
    ctx.fillStyle = 'rgba(253, 230, 138, 0.95)';
    const y = bandCenterY + fontSize * 1.12 + extraOffsetY;
    ctx.strokeText(translation, width / 2, y);
    ctx.fillText(translation, width / 2, y);
    ctx.restore();
  }

  private drawClassicLyrics(width: number, height: number, phrase: ActivePhraseSnapshot): void {
    const ctx = this.ctx2d;
    const { line, visibleCount, style, position, showTranslation } = phrase;
    const words = line.words.slice(0, visibleCount);
    if (words.length === 0) return;

    const isPortrait = height > width;
    const shortEdge = Math.min(width, height);
    const maxTextWidth = width * (isPortrait ? 0.88 : 0.82);
    let fontSize = this.computeBaseFontSize(style, shortEdge);
    const fontFamily = this.pendingLyricsFont;
    const joinedPhrase = words.map((w) => w.text).join(' ');

    ctx.save();
    ctx.font = `700 ${fontSize}px ${fontFamily}`;
    let totalWidth = ctx.measureText(joinedPhrase).width;
    if (totalWidth > maxTextWidth && totalWidth > 0) {
      fontSize = Math.max(18, Math.floor(fontSize * (maxTextWidth / totalWidth)));
      ctx.font = `700 ${fontSize}px ${fontFamily}`;
      totalWidth = ctx.measureText(joinedPhrase).width;
    }

    const bandCenterY =
      position === 'center' ? height * 0.5 : height * (isPortrait ? 0.79 : 0.82);

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(3, fontSize * 0.15);
    ctx.strokeStyle = 'rgba(6, 7, 10, 0.92)';

    let cursorX = width / 2 - totalWidth / 2;
    const activeIndex = words.length - 1;

    for (let i = 0; i < words.length; i++) {
      const segment = i < words.length - 1 ? `${words[i].text} ` : words[i].text;
      const segWidth = ctx.measureText(segment).width;
      const isCurrentWord = i === activeIndex;

      if (isCurrentWord) {
        ctx.shadowColor = 'rgba(245, 158, 11, 0.98)';
        ctx.shadowBlur = 18;
        ctx.fillStyle = '#fde047';
      } else {
        ctx.shadowColor = 'rgba(255, 255, 255, 0.45)';
        ctx.shadowBlur = 8;
        ctx.fillStyle = '#ffffff';
      }

      ctx.strokeText(segment, cursorX, bandCenterY);
      ctx.fillText(segment, cursorX, bandCenterY);
      cursorX += segWidth;
    }

    if (showTranslation && line.translation) {
      this.drawTranslationLine(width, bandCenterY, fontSize, maxTextWidth, line.translation);
    }

    ctx.restore();
  }

  private ensureBratTextLayer(width: number, height: number): CanvasRenderingContext2D | null {
    if (!this.bratTextCanvas) {
      this.bratTextCanvas = document.createElement('canvas');
      this.bratTextCtx = this.bratTextCanvas.getContext('2d');
    }
    if (this.bratTextCanvas.width !== width || this.bratTextCanvas.height !== height) {
      this.bratTextCanvas.width = Math.max(1, width);
      this.bratTextCanvas.height = Math.max(1, height);
    }
    return this.bratTextCtx;
  }

  private ensureBratBlurFallbackLayer(width: number, height: number): CanvasRenderingContext2D | null {
    if (!this.bratBlurFallbackCanvas) {
      this.bratBlurFallbackCanvas = document.createElement('canvas');
      this.bratBlurFallbackCtx = this.bratBlurFallbackCanvas.getContext('2d');
    }
    if (
      this.bratBlurFallbackCanvas.width !== width ||
      this.bratBlurFallbackCanvas.height !== height
    ) {
      this.bratBlurFallbackCanvas.width = Math.max(1, width);
      this.bratBlurFallbackCanvas.height = Math.max(1, height);
    }
    return this.bratBlurFallbackCtx;
  }

  /**
   * Jalpan04/brat-text-generator inspired typography:
   * - White (#FFFFFF), Green (#8ACE00), and Mirror Remix (left-aligned scaleX(-1)) themes
   * - Binary-search textFit font sizing at tight line-height 1.0
   * - Wall-to-wall justified word spacing (text-align: justify; text-align-last: justify)
   * - Condensed Archivo/Arial Narrow lowercase ink with low-res Gaussian blur pass
   */
  private drawBratLyrics(width: number, height: number, phrase: ActivePhraseSnapshot): void {
    const ctx = this.ctx2d;
    const {
      line,
      visibleCount,
      wordProgress,
      style,
      position,
      bratMirror,
      bratTheme,
      lyricsFontRevision,
      showTranslation,
    } = phrase;
    const words = line.words.slice(0, visibleCount);
    if (words.length === 0) return;

    const { bgColor, isTransparentBg, inkColor, inkLuma } = resolveBratColors(phrase);
    const isMirror = Boolean(bratMirror || bratTheme === 'mirror');

    const isPortrait = height > width;
    const shortEdge = Math.min(width, height);
    const sizeScale = style === 'cinematic' ? 1.0 : style === 'subtitle' ? 0.86 : 0.72;

    // Desktop matches 600x400 / 3:2 card proportions; mobile portrait matches 400x400 square
    const cardW = isPortrait
      ? Math.round(Math.min(width * 0.82, shortEdge * 0.82) * sizeScale)
      : Math.round(Math.min(width * 0.62, shortEdge * 0.72 * sizeScale));
    const cardH = isPortrait
      ? cardW
      : Math.round(Math.min(height * 0.56, cardW * 0.68));

    const padX = Math.max(12, Math.round(cardW * 0.048));
    const padY = Math.max(12, Math.round(cardH * 0.062));
    const innerW = Math.max(48, cardW - padX * 2);
    const innerH = Math.max(48, cardH - padY * 2);

    const offCtx = this.ensureBratTextLayer(cardW, cardH);
    if (!offCtx || !this.bratTextCanvas) return;

    // Respect user-selected / uploaded Lyrics Shader font when chosen; default to authentic Archivo/Arial Narrow
    const defaultBratFont = `"Archivo Narrow", "Arial Narrow", "Nimbus Sans Narrow", "Liberation Sans Narrow", Arial, sans-serif`;
    const usingUserCustomFont = lyricsFontRevision > 0;
    const bratFont = usingUserCustomFont ? this.pendingLyricsFont : defaultBratFont;
    const isNarrowFontFamily =
      !usingUserCustomFont ||
      /archivo narrow|arial narrow|nimbus sans narrow|liberation sans narrow/i.test(
        this.pendingLyricsFont
      );

    let xScale = 1.0;
    if (isNarrowFontFamily) {
      offCtx.save();
      offCtx.font = `400 100px ${bratFont}`;
      const narrowSampleW = offCtx.measureText('hamburgefonstiv').width;
      offCtx.font = '400 100px Arial, sans-serif';
      const fallbackSampleW = offCtx.measureText('hamburgefonstiv').width || narrowSampleW;
      offCtx.restore();
      xScale = narrowSampleW / fallbackSampleW < 0.88 ? 0.96 : 0.8;
    }

    const lowerWords = words.map((w) => w.text.toLowerCase());

    interface BratToken {
      text: string;
      rawWidth: number;
      scaledWidth: number;
      isLatest: boolean;
    }

    const layoutAtSize = (fontSize: number): {
      rows: BratToken[][];
      lineHeight: number;
      minGap: number;
      fits: boolean;
    } => {
      offCtx.font = `400 ${fontSize}px ${bratFont}`;
      const minGap = Math.max(2, offCtx.measureText(' ').width * xScale * 0.92);
      const rows: BratToken[][] = [];
      let currentRow: BratToken[] = [];
      let currentRowWidth = 0;
      let wordOverflow = false;

      for (let i = 0; i < lowerWords.length; i++) {
        const text = lowerWords[i];
        const rawWidth = Math.max(1, offCtx.measureText(text).width);
        const scaledWidth = rawWidth * xScale;
        if (scaledWidth > innerW) {
          wordOverflow = true;
        }
        const nextWidth = currentRow.length === 0 ? scaledWidth : currentRowWidth + minGap + scaledWidth;
        if (currentRow.length > 0 && nextWidth > innerW) {
          rows.push(currentRow);
          currentRow = [{ text, rawWidth, scaledWidth, isLatest: i === lowerWords.length - 1 }];
          currentRowWidth = scaledWidth;
        } else {
          currentRow.push({ text, rawWidth, scaledWidth, isLatest: i === lowerWords.length - 1 });
          currentRowWidth = nextWidth;
        }
      }
      if (currentRow.length > 0) rows.push(currentRow);

      const lineHeight = fontSize * 1.02;
      const totalH = rows.length * lineHeight;
      const fits = !wordOverflow && totalH <= innerH;
      return { rows, lineHeight, minGap, fits };
    };

    // Binary search textFit (matches textFit({ alignVert: true, minFontSize: 16, maxFontSize: 150, multiLine: true }))
    const minFontSize = 14;
    const maxFontSize = Math.max(minFontSize + 4, Math.min(220, Math.round(innerH * 0.88)));
    let low = minFontSize;
    let high = maxFontSize;
    let bestFontSize = minFontSize;
    let bestLayout = layoutAtSize(minFontSize);

    while (low <= high) {
      const mid = (low + high) >> 1;
      const attempt = layoutAtSize(mid);
      if (attempt.fits) {
        bestFontSize = mid;
        bestLayout = attempt;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    // Render ink text onto offscreen layer with authentic low-res Gaussian blur
    offCtx.clearRect(0, 0, cardW, cardH);
    offCtx.save();
    const supportsCtxFilter = typeof offCtx.filter === 'string';
    const blurPx = Math.max(1.15, Math.min(3.3, cardW * 0.0052));
    if (supportsCtxFilter) {
      offCtx.filter = `blur(${blurPx.toFixed(2)}px)`;
    }

    offCtx.font = `400 ${bestFontSize}px ${bratFont}`;
    offCtx.fillStyle = inkColor;
    offCtx.textBaseline = 'middle';
    offCtx.textAlign = 'left';

    const { rows, lineHeight, minGap } = bestLayout;
    const blockH = rows.length * lineHeight;
    const startY = cardH / 2 - blockH / 2 + lineHeight / 2;

    if (isMirror) {
      // "completely different" remix mode: left-aligned horizontally mirrored (scaleX(-1))
      offCtx.translate(cardW / 2, 0);
      offCtx.scale(-1, 1);
      offCtx.translate(-cardW / 2, 0);
    }

    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      const rowY = startY + r * lineHeight;
      const sumWordsW = row.reduce((acc, tok) => acc + tok.scaledWidth, 0);

      if (isMirror) {
        let cursorX = padX;
        const rowFitScale =
          sumWordsW + minGap * Math.max(0, row.length - 1) > innerW
            ? innerW / Math.max(1, sumWordsW + minGap * Math.max(0, row.length - 1))
            : 1;
        for (let c = 0; c < row.length; c++) {
          const tok = row[c];
          const drawW = tok.scaledWidth * rowFitScale;
          const pop = tok.isLatest ? 1 + Math.max(0, 1 - wordProgress * 4.5) * 0.06 : 1;
          offCtx.save();
          offCtx.translate(cursorX + drawW / 2, rowY);
          offCtx.scale(xScale * rowFitScale * pop, pop);
          offCtx.fillText(tok.text, -tok.rawWidth / 2, 0);
          offCtx.restore();
          cursorX += drawW + minGap * rowFitScale;
        }
      } else if (row.length >= 2) {
        // Wall-to-wall justify (text-align: justify; text-align-last: justify)
        const totalSlack = innerW - sumWordsW;
        if (totalSlack >= 0) {
          const gap = totalSlack / (row.length - 1);
          let cursorX = padX;
          for (let c = 0; c < row.length; c++) {
            const tok = row[c];
            const pop = tok.isLatest ? 1 + Math.max(0, 1 - wordProgress * 4.5) * 0.06 : 1;
            offCtx.save();
            offCtx.translate(cursorX + tok.scaledWidth / 2, rowY);
            offCtx.scale(xScale * pop, pop);
            offCtx.fillText(tok.text, -tok.rawWidth / 2, 0);
            offCtx.restore();
            cursorX += tok.scaledWidth + gap;
          }
        } else {
          // Squeeze slightly to fit innerW if tight
          const squeeze = innerW / Math.max(1, sumWordsW + minGap * (row.length - 1));
          let cursorX = padX;
          for (let c = 0; c < row.length; c++) {
            const tok = row[c];
            const drawW = tok.scaledWidth * squeeze;
            const pop = tok.isLatest ? 1 + Math.max(0, 1 - wordProgress * 4.5) * 0.06 : 1;
            offCtx.save();
            offCtx.translate(cursorX + drawW / 2, rowY);
            offCtx.scale(xScale * squeeze * pop, pop);
            offCtx.fillText(tok.text, -tok.rawWidth / 2, 0);
            offCtx.restore();
            cursorX += drawW + minGap * squeeze;
          }
        }
      } else {
        // Single word row: center standalone word (e.g. "brat"), left-align orphan row in multiline block
        const tok = row[0];
        const fitScale = tok.scaledWidth > innerW ? innerW / tok.scaledWidth : 1;
        const drawW = tok.scaledWidth * fitScale;
        const pop = tok.isLatest ? 1 + Math.max(0, 1 - wordProgress * 4.5) * 0.06 : 1;
        const centerX = rows.length === 1 ? cardW / 2 : padX + drawW / 2;
        offCtx.save();
        offCtx.translate(centerX, rowY);
        offCtx.scale(xScale * fitScale * pop, pop);
        offCtx.fillText(tok.text, -tok.rawWidth / 2, 0);
        offCtx.restore();
      }
    }

    offCtx.restore();

    // Draw Brat cover card (or transparent text directly) onto main overlay canvas
    const beatScale =
      1 +
      Math.max(0, 1 - wordProgress * 5.0) * 0.035 +
      this.pendingAudio.beatImpulse * 0.03;

    const bandCenterY =
      position === 'center'
        ? height * 0.5
        : Math.min(height * 0.72, height - cardH / 2 - shortEdge * 0.065);

    ctx.save();
    ctx.translate(width / 2, bandCenterY);
    ctx.scale(beatScale, beatScale);

    if (!isTransparentBg) {
      // Sharp unrounded cover background in any selected color
      ctx.fillStyle = bgColor;
      ctx.fillRect(-cardW / 2, -cardH / 2, cardW, cardH);

      // Clip softly inside card rectangle when a card background is drawn
      ctx.beginPath();
      ctx.rect(-cardW / 2, -cardH / 2, cardW, cardH);
      ctx.clip();
    } else {
      // Subtle contrast halo when background is transparent over live MilkDrop visuals
      ctx.shadowColor =
        inkLuma > 0.44 ? 'rgba(0, 0, 0, 0.58)' : 'rgba(255, 255, 255, 0.42)';
      ctx.shadowBlur = Math.max(6, Math.round(shortEdge * 0.014));
    }

    if (supportsCtxFilter) {
      ctx.drawImage(this.bratTextCanvas, -cardW / 2, -cardH / 2, cardW, cardH);
    } else {
      // Cross-browser low-res bilinear softening fallback for WebKit without ctx.filter
      const lowW = Math.max(24, Math.round(cardW * 0.56));
      const lowH = Math.max(24, Math.round(cardH * 0.56));
      const fallbackCtx = this.ensureBratBlurFallbackLayer(lowW, lowH);
      if (fallbackCtx && this.bratBlurFallbackCanvas) {
        fallbackCtx.clearRect(0, 0, lowW, lowH);
        fallbackCtx.imageSmoothingEnabled = true;
        fallbackCtx.drawImage(this.bratTextCanvas, 0, 0, lowW, lowH);
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(this.bratBlurFallbackCanvas, -cardW / 2, -cardH / 2, cardW, cardH);
      } else {
        ctx.drawImage(this.bratTextCanvas, -cardW / 2, -cardH / 2, cardW, cardH);
      }
    }

    ctx.restore();

    if (showTranslation && line.translation) {
      this.drawTranslationLine(
        width,
        bandCenterY + cardH / 2 + shortEdge * 0.02,
        Math.max(20, Math.min(38, bestFontSize * 0.75)),
        width * 0.85,
        line.translation
      );
    }
  }

  /**
   * Karaoke style:
   * Displays the full line right away, wipes glowing gold/cyan fill left-to-right across
   * each word using exact timestamp progress, adds a bouncing cue dot, and previews next line.
   */
  private drawKaraokeLyrics(width: number, height: number, phrase: ActivePhraseSnapshot): void {
    const ctx = this.ctx2d;
    const { line, nextLine, activeWordIdx, wordProgress, style, position, showTranslation } = phrase;
    const words = line.words;
    if (words.length === 0) return;

    const isPortrait = height > width;
    const shortEdge = Math.min(width, height);
    const maxTextWidth = width * (isPortrait ? 0.9 : 0.84);
    let fontSize = this.computeBaseFontSize(style, shortEdge, 1.02);
    const fontFamily = this.pendingLyricsFont;
    const fullPhrase = words.map((w) => w.text).join(' ');

    ctx.save();
    ctx.font = `800 ${fontSize}px ${fontFamily}`;
    let totalWidth = ctx.measureText(fullPhrase).width;
    if (totalWidth > maxTextWidth && totalWidth > 0) {
      fontSize = Math.max(18, Math.floor(fontSize * (maxTextWidth / totalWidth)));
      ctx.font = `800 ${fontSize}px ${fontFamily}`;
      totalWidth = ctx.measureText(fullPhrase).width;
    }

    const bandCenterY =
      position === 'center' ? height * 0.48 : height * (isPortrait ? 0.77 : 0.8);

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(4, fontSize * 0.17);

    const startX = width / 2 - totalWidth / 2;
    let cursorX = startX;
    let cueBallX = startX;
    let cueBallArcY = bandCenterY - fontSize * 0.78;

    for (let i = 0; i < words.length; i++) {
      const seg = i < words.length - 1 ? `${words[i].text} ` : words[i].text;
      const wordOnlyW = ctx.measureText(words[i].text).width;
      const segW = ctx.measureText(seg).width;

      // 1) Base unsung layer
      ctx.save();
      ctx.strokeStyle = 'rgba(6, 7, 10, 0.94)';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.7)';
      ctx.shadowBlur = 6;
      ctx.fillStyle = 'rgba(226, 232, 240, 0.82)';
      ctx.strokeText(seg, cursorX, bandCenterY);
      ctx.fillText(seg, cursorX, bandCenterY);
      ctx.restore();

      // 2) Active karaoke fill wipe layer
      const fillRatio = i < activeWordIdx ? 1 : i === activeWordIdx ? wordProgress : 0;
      if (fillRatio > 0) {
        const clipWidth =
          i < activeWordIdx ? segW : Math.max(2, wordOnlyW * fillRatio);
        ctx.save();
        ctx.beginPath();
        ctx.rect(cursorX - 4, bandCenterY - fontSize * 0.95, clipWidth + 8, fontSize * 1.9);
        ctx.clip();

        const grad = ctx.createLinearGradient(
          cursorX,
          bandCenterY - fontSize * 0.5,
          cursorX,
          bandCenterY + fontSize * 0.5
        );
        grad.addColorStop(0, '#fef08a');
        grad.addColorStop(0.55, '#facc15');
        grad.addColorStop(1, '#fb923c');

        ctx.strokeStyle = '#1e1b4b';
        ctx.shadowColor = 'rgba(250, 204, 21, 0.95)';
        ctx.shadowBlur = i === activeWordIdx ? 18 : 10;
        ctx.fillStyle = grad;
        ctx.strokeText(seg, cursorX, bandCenterY);
        ctx.fillText(seg, cursorX, bandCenterY);
        ctx.restore();
      }

      if (i === activeWordIdx) {
        cueBallX = cursorX + wordOnlyW * wordProgress;
        const bounce = Math.sin(wordProgress * Math.PI);
        cueBallArcY = bandCenterY - fontSize * (0.76 + bounce * 0.36);
      }

      cursorX += segW;
    }

    // Bouncing karaoke cue dot
    ctx.save();
    const dotRadius = Math.max(4, fontSize * 0.13);
    ctx.shadowColor = 'rgba(56, 189, 248, 0.98)';
    ctx.shadowBlur = 14;
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(cueBallX, cueBallArcY, dotRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(cueBallX, cueBallArcY, dotRadius * 0.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (showTranslation && line.translation) {
      this.drawTranslationLine(width, bandCenterY, fontSize, maxTextWidth, line.translation);
    } else if (nextLine && nextLine.text && nextLine.text !== '♪') {
      // Subtle upcoming next-line cue for karaoke singers
      let nextSize = Math.round(Math.max(15, fontSize * 0.54));
      ctx.font = `600 ${nextSize}px ${fontFamily}`;
      const nextW = ctx.measureText(nextLine.text).width;
      if (nextW > maxTextWidth && nextW > 0) {
        nextSize = Math.max(13, Math.floor(nextSize * (maxTextWidth / nextW)));
        ctx.font = `600 ${nextSize}px ${fontFamily}`;
      }
      ctx.textAlign = 'center';
      ctx.lineWidth = Math.max(2, nextSize * 0.14);
      ctx.strokeStyle = 'rgba(6, 7, 10, 0.78)';
      ctx.fillStyle = 'rgba(203, 213, 225, 0.52)';
      const nextY = bandCenterY + fontSize * 1.15;
      ctx.strokeText(nextLine.text, width / 2, nextY);
      ctx.fillText(nextLine.text, width / 2, nextY);
    }

    ctx.restore();
  }

  /**
   * Shaking letters animation:
   * Renders every glyph independently with high-frequency multi-sine jitter,
   * micro-rotation, and audio-bass impulse tremor.
   */
  private drawShakingLyrics(width: number, height: number, phrase: ActivePhraseSnapshot): void {
    const ctx = this.ctx2d;
    const { line, visibleCount, style, position, showTranslation } = phrase;
    const words = line.words.slice(0, visibleCount);
    if (words.length === 0) return;

    const isPortrait = height > width;
    const shortEdge = Math.min(width, height);
    const maxTextWidth = width * (isPortrait ? 0.88 : 0.82);
    let fontSize = this.computeBaseFontSize(style, shortEdge, 1.02);
    const fontFamily = this.pendingLyricsFont;
    const joinedPhrase = words.map((w) => w.text).join(' ');

    ctx.save();
    ctx.font = `800 ${fontSize}px ${fontFamily}`;
    let totalWidth = ctx.measureText(joinedPhrase).width;
    if (totalWidth > maxTextWidth && totalWidth > 0) {
      fontSize = Math.max(18, Math.floor(fontSize * (maxTextWidth / totalWidth)));
      ctx.font = `800 ${fontSize}px ${fontFamily}`;
      totalWidth = ctx.measureText(joinedPhrase).width;
    }

    const bandCenterY =
      position === 'center' ? height * 0.5 : height * (isPortrait ? 0.79 : 0.82);

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(3, fontSize * 0.16);
    ctx.strokeStyle = 'rgba(6, 7, 10, 0.94)';

    const t = this.pendingNowSec;
    const bassBoost = 1 + this.pendingAudio.bass * 1.35 + this.pendingAudio.beatImpulse * 0.9;
    let cursorX = width / 2 - totalWidth / 2;
    let globalCharIdx = 0;
    const spaceW = ctx.measureText(' ').width;
    const activeWordIdx = words.length - 1;

    for (let w = 0; w < words.length; w++) {
      const chars = Array.from(words[w].text);
      const isCurrentWord = w === activeWordIdx;
      const shakeAmp = (isCurrentWord ? fontSize * 0.13 : fontSize * 0.042) * bassBoost;
      const rotAmp = isCurrentWord ? 0.13 * Math.min(1.8, bassBoost) : 0.04;

      for (let c = 0; c < chars.length; c++) {
        const ch = chars[c];
        const chW = ctx.measureText(ch).width;
        const dx =
          (Math.sin(t * 58 + globalCharIdx * 17.3) +
            Math.cos(t * 79 + globalCharIdx * 9.7) * 0.5) *
          shakeAmp;
        const dy =
          (Math.cos(t * 51 + globalCharIdx * 23.1) +
            Math.sin(t * 83 + globalCharIdx * 13.9) * 0.5) *
          shakeAmp;
        const rot = Math.sin(t * 43 + globalCharIdx * 11.1) * rotAmp;
        const popScale = isCurrentWord
          ? 1.06 + Math.abs(Math.sin(t * 18 + globalCharIdx)) * 0.08
          : 1;

        ctx.save();
        ctx.translate(cursorX + chW / 2 + dx, bandCenterY + dy);
        ctx.rotate(rot);
        ctx.scale(popScale, popScale);

        if (isCurrentWord) {
          ctx.shadowColor = 'rgba(251, 146, 60, 0.98)';
          ctx.shadowBlur = 18;
          ctx.fillStyle = '#fde047';
        } else {
          ctx.shadowColor = 'rgba(255, 255, 255, 0.45)';
          ctx.shadowBlur = 8;
          ctx.fillStyle = '#ffffff';
        }

        ctx.strokeText(ch, 0, 0);
        ctx.fillText(ch, 0, 0);
        ctx.restore();

        cursorX += chW;
        globalCharIdx++;
      }

      if (w < words.length - 1) {
        cursorX += spaceW;
        globalCharIdx++;
      }
    }

    if (showTranslation && line.translation) {
      this.drawTranslationLine(width, bandCenterY, fontSize, maxTextWidth, line.translation);
    }

    ctx.restore();
  }

  /**
   * Custom Text Animator mode:
   * Drives every letter via textAnimator.ts (built-in Animator presets or user math formulas)
   * with live audio-band reactivity before passing through the GLSL Effect Runner.
   */
  private drawCustomAnimatedLyrics(
    width: number,
    height: number,
    phrase: ActivePhraseSnapshot
  ): void {
    const settings = this.pendingLyricsSettings;
    if (!settings) return;

    const ctx = this.ctx2d;
    const { line, visibleCount, wordProgress, lineProgress, style, position, showTranslation } =
      phrase;
    const words = line.words.slice(0, visibleCount);
    if (words.length === 0) return;

    const animCfg = settings.animator;
    const isPortrait = height > width;
    const shortEdge = Math.min(width, height);
    const maxTextWidth = width * (isPortrait ? 0.88 : 0.82);
    let fontSize = this.computeBaseFontSize(style, shortEdge);
    const fontFamily = this.pendingLyricsFont;

    const totalChars = words.reduce((acc, w) => acc + Array.from(w.text).length, 0);
    const tracking = Math.max(-4, Math.min(18, animCfg.letterSpacing));
    const joinedPhrase = words.map((w) => w.text).join(' ');

    ctx.save();
    ctx.font = `700 ${fontSize}px ${fontFamily}`;
    let totalWidth =
      ctx.measureText(joinedPhrase).width + Math.max(0, totalChars - 1) * tracking;
    if (totalWidth > maxTextWidth && totalWidth > 0) {
      fontSize = Math.max(18, Math.floor(fontSize * (maxTextWidth / totalWidth)));
      ctx.font = `700 ${fontSize}px ${fontFamily}`;
      totalWidth =
        ctx.measureText(joinedPhrase).width + Math.max(0, totalChars - 1) * tracking;
    }

    const bandCenterY =
      position === 'center' ? height * 0.5 : height * (isPortrait ? 0.79 : 0.82);

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(3, fontSize * 0.15);
    ctx.strokeStyle = 'rgba(6, 7, 10, 0.92)';

    const spaceW = ctx.measureText(' ').width;
    let cursorX = width / 2 - totalWidth / 2;
    let globalCharIdx = 0;
    const activeWordIdx = words.length - 1;
    const audio = this.pendingAudio;

    for (let w = 0; w < words.length; w++) {
      const chars = Array.from(words[w].text);
      const isCurrentWord = w === activeWordIdx;

      for (let c = 0; c < chars.length; c++) {
        const ch = chars[c];
        const chW = ctx.measureText(ch).width;
        const transform = evaluateTextAnimatorChar(
          animCfg,
          {
            t: this.pendingNowSec,
            i: globalCharIdx,
            n: Math.max(1, totalChars),
            w,
            wp: isCurrentWord ? wordProgress : 1,
            lp: lineProgress,
            active: 1,
            current: isCurrentWord ? 1 : 0,
            amp: animCfg.amplitude,
            freq: animCfg.frequency,
            stagger: animCfg.staggerMs / 1000,
            bass: audio.bass,
            mid: audio.mid,
            treble: audio.treble,
            energy: audio.energy,
            beat: audio.beatImpulse,
            pi: Math.PI,
            tau: Math.PI * 2,
          },
          audio
        );

        ctx.save();
        ctx.globalAlpha = transform.alpha;
        ctx.translate(cursorX + chW / 2 + transform.dx, bandCenterY + transform.dy);
        ctx.rotate(transform.rotationRad);
        ctx.scale(transform.scale, transform.scale);

        if (isCurrentWord) {
          ctx.shadowColor = 'rgba(245, 158, 11, 0.98)';
          ctx.shadowBlur = 18;
          ctx.fillStyle = '#fde047';
        } else {
          ctx.shadowColor = 'rgba(255, 255, 255, 0.45)';
          ctx.shadowBlur = 8;
          ctx.fillStyle = '#ffffff';
        }

        ctx.strokeText(ch, 0, 0);
        ctx.fillText(ch, 0, 0);
        ctx.restore();

        cursorX += chW + tracking;
        globalCharIdx++;
      }

      if (w < words.length - 1) {
        cursorX += spaceW;
      }
    }

    if (showTranslation && line.translation) {
      this.drawTranslationLine(width, bandCenterY, fontSize, maxTextWidth, line.translation);
    }

    ctx.restore();
  }

  private redrawOverlayTexture(width: number, height: number): void {
    if (this.canvas2d.width !== width || this.canvas2d.height !== height) {
      this.canvas2d.width = width;
      this.canvas2d.height = height;
    }

    this.ctx2d.clearRect(0, 0, width, height);

    if (this.pendingFpsSettings.enabled) {
      this.drawFpsCorner(width, height);
    }

    if (this.pendingPhrase) {
      switch (this.pendingPhrase.animation) {
        case 'brat':
          this.drawBratLyrics(width, height, this.pendingPhrase);
          break;
        case 'karaoke':
          this.drawKaraokeLyrics(width, height, this.pendingPhrase);
          break;
        case 'shaking':
          this.drawShakingLyrics(width, height, this.pendingPhrase);
          break;
        case 'custom':
          this.drawCustomAnimatedLyrics(width, height, this.pendingPhrase);
          break;
        case 'classic':
        default:
          this.drawClassicLyrics(width, height, this.pendingPhrase);
          break;
      }
    }

    const gl = this.gl;
    if (this.texture) {
      const prevFlipY = Boolean(gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL));
      const prevPremult = Boolean(gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL));
      const prevAlignment = gl.getParameter(gl.UNPACK_ALIGNMENT) as number;

      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);

      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.canvas2d);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.bindTexture(gl.TEXTURE_2D, null);

      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, prevFlipY ? 1 : 0);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, prevPremult ? 1 : 0);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, prevAlignment);
    }
  }

  private injectIntoTargetFrameBuffer(): void {
    if (!this.texture) return;

    const gl = this.gl;
    const { targetFrameBuffer, texsizeX, texsizeY } = this.renderer;

    this.renderer.bindFrambufferAndSetViewport(targetFrameBuffer, texsizeX, texsizeY);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.SCISSOR_TEST);
    gl.colorMask(true, true, true, true);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    let accent: [number, number, number];
    if (this.pendingPhrase?.animation === 'brat') {
      const { bgColor, isTransparentBg, inkColor } = resolveBratColors(this.pendingPhrase);
      const [r, g, b] = parseHexRgb(isTransparentBg ? inkColor : bgColor);
      accent = [r / 255, g / 255, b / 255];
    } else if (this.pendingPhrase?.animation === 'karaoke') {
      accent = [0.22, 0.74, 0.97];
    } else {
      accent = [0.96, 0.62, 0.04];
    }

    this.glslRunner.drawOverlay(this.texture, this.sampler, {
      width: Math.max(1, texsizeX),
      height: Math.max(1, texsizeY),
      timeSec: this.pendingNowSec,
      audio: this.pendingAudio,
      wordProgress: this.pendingPhrase?.wordProgress ?? 0,
      lineProgress: this.pendingPhrase?.lineProgress ?? 0,
      intensity: this.pendingLyricsSettings?.glslEffect.intensity ?? 1,
      accentColor: accent,
    });
  }

  public dispose(): void {
    if (this.renderer.__overlayHooked) {
      this.renderer.renderToScreen = this.originalRenderToScreen;
      this.renderer.__overlayHooked = false;
    }
    this.glslRunner.dispose();
    const gl = this.gl;
    if (this.texture) gl.deleteTexture(this.texture);
    if (this.sampler) gl.deleteSampler(this.sampler);
    this.texture = null;
    this.sampler = null;
  }
}
