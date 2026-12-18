import { mochaPalette } from "../../shared/lib/mocha-palette";
import type { ITheme } from '@xterm/xterm'

const soviffAnsi = {
  black: '#1d1f21',
  red: '#cc6666',
  green: '#b5bd68',
  yellow: '#f0c674',
  blue: '#81a2be',
  magenta: '#b294bb',
  cyan: '#8abeb7',
  white: '#c5c8c6',
  brightBlack: '#666666',
  brightRed: '#d54e53',
  brightGreen: '#b9ca4a',
  brightYellow: '#e7c547',
  brightBlue: '#7aa6da',
  brightMagenta: '#c397d8',
  brightCyan: '#70c0b1',
  brightWhite: '#eaeaea'
}

export const terminalThemes = {
  dark: {
    background: '#121315',
    foreground: '#ece8e1',
    cursor: '#ece8e1',
    cursorAccent: '#121315',
    selectionBackground: '#404040',
    selectionForeground: '#ece8e1',
    ...soviffAnsi
  },

  catppuccinMocha: mochaPalette,

  tangoLight: {
    background: '#ffffff',
    foreground: '#2e3436',
    cursor: '#2e3436',
    cursorAccent: '#ffffff',
    selectionBackground: '#b5d5ff',
    selectionForeground: '#2e3436',
    black: '#2e3436',
    red: '#cc0000',
    green: '#4e9a06',
    yellow: '#c4a000',
    blue: '#3465a4',
    magenta: '#75507b',
    cyan: '#06989a',
    white: '#d3d7cf',
    brightBlack: '#555753',
    brightRed: '#ef2929',
    brightGreen: '#8ae234',
    brightYellow: '#fce94f',
    brightBlue: '#729fcf',
    brightMagenta: '#ad7fa8',
    brightCyan: '#34e2e2',
    brightWhite: '#eeeeec'
  },

  light: {
    background: '#fdfdfe',
    foreground: '#252939',
    cursor: '#252939',
    cursorAccent: '#fdfdfe',
    selectionBackground: '#dee8fe',
    selectionForeground: '#252939',
    black: '#24292f',
    red: '#b42324',
    green: '#176a35',
    yellow: '#805500',
    blue: '#2455a8',
    magenta: '#8036a2',
    cyan: '#006673',
    white: '#697188',
    brightBlack: '#57606a',
    brightRed: '#cf222e',
    brightGreen: '#1a7f37',
    brightYellow: '#946100',
    brightBlue: '#0969da',
    brightMagenta: '#923bb5',
    brightCyan: '#00778c',
    brightWhite: '#ffffff'
  }
} satisfies Record<"dark" | "catppuccinMocha" | "light" | "tangoLight", ITheme>

const solarizedAnsi = {
  black: '#073642',
  red: '#dc322f',
  green: '#859900',
  yellow: '#b58900',
  blue: '#268bd2',
  magenta: '#d33682',
  cyan: '#2aa198',
  white: '#eee8d5',
  brightBlack: '#002b36',
  brightRed: '#cb4b16',
  brightGreen: '#586e75',
  brightYellow: '#657b83',
  brightBlue: '#839496',
  brightMagenta: '#6c71c4',
  brightCyan: '#93a1a1',
  brightWhite: '#fdf6e3'
}

export const solarizedThemes = {
  dark: {
    ...solarizedAnsi,
    background: '#002b36',
    foreground: '#839496',
    cursor: '#839496',
    cursorAccent: '#002b36',
    selectionBackground: '#073642',
    selectionForeground: '#93a1a1'
  },
  light: {
    ...solarizedAnsi,
    background: '#fdf6e3',
    foreground: '#657b83',
    cursor: '#657b83',
    cursorAccent: '#fdf6e3',
    selectionBackground: '#eee8d5',
    selectionForeground: '#586e75'
  },
} satisfies Record<"dark" | "light", ITheme>

export function minimumTerminalContrast(background: string, dark: boolean) {
  const match = /^rgba?\(([^)]+)\)$/.exec(background)
  if (!match) return dark ? 3 : 4.5
  const [red, green, blue, alpha = 1] = match[1].split(',').map(Number)
  const linear = (channel: number) => {
    const value = Math.round(channel * alpha + (dark ? 10 : 255) * (1 - alpha)) / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  const luminance = 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
  return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? 4.5 : 3
}
