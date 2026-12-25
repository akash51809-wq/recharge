import { Platform } from 'react-native';

export const ICE_THEME = {
  colors: {
    bgTop: '#EAF4FF',
    bgMid: '#F3F8FF',
    bgBottom: '#E3EEFF',
    glassCard: 'rgba(255, 255, 255, 0.90)',
    glassCardSoft: 'rgba(247, 251, 255, 0.88)',
    glassBorder: 'rgba(255, 255, 255, 0.95)',
    glassStroke: '#D8E7FF',
    navy: '#0F2544',
    navyMuted: '#4A6282',
    slate: '#64748B',
    primary: '#2563EB',
    primaryBright: '#3B82F6',
    primaryDark: '#1D4ED8',
    primarySoft: '#DBEAFE',
    green: '#16A34A',
    greenDark: '#15803D',
    greenSoft: '#DCFCE7',
    purple: '#7C3AED',
    purpleDark: '#6D28D9',
    purpleSoft: '#EDE9FE',
    gold: '#F59E0B',
    goldSoft: '#FEF3C7',
    red: '#EF4444',
    redDark: '#DC2626',
    white: '#FFFFFF',
    inputBg: '#F4F8FF',
    inputBorder: '#C7DCFF',
    divider: '#E2ECFA',
  },
  radii: {
    xs: 10,
    sm: 14,
    md: 18,
    lg: 22,
    xl: 26,
    pill: 999,
  },
  shadows: {
    glass: Platform.select({
      ios: {
        shadowColor: '#1E40AF',
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.1,
        shadowRadius: 16,
      },
      android: {
        elevation: 4,
      },
      default: {},
    }),
    floating: Platform.select({
      ios: {
        shadowColor: '#1D4ED8',
        shadowOffset: { width: 0, height: 10 },
        shadowOpacity: 0.28,
        shadowRadius: 18,
      },
      android: {
        elevation: 8,
      },
      default: {},
    }),
  },
};
