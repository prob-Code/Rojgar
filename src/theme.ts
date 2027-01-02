/**
 * Rojgar Sathii Design System - Production Ready
 * Premium Indian gig-work marketplace
 * 
 * Color palette:
 * - Primary: #153E35 (Deep Forest Green)
 * - Secondary: #12A878 (Emerald Green)
 * - Accent: #F5A623 (Warm Amber)
 * - Background: #F5F6F3 (Warm Off-White)
 * - Surface: #FFFFFF
 * - Primary Text: #172B27
 * - Secondary Text: #687571
 * - Border: #E5EAE6
 */

export const colors = {
  // One strong accent on clean white, Instagram-style light UI.
  primary: '#0B8A5F',
  primaryDark: '#076B4A',
  primaryLight: '#12A878',
  // `secondary` is used across screens for muted icons/text, not a brand hue.
  secondary: '#5B6472',
  secondaryLight: '#EEF1F4',
  // `accent` is used as a soft tint background for chips/icons/banners.
  accent: '#E6F4EE',
  accentDark: '#0B8A5F',
  highlight: '#F5A623',

  background: '#FAFAFA',
  surface: '#FFFFFF',
  cardBackground: '#FFFFFF',

  primaryText: '#14181D',
  secondaryText: '#5B6472',
  mutedText: '#8A93A3',
  inverseText: '#FFFFFF',
  ink: '#14181D',

  border: '#E8EAED',
  borderLight: '#F1F3F5',

  success: '#0B8A5F',
  successLight: '#E6F4EE',
  warning: '#D98E04',
  warningLight: '#FFF4DE',
  error: '#D92D20',
  errorLight: '#FDECEC',

  navBackground: '#FFFFFF',
  tabInactive: '#8A93A3',

  disabled: '#E9ECEF',
  muted: '#EEF1F4',
  pressed: '#F3F5F7',
  focusRing: '#0B8A5F',
  skeleton: '#E9ECEF',
  skeletonSoft: '#F1F3F5',
  overlay: 'rgba(20,24,29,0.45)',
  mapBackground: '#EAF2EE',
};

export const spacing = {
  xs: 2,
  sm: 4,
  md: 8,
  lg: 12,
  xl: 16,
  xxl: 24,
  xxxl: 32,
};

export const borderRadius = {
  sm: 6,
  md: 10,
  lg: 16,
  xl: 20,
  full: 999,
};

export const shadows = {
  sm: { shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 2, elevation: 1 },
  md: { shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.08, shadowRadius: 4, elevation: 2 },
  lg: { shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.1, shadowRadius: 6, elevation: 4 },
};

export const typography = {
  // System font on purpose: no custom font files are bundled/loaded, so
  // naming one here would silently fall back and shift layout per device.
  // Add expo-font + font files before introducing a custom family.
  fontFamily: {
    regular: undefined,
    medium: undefined,
    semibold: undefined,
    bold: undefined,
  },
  fontSize: {
    xs: 12,
    sm: 13,
    md: 14,
    lg: 16,
    xl: 20,
    xxl: 24,
    xxxl: 32,
    display: 40,
  },
  lineHeight: {
    tight: 1.2,
    normal: 1.5,
    relaxed: 1.75,
    display: 1.1,
  },
  fontWeight: {
    normal: 400,
    medium: 500,
    semibold: 600,
    bold: 700,
  },
};

// Helper functions for consistent theming
export const getColor = (colorKey: keyof typeof colors): string => colors[colorKey];
export const getFontSize = (size: keyof typeof typography.fontSize): number => typography.fontSize[size];
export const getFontWeight = (weight: keyof typeof typography.fontWeight): number => typography.fontWeight[weight];
export const getLineHeight = (height: keyof typeof typography.lineHeight): number => typography.lineHeight[height];