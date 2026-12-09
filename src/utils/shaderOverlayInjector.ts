import type { ButterchurnVisualizer } from 'butterchurn';
import type { AudioReactiveFeatures } from '../types/graphics';
import type {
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
  showTranslation: boolean;
}

export class ShaderOverlayInjector {
  private renderer: ButterchurnRendererInternal;
  private gl: WebGL2RenderingContext;
  private originalRenderToScreen: () => void;

  private canvas2d: HTMLCanvasElement;
  private ctx2d: CanvasRenderingContext2D;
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
              showTranslation: lyricsSettings.showTranslation,
            };

            const isContinuousAnimation = lyricsSettings.animation !== 'classic';
            lyricKey = isContinuousAnimation
              ? `anim:${lyricsSettings.animation}:${activeIdx}:${visibleCount}:${Math.round((nowSeconds ?? syncedTime) * 60)}`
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

  /**
   * Charli XCX "brat"-inspired typography:
   * Signature #8ACE00 acid-lime backdrop card, condensed lowercase black lettering,
   * snappy word-slam pop and subtle low-res halation softness.
   */
  private drawBratLyrics(width: number, height: number, phrase: ActivePhraseSnapshot): void {
    const ctx = this.ctx2d;
    const { line, visibleCount, wordProgress, style, position, showTranslation } = phrase;
    const words = line.words.slice(0, visibleCount);
    if (words.length === 0) return;

    const isPortrait = height > width;
    const shortEdge = Math.min(width, height);
    const maxBoxWidth = width * (isPortrait ? 0.86 : 0.72);
    const baseFontSize = this.computeBaseFontSize(style, shortEdge, 1.05);
    const bratFont = `"Arial Narrow", "Roboto Condensed", "Archivo", "Oswald", ${this.pendingLyricsFont}`;

    const lowerWords = words.map((w) => w.text.toLowerCase());
    const beatSquish =
      1 +
      Math.max(0, 1 - wordProgress * 4.2) * 0.1 +
      this.pendingAudio.beatImpulse * 0.08;

    ctx.save();
    ctx.font = `600 ${baseFontSize}px ${bratFont}`;

    // Wrap lowercase words into balanced brat lines
    const wrappedLines: Array<Array<{ text: string; isLatest: boolean }>> = [];
    let currentLine: Array<{ text: string; isLatest: boolean }> = [];
    let currentLineWidth = 0;
    const spaceW = ctx.measureText(' ').width * 0.88;
    const wrapLimit = maxBoxWidth * 0.86;

    for (let i = 0; i < lowerWords.length; i++) {
      const word = lowerWords[i];
      const wWidth = ctx.measureText(word).width * 0.86;
      const nextWidth = currentLine.length === 0 ? wWidth : currentLineWidth + spaceW + wWidth;
      if (currentLine.length > 0 && nextWidth > wrapLimit) {
        wrappedLines.push(currentLine);
        currentLine = [{ text: word, isLatest: i === lowerWords.length - 1 }];
        currentLineWidth = wWidth;
      } else {
        currentLine.push({ text: word, isLatest: i === lowerWords.length - 1 });
        currentLineWidth = nextWidth;
      }
    }
    if (currentLine.length > 0) wrappedLines.push(currentLine);

    const lineWidths = wrappedLines.map((row) =>
      row.reduce((sum, item, idx) => {
        const w = ctx.measureText(item.text).width * 0.86;
        return sum + w + (idx > 0 ? spaceW : 0);
      }, 0)
    );
    const maxMeasuredW = Math.max(120, ...lineWidths);
    const lineHeight = baseFontSize * 1.14;
    const textBlockH = wrappedLines.length * lineHeight;
    const padX = Math.max(22, baseFontSize * 0.65);
    const padY = Math.max(16, baseFontSize * 0.45);
    const boxW = Math.min(maxBoxWidth, maxMeasuredW + padX * 2);
    const boxH = textBlockH + padY * 2;

    const bandCenterY =
      position === 'center' ? height * 0.5 : height * (isPortrait ? 0.78 : 0.8);

    // Subtle brat card scale slam on word onset & bass pulse
    ctx.translate(width / 2, bandCenterY);
    ctx.scale(beatSquish, 1 + (beatSquish - 1) * 0.85);

    // Acid-lime backdrop with soft edge halation
    ctx.shadowColor = 'rgba(138, 206, 0, 0.72)';
    ctx.shadowBlur = 18;
    ctx.fillStyle = '#8ACE00';
    ctx.fillRect(-boxW / 2, -boxH / 2, boxW, boxH);

    // Crisp low-res anti-aliased dark ink text
    ctx.shadowColor = 'rgba(9, 10, 4, 0.35)';
    ctx.shadowBlur = 2.4;
    ctx.fillStyle = '#090b04';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    const startY = -textBlockH / 2 + lineHeight / 2;
    for (let r = 0; r < wrappedLines.length; r++) {
      const row = wrappedLines[r];
      const rowW = lineWidths[r];
      let cursorX = -rowW / 2;
      const rowY = startY + r * lineHeight;

      for (let c = 0; c < row.length; c++) {
        const token = row[c];
        const rawW = ctx.measureText(token.text).width;
        const compressedW = rawW * 0.86;
        const popScale = token.isLatest
          ? 1 + Math.max(0, 1 - wordProgress * 3.8) * 0.16
          : 1;

        ctx.save();
        ctx.translate(cursorX + compressedW / 2, rowY);
        ctx.scale(0.86 * popScale, 1.03 * popScale);
        ctx.fillText(token.text, -rawW / 2, 0);
        ctx.restore();

        cursorX += compressedW + spaceW;
      }
    }

    ctx.restore();

    if (showTranslation && line.translation) {
      this.drawTranslationLine(
        width,
        bandCenterY + boxH / 2 - baseFontSize * 0.35,
        baseFontSize,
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

    const accent: [number, number, number] =
      this.pendingPhrase?.animation === 'brat'
        ? [0.541, 0.808, 0.0]
        : this.pendingPhrase?.animation === 'karaoke'
        ? [0.22, 0.74, 0.97]
        : [0.96, 0.62, 0.04];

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
