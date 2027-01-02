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
  // Primary palette - Deep Forest Green theme
  primary: '#153E35',
  primaryDark: '#12302D',
  primaryLight: '#1E5A4A',
  secondary: '#12A878',
  secondaryLight: '#20C996',
  accent: '#F5A623',
  accentDark: '#E59823',
  
  // Background & Surface
  background: '#F5F6F3',
  surface: '#FFFFFF',
  cardBackground: '#FAFCFB',
  
  // Text colors
  primaryText: '#172B27',
  secondaryText: '#52635C',
  mutedText: '#66766F',
  inverseText: '#FFFFFF',
  ink: '#172B27',
  
  // Borders & Dividers
  border: '#E5EAE6',
  borderLight: '#F0F2F5',
  
  // Status colors
  success: '#16865D',
  successLight: '#2A9D8F',
  warning: '#E9A23B',
  warningLight: '#F2C94C',
  error: '#D9534F',
  errorLight: '#F06E5B',
  
  // Background elements
  navBackground: '#FFFFFF',
  tabInactive: '#71837B',
  
  // Feedback
  disabled: '#E2E8F0',
  muted: '#66766F',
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
  lg: 14,
  xl: 18,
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