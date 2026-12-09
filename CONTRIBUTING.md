# Contributing to LumenDrop

LumenDrop is fully open source under the **MIT License**. Bug fixes, new text animations, Desktop/GLES GLSL text shaders, WebGPU/WebGL2 optimizations, and controller profiles are all welcome.

## Development Setup

```bash
npm install
npm run dev
```

## Before Opening a Pull Request

Make sure both TypeScript checks and the static production build (including GitHub Pages presets output) succeed cleanly:

```bash
npm run lint
npm run build
```

## Great Places to Hack On

- **Desktop Shell & PWA**: `electron/main.cjs`, `electron/preload.cjs`, `electron-builder.json`, and `vite.config.ts`
- **Text Animations & Animator Presets**: `src/utils/textAnimator.ts` and `src/utils/shaderOverlayInjector.ts`
- **Desktop & GLES GLSL Text Effects**: `src/utils/glslTextEffectRunner.ts`
- **GPU Compositor, FSR-Style Upscaling, Frame Gen & Batching**: `src/engine/` and `src/workers/engineCoordinator.worker.ts`
- **Controller Keybind Profiles**: `src/types/visualizer.ts` and `src/hooks/useKeybinds.ts`

## Guidelines

- Keep all rendering client-safe and compatible with static GitHub Pages builds (`./` relative paths, zero required backend secrets).
- Preserve attribution and `X-Client-ID` / `User-Agent` headers when touching external lyrics integrations (`lrc.red`, LRCLIB).
- Never make false claims about official hardware/vendor certifications or native browser APIs.
