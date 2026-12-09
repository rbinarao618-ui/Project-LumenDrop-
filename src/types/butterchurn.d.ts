declare module 'butterchurn' {
  export interface ButterchurnVisualizerOptions {
    width: number;
    height: number;
    pixelRatio?: number;
    textureRatio?: number;
    meshWidth?: number;
    meshHeight?: number;
    outputFXAA?: boolean;
  }

  export interface ButterchurnRendererSizeOptions {
    pixelRatio?: number;
    textureRatio?: number;
    meshWidth?: number;
    meshHeight?: number;
  }

  export type ButterchurnPresetData = Record<string, unknown>;

  export interface ButterchurnVisualizer {
    connectAudio(audioNode: AudioNode): void;
    disconnectAudio(audioNode: AudioNode): void;
    loadPreset(preset: ButterchurnPresetData, blendTime?: number): void;
    setRendererSize(width: number, height: number, opts?: ButterchurnRendererSizeOptions): void;
    setInternalMeshSize(width: number, height: number): void;
    setOutputAA(useAA: boolean): void;
    render(opts?: { elapsedTime?: number }): void;
    launchSongTitleAnim(text: string): void;
  }

  export interface ButterchurnModule {
    createVisualizer(
      context: AudioContext,
      canvas: HTMLCanvasElement,
      opts: ButterchurnVisualizerOptions
    ): ButterchurnVisualizer;
  }

  const butterchurn: ButterchurnModule & { default?: ButterchurnModule };
  export default butterchurn;
}

declare module 'butterchurn-presets' {
  import type { ButterchurnPresetData } from 'butterchurn';

  export interface ButterchurnPresetsModule {
    getPresets(): Record<string, ButterchurnPresetData>;
  }

  const butterchurnPresets: ButterchurnPresetsModule & { default?: ButterchurnPresetsModule };
  export default butterchurnPresets;
}

declare module 'butterchurn-presets/lib/*' {
  import type { ButterchurnPresetsModule } from 'butterchurn-presets';

  const presetPack: ButterchurnPresetsModule & { default?: ButterchurnPresetsModule };
  export default presetPack;
}
