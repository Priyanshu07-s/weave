/**
 * Local-only light/dark theme helpers.
 * - Initial theme prefers saved localStorage choice ("weave-theme"), else system prefers-color-scheme.
 * - Persists user selection to localStorage and sets documentElement[data-theme] + meta[name="theme-color"].
 * - Never writes theme state to Y.Doc or Yjs awareness.
 */

import { useCallback, useEffect, useState } from 'react';

export type Theme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'weave-theme';

export const THEME_COLORS: Record<Theme, string> = {
  light: '#fafafa',
  dark: '#121417',
};

const DARK_ACCENT = '#2ec4aa';

export function getSystemTheme(): Theme {
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)')?.matches
  ) {
    return 'dark';
  }
  return 'light';
}

export function getStoredTheme(): Theme | null {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return null;
  }
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') {
      return saved;
    }
    return null;
  } catch {
    return null;
  }
}

export function getInitialTheme(): Theme {
  return getStoredTheme() ?? getSystemTheme();
}

export function saveTheme(theme: Theme): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage errors (e.g., private browsing quota)
  }
}

export function applyTheme(theme: Theme, doc: Document = document): void {
  doc.documentElement.setAttribute('data-theme', theme);
  const meta = doc.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', THEME_COLORS[theme]);
  }
}

export function toggleThemeValue(theme: Theme): Theme {
  return theme === 'dark' ? 'light' : 'dark';
}

const themeListeners = new Set<(theme: Theme) => void>();

function notifyThemeListeners(theme: Theme): void {
  for (const listener of themeListeners) {
    listener(theme);
  }
}

export function setAndPersistTheme(theme: Theme): void {
  saveTheme(theme);
  if (typeof document !== 'undefined') {
    applyTheme(theme, document);
  }
  notifyThemeListeners(theme);
}

export function useTheme(): {
  theme: Theme;
  setTheme: (next: Theme) => void;
  toggleTheme: () => void;
} {
  const [theme, setThemeState] = useState<Theme>(() => getInitialTheme());

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    const onListener = (next: Theme) => {
      setThemeState(next);
    };
    themeListeners.add(onListener);
    return () => {
      themeListeners.delete(onListener);
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    if (!media) {
      return;
    }
    const handleChange = () => {
      if (getStoredTheme() === null) {
        const next: Theme = media.matches ? 'dark' : 'light';
        applyTheme(next);
        setThemeState(next);
      }
    };
    media.addEventListener?.('change', handleChange);
    return () => media.removeEventListener?.('change', handleChange);
  }, []);

  const setTheme = useCallback((next: Theme) => {
    setAndPersistTheme(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setAndPersistTheme(toggleThemeValue(theme));
  }, [theme]);

  return { theme, setTheme, toggleTheme };
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const trimmed = hex.trim();
  if (!trimmed.startsWith('#')) return null;
  const raw = trimmed.slice(1);
  if (raw.length === 3) {
    const r = parseInt(raw[0] + raw[0], 16);
    const g = parseInt(raw[1] + raw[1], 16);
    const b = parseInt(raw[2] + raw[2], 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
    return [r, g, b];
  }
  if (raw.length === 6) {
    const r = parseInt(raw.slice(0, 2), 16);
    const g = parseInt(raw.slice(2, 4), 16);
    const b = parseInt(raw.slice(4, 6), 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
    return [r, g, b];
  }
  return null;
}

function relativeLuminance(r: number, g: number, b: number): number {
  const toLinear = (c: number) => {
    const srgb = c / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
  );
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (h % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hp >= 0 && hp < 1) [r1, g1, b1] = [c, x, 0];
  else if (hp < 2) [r1, g1, b1] = [x, c, 0];
  else if (hp < 3) [r1, g1, b1] = [0, c, x];
  else if (hp < 4) [r1, g1, b1] = [0, x, c];
  else if (hp < 5) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];
  const m = l - c / 2;
  return [(r1 + m) * 255, (g1 + m) * 255, (b1 + m) * 255];
}

/**
 * Adapts stroke/text/accent colors purely at render time so dark strokes and text
 * remain legible on the dark canvas without ever mutating colors stored in Y.Doc.
 */
export function getRenderObjectColor(color: string, theme: Theme): string {
  if (theme !== 'dark') return color;

  const lower = color.trim().toLowerCase();
  if (lower === '#1f9a83' || lower === '#157a67') {
    return DARK_ACCENT;
  }

  const hslMatch = /^hsl\(\s*([\d.]+)\s*,\s*([\d.]+)%\s*,\s*([\d.]+)%\s*\)$/i.exec(lower);
  if (hslMatch) {
    const h = Number(hslMatch[1]);
    const s = Number(hslMatch[2]);
    const l = Number(hslMatch[3]);
    return `hsl(${h}, ${Math.min(s, 75)}%, ${Math.max(l, 64)}%)`;
  }

  const rgb = parseHexRgb(color);
  if (!rgb) return color;

  const lum = relativeLuminance(rgb[0], rgb[1], rgb[2]);
  if (lum >= 0.28) return color;

  const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
  const nextL = Math.max(l, 0.72);
  const nextS = s < 0.1 ? s : Math.min(s, 0.75);
  const [r2, g2, b2] = hslToRgb(h, nextS, nextL);
  return rgbToHex(r2, g2, b2);
}
