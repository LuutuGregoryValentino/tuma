export const themeConfig = {
  defaultTheme: 'christmas' as const,
  themes: ['default', 'christmas'] as const,
};

export type ThemeName = (typeof themeConfig.themes)[number];

export const themeLabels: Record<ThemeName, string> = {
  default: 'Default',
  christmas: 'Christmas',
};
