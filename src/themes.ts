import type { ITheme } from '@xterm/xterm';

type PaletteTheme = { name: string; accent: string; rgb: string; background: string; text: string; violet: string };
export const themes: Record<string, PaletteTheme> = {
  ion: { name: 'Ion Cyan', accent: '#65fbd6', rgb: '101, 251, 214', background: '#0a1018', text: '#d7e6eb', violet: '#a38bff' },
  synthwave: { name: 'Synthwave', accent: '#ff83ce', rgb: '255, 131, 206', background: '#140e1d', text: '#f2d7ec', violet: '#b6a0ff' },
  matrix: { name: 'Matrix', accent: '#9cee78', rgb: '156, 238, 120', background: '#0c140e', text: '#d4eace', violet: '#9ac8a1' },
  amber: { name: 'Amber', accent: '#ffbd71', rgb: '255, 189, 113', background: '#18110d', text: '#f0dfd0', violet: '#f09188' },
  slate: { name: 'Slate', accent: '#b8c8ed', rgb: '184, 200, 237', background: '#10141d', text: '#e1e7ef', violet: '#9daef4' },
};
export const galleryThemes = {
  midnight: { name: 'Midnight Blue', accent: '#78b9ff', background: '#0b1228', text: '#e3edff', violet: '#c0b0ff' },
  phosphor: { name: 'Phosphor Gold', accent: '#ffe08a', background: '#19150d', text: '#f4e9c9', violet: '#efa37a' },
  aurora: { name: 'Aurora', accent: '#90f4ae', background: '#101822', text: '#e1f1ec', violet: '#c8a2fc' },
};
const themeKey = 'terminal-2077.userThemes';
export function parseTheme(value: unknown): PaletteTheme {
  if (!value || typeof value !== 'object') throw new Error('Choose a theme JSON object.');
  const theme = value as Record<string, unknown>;
  const properties = ['accent', 'background', 'text', 'violet'] as const;
  if (typeof theme.name !== 'string' || !theme.name.trim() || theme.name.length > 80
    || properties.some((field) => typeof theme[field] !== 'string' || !/^#[a-fA-F0-9]{6}$/.test(theme[field]))) {
    throw new Error('A theme needs a name and six-digit hex colors for accent, background, text, and violet.');
  }
  const accent = theme.accent as string;
  const rgb = [1, 3, 5].map((index) => parseInt(accent.slice(index, index + 2), 16)).join(', ');
  return { name: theme.name.trim(), accent, rgb, background: theme.background as string, text: theme.text as string, violet: theme.violet as string };
}
export function installTheme(value: unknown, id = `custom-${crypto.randomUUID()}`): string {
  const parsed = parseTheme(value);
  const stored = Object.fromEntries(Object.entries(themes).filter(([key]) => key.startsWith('custom-')));
  localStorage.setItem(themeKey, JSON.stringify({ ...stored, [id]: parsed }));
  themes[id] = parsed;
  return id;
}
try {
  const stored = JSON.parse(localStorage.getItem(themeKey) ?? '{}');
  for (const [id, theme] of Object.entries(stored)) {
    if (id.startsWith('custom-')) {
      try { themes[id] = parseTheme(theme); } catch { /* Ignore an invalid saved theme. */ }
    }
  }
} catch { /* Built-in themes remain available. */ }

export type ThemeId = keyof typeof themes;

export function terminalTheme(id: ThemeId): ITheme {
  const { accent, background, text, violet } = themes[id] ?? themes.ion;
  return {
    background,
    foreground: text,
    cursor: accent,
    cursorAccent: background,
    selectionBackground: '#465268',
    black: '#202c3b',
    brightBlack: '#77869c',
    red: '#ff8297',
    brightRed: '#ff9eae',
    green: '#86e7a5',
    brightGreen: '#a4f7bd',
    yellow: '#f1cd83',
    brightYellow: '#ffe2a5',
    blue: '#83b0ff',
    brightBlue: '#a7c7ff',
    magenta: violet,
    brightMagenta: '#d1bcff',
    cyan: accent,
    brightCyan: accent,
    white: text,
    brightWhite: '#f8fbff',
  };
}
