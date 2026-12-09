import type { AudioReactiveFeatures } from '../types/graphics';
import type { TextAnimatorConfig, TextAnimatorPresetId } from '../types/visualizer';

export interface AnimatorEvalContext {
  t: number;
  i: number;
  n: number;
  w: number;
  wp: number;
  lp: number;
  active: number;
  current: number;
  amp: number;
  freq: number;
  stagger: number;
  bass: number;
  mid: number;
  treble: number;
  energy: number;
  beat: number;
  pi: number;
  tau: number;
}

export interface EvaluatedCharTransform {
  dx: number;
  dy: number;
  scale: number;
  rotationRad: number;
  alpha: number;
}

export interface AnimatorPresetMeta {
  id: TextAnimatorPresetId;
  label: string;
  description: string;
}

export const ANIMATOR_PRESETS: AnimatorPresetMeta[] = [
  { id: 'wave', label: 'Wave', description: 'Fluid per-letter sine wave with bass lift' },
  { id: 'bounce', label: 'Bounce', description: 'Elastic syllable bounce on word onset' },
  { id: 'typePop', label: 'Pop In', description: 'Crisp staggered overshoot per letter' },
  { id: 'orbital', label: 'Orbit', description: 'Circular orbital drift around baseline' },
  { id: 'bratPulse', label: 'Brat Pulse', description: 'Punchy beat squish & tight jitter' },
  { id: 'quake', label: 'Quake', description: 'Multi-harmonic kinetic letter vibration' },
  { id: 'custom', label: 'Custom Formula', description: 'Live math expressions for X, Y, Scale, Rot' },
];

type Token =
  | { type: 'num'; value: number }
  | { type: 'ident'; value: string }
  | { type: 'op'; value: string }
  | { type: 'paren'; value: '(' | ')' }
  | { type: 'comma' };

type ExprNode = (ctx: AnimatorEvalContext) => number;

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  PI: Math.PI,
  tau: Math.PI * 2,
  TAU: Math.PI * 2,
  e: Math.E,
};

function deterministicHash(seed: number): number {
  const s = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sin: (x = 0) => Math.sin(x),
  cos: (x = 0) => Math.cos(x),
  tan: (x = 0) => Math.tan(x),
  abs: (x = 0) => Math.abs(x),
  floor: (x = 0) => Math.floor(x),
  ceil: (x = 0) => Math.ceil(x),
  round: (x = 0) => Math.round(x),
  fract: (x = 0) => x - Math.floor(x),
  sqrt: (x = 0) => Math.sqrt(Math.max(0, x)),
  pow: (a = 0, b = 1) => Math.pow(a, b),
  min: (...args) => (args.length ? Math.min(...args) : 0),
  max: (...args) => (args.length ? Math.max(...args) : 0),
  clamp: (x = 0, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x)),
  mix: (a = 0, b = 0, t = 0) => a + (b - a) * t,
  step: (edge = 0, x = 0) => (x < edge ? 0 : 1),
  smoothstep: (e0 = 0, e1 = 1, x = 0) => {
    const denom = Math.max(1e-6, e1 - e0);
    const t = Math.min(1, Math.max(0, (x - e0) / denom));
    return t * t * (3 - 2 * t);
  },
  sign: (x = 0) => Math.sign(x),
  rand: (seed = 0) => deterministicHash(seed),
};

function tokenizeExpression(input: string): Token[] {
  const tokens: Token[] = [];
  let idx = 0;
  while (idx < input.length) {
    const ch = input[idx];
    if (/\s/.test(ch)) {
      idx++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let numStr = '';
      let seenDot = false;
      while (idx < input.length && /[0-9.]/.test(input[idx])) {
        if (input[idx] === '.') {
          if (seenDot) break;
          seenDot = true;
        }
        numStr += input[idx];
        idx++;
      }
      const parsed = Number(numStr);
      if (!Number.isFinite(parsed)) {
        throw new Error(`Invalid number "${numStr}"`);
      }
      tokens.push({ type: 'num', value: parsed });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let ident = '';
      while (idx < input.length && /[A-Za-z0-9_]/.test(input[idx])) {
        ident += input[idx];
        idx++;
      }
      tokens.push({ type: 'ident', value: ident });
      continue;
    }
    if (ch === '(' || ch === ')') {
      tokens.push({ type: 'paren', value: ch });
      idx++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma' });
      idx++;
      continue;
    }
    if ('+-*/%^'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      idx++;
      continue;
    }
    throw new Error(`Unexpected character "${ch}"`);
  }
  return tokens;
}

const VALID_VARS = new Set<keyof AnimatorEvalContext>([
  't',
  'i',
  'n',
  'w',
  'wp',
  'lp',
  'active',
  'current',
  'amp',
  'freq',
  'stagger',
  'bass',
  'mid',
  'treble',
  'energy',
  'beat',
  'pi',
  'tau',
]);

function parseExpressionAst(tokens: Token[]): ExprNode {
  let cursor = 0;

  const peek = () => tokens[cursor];
  const consume = () => tokens[cursor++];

  function parseAdditive(): ExprNode {
    let left = parseMultiplicative();
    while (true) {
      const tok = peek();
      if (tok?.type === 'op' && (tok.value === '+' || tok.value === '-')) {
        consume();
        const right = parseMultiplicative();
        const prevLeft = left;
        left =
          tok.value === '+'
            ? (ctx) => prevLeft(ctx) + right(ctx)
            : (ctx) => prevLeft(ctx) - right(ctx);
      } else {
        break;
      }
    }
    return left;
  }

  function parseMultiplicative(): ExprNode {
    let left = parsePower();
    while (true) {
      const tok = peek();
      if (tok?.type === 'op' && (tok.value === '*' || tok.value === '/' || tok.value === '%')) {
        consume();
        const right = parsePower();
        const prevLeft = left;
        if (tok.value === '*') {
          left = (ctx) => prevLeft(ctx) * right(ctx);
        } else if (tok.value === '/') {
          left = (ctx) => {
            const d = right(ctx);
            return d === 0 ? 0 : prevLeft(ctx) / d;
          };
        } else {
          left = (ctx) => {
            const d = right(ctx);
            return d === 0 ? 0 : prevLeft(ctx) % d;
          };
        }
      } else {
        break;
      }
    }
    return left;
  }

  function parsePower(): ExprNode {
    const base = parseUnary();
    const tok = peek();
    if (tok?.type === 'op' && tok.value === '^') {
      consume();
      const exp = parsePower();
      return (ctx) => Math.pow(base(ctx), exp(ctx));
    }
    return base;
  }

  function parseUnary(): ExprNode {
    const tok = peek();
    if (tok?.type === 'op' && (tok.value === '+' || tok.value === '-')) {
      consume();
      const inner = parseUnary();
      return tok.value === '-' ? (ctx) => -inner(ctx) : inner;
    }
    return parsePrimary();
  }

  function parsePrimary(): ExprNode {
    const tok = consume();
    if (!tok) {
      throw new Error('Unexpected end of expression');
    }

    if (tok.type === 'num') {
      const val = tok.value;
      return () => val;
    }

    if (tok.type === 'paren' && tok.value === '(') {
      const inner = parseAdditive();
      const close = consume();
      if (!close || close.type !== 'paren' || close.value !== ')') {
        throw new Error('Missing closing ")"');
      }
      return inner;
    }

    if (tok.type === 'ident') {
      const next = peek();
      if (next?.type === 'paren' && next.value === '(') {
        consume(); // '('
        const fn = FUNCTIONS[tok.value];
        if (!fn) {
          throw new Error(`Unknown function "${tok.value}"`);
        }
        const args: ExprNode[] = [];
        if (peek()?.type !== 'paren' || (peek() as { value?: string })?.value !== ')') {
          while (true) {
            args.push(parseAdditive());
            const sep = peek();
            if (sep?.type === 'comma') {
              consume();
              continue;
            }
            break;
          }
        }
        const close = consume();
        if (!close || close.type !== 'paren' || close.value !== ')') {
          throw new Error(`Missing ")" after ${tok.value}(...)`);
        }
        return (ctx) => {
          const vals = args.map((a) => a(ctx));
          const res = fn(...vals);
          return Number.isFinite(res) ? res : 0;
        };
      }

      if (tok.value in CONSTANTS) {
        const cVal = CONSTANTS[tok.value];
        return () => cVal;
      }

      if (VALID_VARS.has(tok.value as keyof AnimatorEvalContext)) {
        const key = tok.value as keyof AnimatorEvalContext;
        return (ctx) => ctx[key];
      }

      throw new Error(`Unknown variable "${tok.value}"`);
    }

    throw new Error('Unexpected token in expression');
  }

  const root = parseAdditive();
  if (cursor < tokens.length) {
    throw new Error('Unexpected trailing tokens');
  }
  return root;
}

const expressionCache = new Map<string, { fn: ExprNode | null; error: string | null }>();

export function compileAnimatorExpression(rawExpr: string): {
  fn: ExprNode | null;
  error: string | null;
} {
  const trimmed = rawExpr.trim();
  if (!trimmed) {
    return { fn: () => 0, error: null };
  }
  const cached = expressionCache.get(trimmed);
  if (cached) return cached;

  try {
    const tokens = tokenizeExpression(trimmed);
    const fn = parseExpressionAst(tokens);
    const entry = { fn, error: null };
    if (expressionCache.size > 120) {
      expressionCache.clear();
    }
    expressionCache.set(trimmed, entry);
    return entry;
  } catch (err) {
    const entry = {
      fn: null,
      error: err instanceof Error ? err.message : 'Invalid animator formula',
    };
    expressionCache.set(trimmed, entry);
    return entry;
  }
}

export function evaluateTextAnimatorChar(
  config: TextAnimatorConfig,
  ctx: AnimatorEvalContext,
  audio: AudioReactiveFeatures
): EvaluatedCharTransform {
  const react = 1 + (audio.bass * 0.85 + audio.beatImpulse * 0.75) * config.audioReactivity;
  const amp = config.amplitude * react;
  const freq = config.frequency;
  const stagger = (config.staggerMs / 1000) * Math.PI * 2;
  const rotAmpRad = (config.rotationDeg * Math.PI) / 180;
  const phase = ctx.t * freq + ctx.i * (0.45 + stagger * 0.35);

  switch (config.presetId) {
    case 'wave': {
      const dy = Math.sin(phase) * amp * (ctx.current ? 1.25 : 0.75);
      const dx = Math.cos(phase * 0.6) * amp * 0.18;
      const rot = Math.sin(phase - 0.6) * rotAmpRad * 0.65;
      const scale = 1 + (ctx.current ? config.scalePulse * (0.5 + audio.beatImpulse) : 0);
      return { dx, dy, scale, rotationRad: rot, alpha: 1 };
    }

    case 'bounce': {
      const wordAttack = ctx.current ? Math.sin(Math.min(1, ctx.wp * 1.45) * Math.PI) : 0;
      const bounceWave = Math.abs(Math.sin(ctx.t * freq * 0.9 + ctx.i * 0.4));
      const dy = -(bounceWave * amp * 0.75 + wordAttack * amp * 0.9);
      const scale = 1 + wordAttack * config.scalePulse * 1.25;
      const rot = Math.sin(ctx.t * freq + ctx.i * 0.8) * rotAmpRad * 0.4;
      return { dx: 0, dy, scale, rotationRad: rot, alpha: 1 };
    }

    case 'typePop': {
      const localDelay = ctx.i * (config.staggerMs / 1000);
      const popT = Math.max(0, Math.min(1, (ctx.t - localDelay * 0.25) * 4.5));
      const spring = popT < 1 ? 1 + Math.sin(popT * Math.PI) * 0.32 : 1;
      const dy = (1 - popT) * amp * 0.8;
      const scale = (ctx.current ? 1 + config.scalePulse * 0.7 : 1) * spring;
      return {
        dx: 0,
        dy,
        scale: Math.max(0.2, scale),
        rotationRad: (1 - popT) * rotAmpRad,
        alpha: Math.min(1, popT * 1.4 + 0.15),
      };
    }

    case 'orbital': {
      const r = amp * 0.55;
      const dx = Math.cos(phase) * r;
      const dy = Math.sin(phase * 1.15) * r;
      const rot = Math.sin(phase * 0.5) * rotAmpRad;
      const scale = 1 + Math.sin(phase) * config.scalePulse * 0.55;
      return { dx, dy, scale, rotationRad: rot, alpha: 1 };
    }

    case 'bratPulse': {
      const beatKick = audio.beatImpulse * config.audioReactivity;
      const wordSlam = ctx.current ? Math.max(0, 1 - ctx.wp * 3.5) : 0;
      const scale = 1 + wordSlam * config.scalePulse * 1.5 + beatKick * 0.14;
      const dx = Math.sin(ctx.t * 31 + ctx.i * 7.1) * amp * 0.12 * (0.3 + beatKick);
      const dy = Math.cos(ctx.t * 27 + ctx.i * 5.3) * amp * 0.12 * (0.3 + beatKick);
      const rot = Math.sin(ctx.t * 14 + ctx.i * 3.7) * rotAmpRad * 0.35 * (0.4 + wordSlam);
      return { dx, dy, scale, rotationRad: rot, alpha: 1 };
    }

    case 'quake': {
      const intensity = (ctx.current ? 1.35 : 0.75) * (0.55 + audio.bass * config.audioReactivity);
      const dx =
        (Math.sin(ctx.t * 53 + ctx.i * 19.3) + Math.cos(ctx.t * 71 + ctx.i * 11.7) * 0.5) *
        amp *
        0.34 *
        intensity;
      const dy =
        (Math.cos(ctx.t * 47 + ctx.i * 23.1) + Math.sin(ctx.t * 67 + ctx.i * 7.9) * 0.5) *
        amp *
        0.34 *
        intensity;
      const rot = Math.sin(ctx.t * 41 + ctx.i * 17.1) * rotAmpRad * 0.9 * intensity;
      const scale = 1 + (ctx.current ? config.scalePulse * 0.65 : 0);
      return { dx, dy, scale, rotationRad: rot, alpha: 1 };
    }

    case 'custom': {
      const fx = compileAnimatorExpression(config.customExpressionX);
      const fy = compileAnimatorExpression(config.customExpressionY);
      const fs = compileAnimatorExpression(config.customExpressionScale);
      const fr = compileAnimatorExpression(config.customExpressionRot);

      const safeEval = (fn: ExprNode | null, fallback: number, min: number, max: number) => {
        if (!fn) return fallback;
        try {
          const val = fn(ctx);
          return Number.isFinite(val) ? Math.min(max, Math.max(min, val)) : fallback;
        } catch {
          return fallback;
        }
      };

      return {
        dx: safeEval(fx.fn, 0, -240, 240),
        dy: safeEval(fy.fn, 0, -240, 240),
        scale: safeEval(fs.fn, 1, 0.25, 2.8),
        rotationRad: safeEval(fr.fn, 0, -Math.PI, Math.PI),
        alpha: 1,
      };
    }
  }
}
