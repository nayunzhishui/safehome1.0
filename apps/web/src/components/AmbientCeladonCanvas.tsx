// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 首页博物意象光影与粒子舞台（昼夜自然光影自适应版）：
// 1. 零依赖 WebGL2 GLSL：明快通透的青瓷翡翠/暖琥珀水墨流动 + 5 束随昼夜时段变化入射角与色温的斜射体积光 + 情绪色温联动 + 光标水墨扰动
// 2. 昼夜自然光影（Circadian Lighting）：晨雾青瓷(05-11) / 午后暖茶(12-17) / 黄昏琥珀(18-20) / 深夜护眼台灯低眩光暖光(21-04)
// 3. Canvas 2D 三层意象粒子：13 片轻飘半透明青竹叶/水彩光瓣 + 56 颗随昼夜与情绪变化的微尘光点 + 光标轻拂水墨涟漪环
// 严控资源：0 外部依赖、离屏与后台自动暂停、完整响应 prefers-reduced-motion 与无 WebGL2 优雅降级。
import { useEffect, useRef } from "react";

export type AmbientMoodTone = "calm" | "warm" | "cool" | "deep";
export type CircadianPhase = "morning" | "afternoon" | "dusk" | "night";

export interface CircadianLightProfile {
  phase: CircadianPhase;
  label: string;
  warmth: number;
  nightFactor: number;
  rayX: number;
  rayY: number;
}

export function resolveCircadianLight(hourInput?: number): CircadianLightProfile {
  const hour =
    typeof hourInput === "number" && Number.isFinite(hourInput)
      ? ((Math.floor(hourInput) % 24) + 24) % 24
      : new Date().getHours();

  if (hour >= 5 && hour < 12) {
    return {
      phase: "morning",
      label: "晨雾青瓷光",
      warmth: 0.05,
      nightFactor: 0,
      rayX: 0.88,
      rayY: 0.78,
    };
  }
  if (hour >= 12 && hour < 18) {
    return {
      phase: "afternoon",
      label: "午后暖茶光",
      warmth: 0.36,
      nightFactor: 0,
      rayX: 0.82,
      rayY: 0.62,
    };
  }
  if (hour >= 18 && hour < 21) {
    return {
      phase: "dusk",
      label: "黄昏琥珀光",
      warmth: 0.68,
      nightFactor: 0.22,
      rayX: 0.94,
      rayY: 0.36,
    };
  }
  return {
    phase: "night",
    label: "深夜台灯柔光",
    warmth: 0.95,
    nightFactor: 0.78,
    rayX: 0.76,
    rayY: 0.44,
  };
}

export interface AmbientCeladonCanvasProps {
  moodTone?: AmbientMoodTone;
  circadian?: CircadianLightProfile;
  className?: string;
}

const VERTEX_SHADER_SRC = `#version 300 es
precision highp float;
const vec2 POSITIONS[3] = vec2[3](
  vec2(-1.0, -1.0),
  vec2(3.0, -1.0),
  vec2(-1.0, 3.0)
);
out vec2 vUv;
void main() {
  vec2 p = POSITIONS[gl_VertexID];
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER_SRC = `#version 300 es
precision mediump float;

in vec2 vUv;
out vec4 fragColor;

uniform float uTime;
uniform vec2 uResolution;
uniform vec2 uPointer;
uniform float uPointerStrength;
uniform vec3 uToneWeights; // x = warm, y = cool, z = deep
uniform vec4 uCircadian;   // x = warmth, y = nightFactor, z = rayX, w = rayY

vec2 hash2(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(dot(hash2(i + vec2(0.0, 0.0)), f - vec2(0.0, 0.0)),
        dot(hash2(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0)), u.x),
    mix(dot(hash2(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0)),
        dot(hash2(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float value = 0.0;
  float amp = 0.54;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    value += amp * noise(p);
    p = rot * p * 1.94 + vec2(0.19, 0.13);
    amp *= 0.5;
  }
  return value;
}

void main() {
  vec2 uv = vUv;
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 st = vec2((uv.x - 0.5) * aspect, uv.y - 0.5);

  float t = uTime * 0.135;

  // Domain-warped translucent watercolor wash
  vec2 warpA = vec2(
    fbm(st * 1.32 + vec2(t * 0.72, -t * 0.46)),
    fbm(st * 1.32 + vec2(-t * 0.52, t * 0.62) + vec2(4.2, 1.7))
  );
  vec2 warpB = vec2(
    fbm(st * 1.85 + warpA * 0.78 + vec2(-t * 0.38, t * 0.44) + vec2(1.9, 6.1)),
    fbm(st * 1.85 + warpA * 0.78 + vec2(t * 0.44, t * 0.34) + vec2(7.3, 2.4))
  );

  // Pointer-driven watercolor ripple displacement
  vec2 pOffset = vec2((uPointer.x - 0.5) * aspect, (1.0 - uPointer.y) - 0.5);
  float distToPointer = length(st - pOffset);
  float pointerHalo = exp(-distToPointer * distToPointer * 3.4) * uPointerStrength;
  float pointerWave = sin(distToPointer * 14.0 - uTime * 3.0) * exp(-distToPointer * 3.2) * uPointerStrength;

  float field = fbm(st * 1.18 + warpB * 0.85 + vec2(pointerWave * 0.08 + pointerHalo * 0.16));
  float ribbon = fbm(st * 1.65 - warpA * 0.72 + vec2(t * 0.28, -t * 0.22));

  // Circadian adaptive rice-paper & oriental celadon/amber palette (AA/AAA contrast preserved at all hours)
  float cWarmth = clamp(uCircadian.x, 0.0, 1.0);
  float cNight = clamp(uCircadian.y, 0.0, 1.0);

  vec3 dayRicePaper = vec3(0.965, 0.955, 0.933);   // #F6F4EE
  vec3 lampRicePaper = vec3(0.952, 0.936, 0.904);  // #F3EFE7 gentle lamplit paper
  vec3 ricePaper = mix(dayRicePaper, lampRicePaper, cNight * 0.58 + cWarmth * 0.16);

  vec3 sunlitIvory = mix(vec3(1.000, 0.985, 0.952), vec3(0.992, 0.946, 0.868), cWarmth * 0.65);
  vec3 celadonJade = mix(vec3(0.555, 0.805, 0.772), vec3(0.540, 0.748, 0.725), cNight * 0.45);
  vec3 celadonMist = mix(vec3(0.715, 0.880, 0.850), vec3(0.710, 0.835, 0.804), cNight * 0.45);
  vec3 morningAmber = mix(vec3(0.955, 0.812, 0.640), vec3(0.938, 0.768, 0.576), cWarmth * 0.65);
  vec3 peachGlow = mix(vec3(0.935, 0.745, 0.568), vec3(0.904, 0.708, 0.525), cWarmth * 0.55);
  vec3 pineWash = vec3(0.515, 0.730, 0.735);

  float wWarm = uToneWeights.x;
  float wCool = uToneWeights.y;
  float wDeep = uToneWeights.z;
  float wCalm = max(0.0, 1.0 - wWarm - wCool - wDeep);

  // Rich flowing diagonal watercolor layers
  float washLeft = smoothstep(-0.42, 0.68, field * 0.92 - st.x * 0.52 + st.y * 0.34);
  float washRight = smoothstep(-0.34, 0.74, -field * 0.76 + st.x * 0.46 - st.y * 0.22);
  float washRibbon = smoothstep(0.08, 0.72, ribbon * 0.95 + 0.26);

  vec3 leftPigment =
    celadonJade * (wCalm * 0.78 + wCool * 0.92 + wDeep * 0.42) +
    morningAmber * (wWarm * 0.88 + wCalm * 0.18 + wDeep * 0.18) +
    pineWash * (wDeep * 0.40 + wCool * 0.08) +
    peachGlow * (wWarm * 0.12);

  vec3 rightPigment =
    morningAmber * (wCalm * 0.76 + wWarm * 0.58 + wCool * 0.16 + wDeep * 0.24) +
    peachGlow * (wWarm * 0.42 + wCalm * 0.16) +
    celadonMist * (wCool * 0.72 + wDeep * 0.42 + wCalm * 0.08) +
    pineWash * (wDeep * 0.34 + wCool * 0.12);

  // Gently blend evening/night warmth into right-side lamp glow while keeping celadon left anchor
  rightPigment = mix(rightPigment, mix(morningAmber, peachGlow, 0.42), cWarmth * 0.24);
  leftPigment = mix(leftPigment, pineWash, cNight * 0.18);

  vec3 ribbonPigment = mix(celadonMist, morningAmber, clamp(0.42 + wWarm * 0.38 - wCool * 0.32 + cWarmth * 0.22, 0.08, 0.92));

  vec3 col = ricePaper;
  float pigmentScale = mix(1.0, 0.86, cNight);
  col = mix(col, leftPigment, washLeft * 0.68 * pigmentScale);
  col = mix(col, rightPigment, washRight * 0.64 * pigmentScale);
  col = mix(col, ribbonPigment, washRibbon * 0.34 * pigmentScale);

  // Circadian volumetric diagonal God Rays (angle shifts across morning -> dusk -> lamplit night)
  vec2 rayOrigin = vec2(uCircadian.z * aspect, uCircadian.w);
  vec2 toPixel = st - rayOrigin;
  float rayAngle = atan(toPixel.y, toPixel.x);
  float rayDist = length(toPixel);
  float rayAtten = exp(-rayDist * mix(0.62, 0.74, cNight)) * smoothstep(0.04, 0.28, rayDist);

  float beam1 = pow(0.5 + 0.5 * sin(rayAngle * 9.0 + t * 0.65 + warpA.x * 1.1), 4.0);
  float beam2 = pow(0.5 + 0.5 * sin(rayAngle * 15.0 - t * 0.48 + warpB.y * 0.9 + 1.4), 5.0);
  float diagCoord = st.x * mix(0.68, 0.56, cWarmth) + st.y * mix(0.73, 0.82, cWarmth);
  float softShaftA = exp(-pow((diagCoord - 0.16 - sin(t * 0.55) * 0.08) * 3.1, 2.0));
  float softShaftB = exp(-pow((diagCoord + 0.30 + cos(t * 0.42) * 0.07) * 4.0, 2.0));

  float godRayIntensity = clamp(
    (beam1 * 0.52 + beam2 * 0.34) * rayAtten + (softShaftA * 0.42 + softShaftB * 0.26),
    0.0,
    1.0
  );
  vec3 rayColor = mix(sunlitIvory, morningAmber, clamp(0.28 + wWarm * 0.28 - wCool * 0.14 + cWarmth * 0.34, 0.12, 0.88));
  float glareSoften = mix(0.54, 0.38, cNight);
  col = mix(col, rayColor, godRayIntensity * glareSoften);

  // Pointer-reactive luminous watercolor bloom
  vec3 pointerColor = mix(sunlitIvory, celadonMist, clamp(0.32 + wCool * 0.42 - cWarmth * 0.18, 0.08, 0.85));
  col = mix(col, pointerColor, clamp((pointerHalo * 0.42 + max(0.0, pointerWave) * 0.16) * mix(1.0, 0.82, cNight), 0.0, 0.46));

  // Softly taper into base rice-paper at bottom seam so section transition feels effortless
  float bottomFade = smoothstep(0.0, 0.22, uv.y);
  float topSoft = 0.72 + 0.28 * smoothstep(1.0, 0.92, uv.y);
  col = mix(ricePaper, col, bottomFade * topSoft);

  // Tactile cold-pressed rice-paper micro-grain
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  col += (grain - 0.5) * 0.014;

  fragColor = vec4(col, 1.0);
}
`;

interface DustMote {
  x: number;
  y: number;
  r: number;
  vy: number;
  vx: number;
  phase: number;
  sway: number;
  alpha: number;
  warm: boolean;
}

interface BotanicalLeaf {
  x: number;
  y: number;
  length: number;
  width: number;
  vx: number;
  vy: number;
  rotation: number;
  rotSpeed: number;
  tumblePhase: number;
  tumbleSpeed: number;
  swayPhase: number;
  kind: "bamboo" | "petal";
  alpha: number;
}

interface PointerRipple {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  alpha: number;
  warm: boolean;
}

function getToneTarget(tone: AmbientMoodTone): [number, number, number] {
  if (tone === "warm") return [1, 0, 0];
  if (tone === "cool") return [0, 1, 0];
  if (tone === "deep") return [0, 0, 1];
  return [0, 0, 0];
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function drawBotanicalLeaf(
  ctx: CanvasRenderingContext2D,
  leaf: BotanicalLeaf,
  t: number,
  warmBias: number,
  coolBias: number,
  circadianWarmth: number,
  edgeAlpha: number,
) {
  const tumble = 0.42 + 0.58 * Math.abs(Math.cos(leaf.tumblePhase + t * leaf.tumbleSpeed));
  const finalAlpha = leaf.alpha * edgeAlpha;
  if (finalAlpha < 0.02) return;

  ctx.save();
  ctx.translate(leaf.x, leaf.y);
  ctx.rotate(leaf.rotation);
  ctx.scale(1, tumble);

  if (leaf.kind === "bamboo") {
    const r = Math.round(52 + warmBias * 34 + circadianWarmth * 16 - coolBias * 12);
    const g = Math.round(138 + coolBias * 14 - warmBias * 8 - circadianWarmth * 6);
    const b = Math.round(132 + coolBias * 16 - warmBias * 24 - circadianWarmth * 14);

    const grad = ctx.createLinearGradient(-leaf.length * 0.5, 0, leaf.length * 0.5, 0);
    grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${(finalAlpha * 0.55).toFixed(3)})`);
    grad.addColorStop(0.52, `rgba(${r + 22}, ${g + 26}, ${b + 20}, ${finalAlpha.toFixed(3)})`);
    grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, ${(finalAlpha * 0.42).toFixed(3)})`);

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(-leaf.length * 0.5, 0);
    ctx.quadraticCurveTo(0, -leaf.width, leaf.length * 0.5, 0);
    ctx.quadraticCurveTo(0, leaf.width, -leaf.length * 0.5, 0);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = `rgba(${r - 12}, ${g - 14}, ${b - 12}, ${(finalAlpha * 0.5).toFixed(3)})`;
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(-leaf.length * 0.42, 0);
    ctx.lineTo(leaf.length * 0.42, 0);
    ctx.stroke();
  } else {
    const useAmber = coolBias < 0.65 || circadianWarmth > 0.5;
    const r = useAmber ? 228 : 146;
    const g = useAmber ? 168 : 204;
    const b = useAmber ? 108 : 196;

    const grad = ctx.createRadialGradient(0, -leaf.width * 0.2, 1, 0, 0, leaf.length * 0.65);
    grad.addColorStop(0, `rgba(255, 248, 236, ${(finalAlpha * 0.92).toFixed(3)})`);
    grad.addColorStop(0.55, `rgba(${r}, ${g}, ${b}, ${finalAlpha.toFixed(3)})`);
    grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, ${(finalAlpha * 0.15).toFixed(3)})`);

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(0, 0, leaf.length * 0.48, leaf.width * 0.72, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

export function AmbientCeladonCanvas({
  moodTone = "calm",
  circadian,
  className = "",
}: AmbientCeladonCanvasProps) {
  const activeCircadian = circadian || resolveCircadianLight();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const glCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const particleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const toneRef = useRef<AmbientMoodTone>(moodTone);
  const circadianRef = useRef<CircadianLightProfile>(activeCircadian);

  useEffect(() => {
    toneRef.current = moodTone;
  }, [moodTone]);

  useEffect(() => {
    circadianRef.current = activeCircadian;
  }, [activeCircadian]);

  useEffect(() => {
    const host = hostRef.current;
    const glCanvas = glCanvasRef.current;
    const pCanvas = particleCanvasRef.current;
    if (!host || !glCanvas || !pCanvas) return;

    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let gl: WebGL2RenderingContext | null = null;
    let program: WebGLProgram | null = null;
    let vao: WebGLVertexArrayObject | null = null;
    let uTime: WebGLUniformLocation | null = null;
    let uResolution: WebGLUniformLocation | null = null;
    let uPointer: WebGLUniformLocation | null = null;
    let uPointerStrength: WebGLUniformLocation | null = null;
    let uToneWeights: WebGLUniformLocation | null = null;
    let uCircadian: WebGLUniformLocation | null = null;

    try {
      gl = glCanvas.getContext("webgl2", {
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: "low-power",
        preserveDrawingBuffer: false,
      });
      if (gl) {
        const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
        const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
        if (vs && fs) {
          program = gl.createProgram();
          if (program) {
            gl.attachShader(program, vs);
            gl.attachShader(program, fs);
            gl.linkProgram(program);
            if (gl.getProgramParameter(program, gl.LINK_STATUS)) {
              vao = gl.createVertexArray();
              uTime = gl.getUniformLocation(program, "uTime");
              uResolution = gl.getUniformLocation(program, "uResolution");
              uPointer = gl.getUniformLocation(program, "uPointer");
              uPointerStrength = gl.getUniformLocation(program, "uPointerStrength");
              uToneWeights = gl.getUniformLocation(program, "uToneWeights");
              uCircadian = gl.getUniformLocation(program, "uCircadian");
            } else {
              gl.deleteProgram(program);
              program = null;
            }
          }
          gl.deleteShader(vs);
          gl.deleteShader(fs);
        }
      }
    } catch {
      gl = null;
      program = null;
    }

    const ctx = pCanvas.getContext("2d");
    let width = Math.max(host.clientWidth, 320);
    let height = Math.max(host.clientHeight, 320);
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const createMotes = (w: number, h: number): DustMote[] => {
      const count = w < 720 ? 28 : 56;
      const list: DustMote[] = [];
      for (let i = 0; i < count; i++) {
        const seed = (i + 1) * 1.6180339;
        list.push({
          x: (Math.sin(seed * 13.7) * 0.5 + 0.5) * w,
          y: (Math.cos(seed * 7.3) * 0.5 + 0.5) * h,
          r: 1.45 + ((i * 37) % 10) * 0.34,
          vy: -(0.16 + ((i * 19) % 10) * 0.036),
          vx: (((i * 23) % 10) - 4.2) * 0.028,
          phase: seed * 3.1,
          sway: 0.22 + ((i * 11) % 7) * 0.048,
          alpha: 0.34 + ((i * 29) % 10) * 0.044,
          warm: i % 2 === 0,
        });
      }
      return list;
    };

    const createLeaves = (w: number, h: number): BotanicalLeaf[] => {
      const count = w < 720 ? 7 : 13;
      const list: BotanicalLeaf[] = [];
      for (let i = 0; i < count; i++) {
        const seed = (i + 2.3) * 2.2360679;
        const isBamboo = i % 3 !== 2;
        list.push({
          x: (Math.sin(seed * 11.3) * 0.5 + 0.5) * w,
          y: (Math.cos(seed * 5.9) * 0.5 + 0.5) * h,
          length: isBamboo ? 22 + (i % 4) * 6 : 11 + (i % 3) * 4,
          width: isBamboo ? 4.6 + (i % 3) * 1.3 : 6.4 + (i % 3) * 1.8,
          vx: -(0.22 + (i % 5) * 0.075),
          vy: 0.16 + (i % 4) * 0.065,
          rotation: seed * 1.7,
          rotSpeed: (i % 2 === 0 ? 1 : -1) * (0.0045 + (i % 4) * 0.0018),
          tumblePhase: seed * 2.4,
          tumbleSpeed: 0.55 + (i % 5) * 0.16,
          swayPhase: seed * 1.3,
          kind: isBamboo ? "bamboo" : "petal",
          alpha: isBamboo ? 0.34 + (i % 4) * 0.065 : 0.38 + (i % 3) * 0.075,
        });
      }
      return list;
    };

    let motes = createMotes(width, height);
    let leaves = createLeaves(width, height);
    const ripples: PointerRipple[] = [];
    let lastRippleAt = 0;

    const resize = () => {
      width = Math.max(host.clientWidth, 320);
      height = Math.max(host.clientHeight, 320);
      dpr = Math.min(window.devicePixelRatio || 1, 2);

      const glScale = Math.min(dpr * 0.72, 1.25);
      glCanvas.width = Math.max(1, Math.floor(width * glScale));
      glCanvas.height = Math.max(1, Math.floor(height * glScale));
      if (gl) {
        gl.viewport(0, 0, glCanvas.width, glCanvas.height);
      }

      pCanvas.width = Math.max(1, Math.floor(width * dpr));
      pCanvas.height = Math.max(1, Math.floor(height * dpr));
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      motes = createMotes(width, height);
      leaves = createLeaves(width, height);
    };

    resize();

    const pointerTarget = { x: 0.64, y: 0.34, active: 0 };
    const pointerCurrent = { x: 0.64, y: 0.34, active: 0 };
    const pointerPx = { x: -999, y: -999 };
    const toneCurrent: [number, number, number] = [...getToneTarget(toneRef.current)];
    const circCurrent = {
      warmth: circadianRef.current.warmth,
      nightFactor: circadianRef.current.nightFactor,
      rayX: circadianRef.current.rayX,
      rayY: circadianRef.current.rayY,
    };

    const onPointerMove = (event: PointerEvent) => {
      if (reducedMotion) return;
      const rect = host.getBoundingClientRect();
      if (
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom
      ) {
        const nx = event.clientX - rect.left;
        const ny = event.clientY - rect.top;
        pointerPx.x = nx;
        pointerPx.y = ny;
        pointerTarget.x = Math.max(0, Math.min(1, nx / Math.max(rect.width, 1)));
        pointerTarget.y = Math.max(0, Math.min(1, ny / Math.max(rect.height, 1)));
        pointerTarget.active = 1;

        const now = performance.now();
        if (now - lastRippleAt > 240 && ripples.length < 7) {
          lastRippleAt = now;
          ripples.push({
            x: nx,
            y: ny,
            radius: 10,
            maxRadius: 72 + (ripples.length % 3) * 18,
            alpha: 0.28,
            warm: toneRef.current === "warm" || circadianRef.current.warmth > 0.6 || ripples.length % 2 === 1,
          });
        }
      } else {
        pointerTarget.active = 0;
        pointerPx.x = -999;
        pointerPx.y = -999;
      }
    };

    const onPointerLeave = () => {
      pointerTarget.active = 0;
      pointerPx.x = -999;
      pointerPx.y = -999;
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerleave", onPointerLeave, { passive: true });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => resize());
      resizeObserver.observe(host);
    }

    let isVisible = true;
    let isDocHidden = typeof document !== "undefined" && document.hidden;

    let intersectionObserver: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      intersectionObserver = new IntersectionObserver(
        (entries) => {
          isVisible = entries.some((entry) => entry.isIntersecting);
        },
        { threshold: 0.01 },
      );
      intersectionObserver.observe(host);
    }

    const onVisibilityChange = () => {
      isDocHidden = document.hidden;
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    let rafId = 0;
    const startTime = performance.now();

    const drawFrame = (now: number, singleStatic = false) => {
      const elapsedSec = singleStatic ? 5.6 : (now - startTime) * 0.001;

      const target = getToneTarget(toneRef.current);
      const lerpFactor = singleStatic ? 1 : 0.042;
      toneCurrent[0] += (target[0] - toneCurrent[0]) * lerpFactor;
      toneCurrent[1] += (target[1] - toneCurrent[1]) * lerpFactor;
      toneCurrent[2] += (target[2] - toneCurrent[2]) * lerpFactor;

      const circTarget = circadianRef.current;
      circCurrent.warmth += (circTarget.warmth - circCurrent.warmth) * lerpFactor;
      circCurrent.nightFactor += (circTarget.nightFactor - circCurrent.nightFactor) * lerpFactor;
      circCurrent.rayX += (circTarget.rayX - circCurrent.rayX) * lerpFactor;
      circCurrent.rayY += (circTarget.rayY - circCurrent.rayY) * lerpFactor;

      pointerCurrent.x += (pointerTarget.x - pointerCurrent.x) * 0.055;
      pointerCurrent.y += (pointerTarget.y - pointerCurrent.y) * 0.055;
      pointerCurrent.active += (pointerTarget.active - pointerCurrent.active) * 0.05;

      if (gl && program && vao) {
        gl.useProgram(program);
        gl.bindVertexArray(vao);
        gl.uniform1f(uTime, elapsedSec);
        gl.uniform2f(uResolution, glCanvas.width, glCanvas.height);
        gl.uniform2f(uPointer, pointerCurrent.x, pointerCurrent.y);
        gl.uniform1f(uPointerStrength, pointerCurrent.active);
        gl.uniform3f(uToneWeights, toneCurrent[0], toneCurrent[1], toneCurrent[2]);
        gl.uniform4f(
          uCircadian,
          circCurrent.warmth,
          circCurrent.nightFactor,
          circCurrent.rayX,
          circCurrent.rayY,
        );
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }

      if (ctx) {
        ctx.clearRect(0, 0, width, height);
        const warmBias = toneCurrent[0];
        const coolBias = toneCurrent[1];
        const nightSoftener = 1 - circCurrent.nightFactor * 0.22;

        // A. Subtle watercolor pointer ripples
        if (!singleStatic) {
          for (let i = ripples.length - 1; i >= 0; i--) {
            const rp = ripples[i];
            rp.radius += 1.05;
            rp.alpha *= 0.962;
            if (rp.radius >= rp.maxRadius || rp.alpha < 0.012) {
              ripples.splice(i, 1);
              continue;
            }
            const rgb = rp.warm ? "216, 158, 92" : "58, 134, 136";
            ctx.strokeStyle = `rgba(${rgb}, ${(rp.alpha * nightSoftener).toFixed(3)})`;
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            ctx.arc(rp.x, rp.y, rp.radius, 0, Math.PI * 2);
            ctx.stroke();
          }
        }

        // B. Floating sunlit / evening-lantern dust motes & celadon dew specks
        for (let i = 0; i < motes.length; i++) {
          const m = motes[i];
          if (!singleStatic) {
            m.y += m.vy;
            m.x += m.vx + Math.sin(elapsedSec * 0.62 + m.phase) * m.sway;

            if (pointerPx.x > -100) {
              const dx = m.x - pointerPx.x;
              const dy = m.y - pointerPx.y;
              const distSq = dx * dx + dy * dy;
              if (distSq < 25600 && distSq > 1) {
                const dist = Math.sqrt(distSq);
                const push = (1 - dist / 160) * 0.56;
                m.x += (dx / dist) * push;
                m.y += (dy / dist) * push;
              }
            }

            if (m.y < -16) {
              m.y = height + 12;
              m.x = ((m.x % width) + width) % width;
            }
            if (m.x < -16) m.x = width + 12;
            if (m.x > width + 16) m.x = -12;
          }

          const twinkle = singleStatic ? 0.92 : 0.62 + 0.38 * Math.sin(elapsedSec * 1.15 + m.phase);
          const edgeAlpha =
            Math.min(1, m.y / 48) *
            Math.min(1, (height - m.y) / 86);
          const finalAlpha = Math.max(0, m.alpha * twinkle * edgeAlpha * nightSoftener);
          if (finalAlpha < 0.015) continue;

          const useWarmColor =
            circCurrent.warmth > 0.62
              ? m.warm || i % 3 !== 0
              : m.warm
                ? warmBias > 0.15 || coolBias < 0.62
                : warmBias > 0.72;
          const rCore = useWarmColor ? 218 : 48;
          const gCore = useWarmColor ? 156 : 144;
          const bCore = useWarmColor ? 84 : 142;

          const grad = ctx.createRadialGradient(m.x, m.y, 0, m.x, m.y, m.r * 3.8);
          grad.addColorStop(0, `rgba(255, 252, 244, ${(finalAlpha * 0.92).toFixed(3)})`);
          grad.addColorStop(0.32, `rgba(${rCore}, ${gCore}, ${bCore}, ${(finalAlpha * 0.85).toFixed(3)})`);
          grad.addColorStop(0.68, `rgba(${rCore}, ${gCore}, ${bCore}, ${(finalAlpha * 0.28).toFixed(3)})`);
          grad.addColorStop(1, `rgba(${rCore}, ${gCore}, ${bCore}, 0)`);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(m.x, m.y, m.r * 3.8, 0, Math.PI * 2);
          ctx.fill();
        }

        // C. Drifting translucent celadon bamboo leaves & watercolor petals
        for (let i = 0; i < leaves.length; i++) {
          const leaf = leaves[i];
          if (!singleStatic) {
            leaf.x += leaf.vx + Math.sin(elapsedSec * 0.45 + leaf.swayPhase) * 0.34;
            leaf.y += leaf.vy + Math.cos(elapsedSec * 0.38 + leaf.swayPhase) * 0.12;
            leaf.rotation += leaf.rotSpeed;

            if (pointerPx.x > -100) {
              const dx = leaf.x - pointerPx.x;
              const dy = leaf.y - pointerPx.y;
              const distSq = dx * dx + dy * dy;
              if (distSq < 32400 && distSq > 1) {
                const dist = Math.sqrt(distSq);
                const breeze = (1 - dist / 180) * 0.68;
                leaf.x += (dx / dist) * breeze;
                leaf.y += (dy / dist) * breeze;
                leaf.rotation += 0.012 * (1 - dist / 180);
              }
            }

            if (leaf.x < -36) leaf.x = width + 28;
            if (leaf.x > width + 36) leaf.x = -28;
            if (leaf.y > height + 28) {
              leaf.y = -24;
              leaf.x = (leaf.x + width * 0.37) % width;
            }
          }

          const edgeAlpha =
            Math.min(1, (leaf.y + 18) / 70) *
            Math.min(1, (height - leaf.y) / 96);
          drawBotanicalLeaf(
            ctx,
            leaf,
            elapsedSec,
            warmBias,
            coolBias,
            circCurrent.warmth,
            Math.max(0, edgeAlpha * nightSoftener),
          );
        }
      }
    };

    if (reducedMotion) {
      drawFrame(performance.now(), true);
    } else {
      const loop = (now: number) => {
        if (isVisible && !isDocHidden) {
          drawFrame(now, false);
        }
        rafId = window.requestAnimationFrame(loop);
      };
      rafId = window.requestAnimationFrame(loop);
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerleave", onPointerLeave);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      if (gl && vao) gl.deleteVertexArray(vao);
      if (gl && program) gl.deleteProgram(program);
    };
  }, []);

  return (
    <div
      ref={hostRef}
      className={`lp-ambient-stage is-tone-${moodTone} is-circadian-${activeCircadian.phase}${className ? ` ${className}` : ""}`}
      aria-hidden="true"
    >
      <canvas ref={glCanvasRef} className="lp-ambient-shader" />
      <canvas ref={particleCanvasRef} className="lp-ambient-particles" />
    </div>
  );
}
