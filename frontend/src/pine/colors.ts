export const PINE_COLORS: Record<string, string> = {
  red: "#f23645",
  green: "#089981",
  blue: "#2962ff",
  yellow: "#fdd835",
  orange: "#ff9800",
  purple: "#9c27b0",
  white: "#ffffff",
  black: "#000000",
  gray: "#787b86",
  silver: "#b2b5be",
  aqua: "#00bcd4",
  teal: "#00897b",
  lime: "#4caf50",
  maroon: "#880e4f",
  navy: "#1a237e",
  olive: "#808000",
  fuchsia: "#e040fb",
};

interface RgbaTuple {
  r: number;
  g: number;
  b: number;
  a: number;
}

function clampByte(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(255, Math.round(n)));
}

function clampAlpha(a: number): number {
  if (!Number.isFinite(a)) return 1;
  return Math.max(0, Math.min(1, a));
}

function parseColorToRgba(input: string): RgbaTuple | null {
  const raw = input.trim().toLowerCase();
  if (!raw) return null;

  const named = PINE_COLORS[raw];
  const str = named ? named.toLowerCase() : raw;

  if (str.startsWith("#")) {
    const hex = str.slice(1);
    if (hex.length === 3) {
      return {
        r: parseInt(hex[0] + hex[0], 16),
        g: parseInt(hex[1] + hex[1], 16),
        b: parseInt(hex[2] + hex[2], 16),
        a: 1,
      };
    }
    if (hex.length === 6) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
        a: 1,
      };
    }
    if (hex.length === 8) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
        a: Number((parseInt(hex.slice(6, 8), 16) / 255).toFixed(3)),
      };
    }
    return null;
  }

  const rgbaMatch = str.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/);
  if (rgbaMatch) {
    return {
      r: clampByte(Number(rgbaMatch[1])),
      g: clampByte(Number(rgbaMatch[2])),
      b: clampByte(Number(rgbaMatch[3])),
      a: rgbaMatch[4] !== undefined ? clampAlpha(Number(rgbaMatch[4])) : 1,
    };
  }

  return null;
}

export function parsePineColor(val: unknown, fallback = "#2962ff"): string {
  if (typeof val !== "string") return fallback;
  const rgba = parseColorToRgba(val);
  if (!rgba) return fallback;
  if (rgba.a >= 0.999) {
    return `rgb(${rgba.r}, ${rgba.g}, ${rgba.b})`;
  }
  return `rgba(${rgba.r}, ${rgba.g}, ${rgba.b}, ${Number(rgba.a.toFixed(3))})`;
}

export function pineColorNew(baseColor: unknown, transp = 0): string {
  const rgba =
    typeof baseColor === "string"
      ? parseColorToRgba(baseColor) ?? { r: 41, g: 98, b: 255, a: 1 }
      : { r: 41, g: 98, b: 255, a: 1 };
  const t = Number.isFinite(transp) ? Math.max(0, Math.min(100, transp)) : 0;
  const alpha = Number(((100 - t) / 100).toFixed(3));
  return `rgba(${rgba.r}, ${rgba.g}, ${rgba.b}, ${alpha})`;
}

export function pineColorRgb(r: number, g: number, b: number, transp = 0): string {
  const t = Number.isFinite(transp) ? Math.max(0, Math.min(100, transp)) : 0;
  const alpha = Number(((100 - t) / 100).toFixed(3));
  return `rgba(${clampByte(r)}, ${clampByte(g)}, ${clampByte(b)}, ${alpha})`;
}
