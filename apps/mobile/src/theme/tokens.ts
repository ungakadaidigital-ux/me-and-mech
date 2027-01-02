/**
 * PKG-038 — Design Tokens. LOCKED — do not change these values without a
 * recorded founder decision, same rule as the shared package constants.
 *
 * DECISION (founder, 2027-01-02): the palette is the official "Me & Mech color code list"
 * (base cream, ink navy, gold accent, navy accent, amber warning, green success).
 * It replaces the earlier "Mechanic Orange #FF6B00". Key names are unchanged so no screen breaks.
 *
 * Legibility in workshop sunlight (contrast measured against the cream background):
 *  - gold (primary) is not used for small body text; use primaryDark / textPrimary / textSecondary.
 *  - text ON a gold surface (buttons, selected chips, mic) uses onPrimary (ink navy, about 4.7:1), not white (about 3.5:1).
 *
 * primaryDark (#8C6D2A) is the only value NOT taken from the list: a darker tone of the gold.
 */
export const Colors = {
  primary: '#A88434', // Gold
  primaryDark: '#8C6D2A',
  onPrimary: '#1A1F36', // text/icons on a gold background
  success: '#2F855A',
  error: '#E53935',
  warning: '#C2571A', // Amber / pending
  warningStrong: '#C2571A', // same as warning now; kept so existing references keep compiling
  info: '#2B3A6B', // Navy accent
  background: '#FAF6F0', // base
  surface: '#FFFFFF', // card
  surfaceTint: '#F7F0E4', // highlight / notice cards
  surfaceMuted: '#F3ECE1',
  textPrimary: '#1A1F36', // ink
  textSecondary: '#5F6272',
  border: '#DDD3C2',
  cardBorder: 'rgba(120, 100, 60, 0.14)',
  offlineYellow: '#FFC107',
} as const;

export const Spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
} as const;

export const Radius = {
  sm: 6,
  md: 10,
  lg: 16,
  full: 999,
} as const;

/**
 * Typography — Noto Sans Tamil is MANDATORY for all Tamil-bearing text
 * (which is most of the app). Amounts use Roboto Mono specifically so
 * currency figures align vertically in lists — this is a deliberate
 * exception to the Tamil-font rule, digits don't need Tamil glyphs.
 *
 * CRITICAL: fonts must be fully loaded (awaited) before ANY screen
 * renders — see App.tsx. An unawaited font promise means Tamil text
 * flashes in the system default font on first paint, which is extremely
 * visible on Android and undermines the "Tamil-first" positioning in the
 * first three seconds of every session.
 */
export const Typography = {
  body1: { fontFamily: 'NotoSansTamil_400Regular', fontSize: 16, lineHeight: 24 },
  body2: { fontFamily: 'NotoSansTamil_400Regular', fontSize: 14, lineHeight: 20 },
  heading1: { fontFamily: 'NotoSansTamil_700Bold', fontSize: 22, lineHeight: 28 },
  heading2: { fontFamily: 'NotoSansTamil_700Bold', fontSize: 18, lineHeight: 24 },
  caption: { fontFamily: 'NotoSansTamil_400Regular', fontSize: 12, lineHeight: 16 },
  amount: { fontFamily: 'RobotoMono_700Bold', fontSize: 20, lineHeight: 26 },
  amountSmall: { fontFamily: 'RobotoMono_400Regular', fontSize: 14, lineHeight: 18 },
} as const;

export const amountFormatting = {
  currency: 'INR',
  locale: 'en-IN',
} as const;
