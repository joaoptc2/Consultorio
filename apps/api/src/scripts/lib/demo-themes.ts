import { type ThemeConfigInput, buildGoogleFontsUrl } from '@jornada/shared';

/** Fadel Clinic — the prototype look (docs/prototype). */
export const fadelTheme: ThemeConfigInput = {
  brand: {
    name: 'Fadel Clinic',
    shortName: 'Fadel',
    wordmark: { text: 'FADEL CLINIC', letterSpacing: '0.32em', weight: 600, uppercase: true },
  },
  pwa: { appName: 'Fadel Clinic', shortName: 'Fadel', themeColor: '#F3F3F1', backgroundColor: '#F3F3F1' },
};

/** Clínica Aurora — navy + gold, serif headings: demonstrates the white label. */
export const auroraTheme: ThemeConfigInput = {
  brand: {
    name: 'Clínica Aurora',
    shortName: 'Aurora',
    wordmark: { text: 'AURORA', letterSpacing: '0.24em', weight: 600, uppercase: true },
  },
  colors: {
    bg: '#F6F4EF',
    surface: '#FFFFFF',
    surfaceMuted: '#EEEAE1',
    border: '#E3DED2',
    text: '#18213A',
    textMuted: '#5F667A',
    primary: '#1B2A4A',
    primaryFg: '#FFFFFF',
    accent: '#B8893B',
    accentSoft: '#F5ECD9',
    accentFg: '#FFFFFF',
    success: '#2E6B4F',
    successSoft: '#E3EFE8',
    warning: '#A86A12',
    warningSoft: '#FBF0DC',
    danger: '#B3261E',
    dangerSoft: '#FBE4E2',
    info: '#3D5A80',
    infoSoft: '#E1E8F2',
    sidebarBg: '#14203A',
    sidebarFg: '#FFFFFF',
    sidebarMuted: '#9AA3B8',
    sidebarActive: '#22325A',
    eventSurgery: '#1B2A4A',
    eventSurgeryFg: '#FFFFFF',
    eventConsult: '#E1E8F2',
    eventConsultBorder: '#8FA3C4',
    eventReturn: '#F5ECD9',
    eventReturnBorder: '#D9B877',
  },
  typography: {
    fontSans: "'Lato', system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif",
    fontHeading: "'Playfair Display', Georgia, 'Times New Roman', serif",
    googleFontsUrl: buildGoogleFontsUrl([
      { family: 'Playfair Display', weights: [500, 600, 700] },
      { family: 'Lato', weights: [400, 700] },
    ]),
    baseSize: 16,
  },
  shape: { radiusCard: 14, radiusControl: 10, radiusInput: 10 },
  pwa: { appName: 'Clínica Aurora', shortName: 'Aurora', themeColor: '#1B2A4A', backgroundColor: '#F6F4EF' },
  copy: {
    'invite.patient.whatsapp':
      'Olá, {firstName}! A Clínica Aurora preparou o seu acesso ao app da sua jornada cirúrgica. Crie sua senha aqui: {link}',
  },
};
