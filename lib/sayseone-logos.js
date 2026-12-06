export const DEFAULT_LOGO_ID = "aperture-spark";

export const LOGO_OPTIONS = [
  {
    id: "aperture-spark",
    name: "Aperture Spark",
    tagline: "Circular lens iris with twin S shutter arcs and chat spark",
    recommended: true
  },
  {
    id: "lens-bubble",
    name: "Lens Bubble",
    tagline: "Optical aperture ring nested inside a sleek speech contour",
    recommended: false
  },
  {
    id: "shutter-prism",
    name: "Shutter Prism",
    tagline: "Six-blade geometric shutter with coral bevel and center spark",
    recommended: false
  },
  {
    id: "focus-frame",
    name: "Focus Frame",
    tagline: "Viewfinder brackets framing an obsidian lens disc and spark",
    recommended: false
  }
];

const VALID_IDS = new Set(LOGO_OPTIONS.map((item) => item.id));

export function normalizeLogoId(id) {
  const clean = String(id || "").trim();
  return VALID_IDS.has(clean) ? clean : DEFAULT_LOGO_ID;
}

export function getLogoOptions() {
  return LOGO_OPTIONS.map((item) => ({ ...item }));
}

export function getLogoOption(id) {
  const normalized = normalizeLogoId(id);
  return LOGO_OPTIONS.find((item) => item.id === normalized) || LOGO_OPTIONS[0];
}

function sanitizeScope(scope = "emblem") {
  return String(scope || "emblem")
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 28) || "emblem";
}

export function buildBrandLogoSvg(id = DEFAULT_LOGO_ID, scope = "emblem", { maskable = false } = {}) {
  const normalized = normalizeLogoId(id);
  const s = sanitizeScope(scope);
  const bgId = `ss-${s}-bg`;
  const roseId = `ss-${s}-rose`;
  const roseSoftId = `ss-${s}-rosesoft`;
  const lensId = `ss-${s}-lens`;
  const glowId = `ss-${s}-glow`;

  const outerTile = maskable
    ? `<rect x="0" y="0" width="40" height="40" fill="url(#${bgId})"/>`
    : `<rect x="2" y="2" width="36" height="36" rx="11" fill="url(#${bgId})" stroke="url(#${roseId})" stroke-opacity="0.55" stroke-width="1.5"/>`;

  const defs = `
    <defs>
      <linearGradient id="${bgId}" x1="4" y1="2" x2="36" y2="38" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#191C26"/>
        <stop offset="55%" stop-color="#0C0D12"/>
        <stop offset="100%" stop-color="#050507"/>
      </linearGradient>
      <linearGradient id="${roseId}" x1="7" y1="6" x2="34" y2="34" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#FDA4AF"/>
        <stop offset="52%" stop-color="#FB7185"/>
        <stop offset="100%" stop-color="#E11D48"/>
      </linearGradient>
      <linearGradient id="${roseSoftId}" x1="10" y1="10" x2="30" y2="30" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#FB7185" stop-opacity="0.95"/>
        <stop offset="100%" stop-color="#BE123C" stop-opacity="0.75"/>
      </linearGradient>
      <radialGradient id="${lensId}" cx="50%" cy="46%" r="54%">
        <stop offset="0%" stop-color="#222634"/>
        <stop offset="70%" stop-color="#0D0F14"/>
        <stop offset="100%" stop-color="#06070A"/>
      </radialGradient>
      <radialGradient id="${glowId}" cx="70%" cy="28%" r="58%">
        <stop offset="0%" stop-color="#FB7185" stop-opacity="0.28"/>
        <stop offset="100%" stop-color="#FB7185" stop-opacity="0"/>
      </radialGradient>
    </defs>`;

  let artwork = "";

  if (normalized === "lens-bubble") {
    artwork = `
      <circle cx="22" cy="18" r="14" fill="url(#${glowId})"/>
      <path d="M20 8.5C26.35 8.5 31.5 13.42 31.5 19.5C31.5 25.58 26.35 30.5 20 30.5C18.08 30.5 16.27 30.05 14.68 29.25L9.2 31.4L11.15 26.45C9.48 24.58 8.5 22.15 8.5 19.5C8.5 13.42 13.65 8.5 20 8.5Z" fill="url(#${lensId})" stroke="url(#${roseId})" stroke-width="2.1" stroke-linejoin="round"/>
      <circle cx="20" cy="19.5" r="6.4" stroke="#F5F5F7" stroke-opacity="0.88" stroke-width="1.6"/>
      <path d="M20 15.2L21.05 18.45L24.3 19.5L21.05 20.55L20 23.8L18.95 20.55L15.7 19.5L18.95 18.45Z" fill="url(#${roseId})"/>
    `;
  } else if (normalized === "shutter-prism") {
    artwork = `
      <circle cx="20" cy="20" r="14" fill="url(#${glowId})"/>
      <polygon points="20,8.2 30.2,14.1 30.2,25.9 20,31.8 9.8,25.9 9.8,14.1" fill="url(#${lensId})" stroke="url(#${roseId})" stroke-width="1.9" stroke-linejoin="round"/>
      <path d="M20 8.6L23.4 16.6M30 14.2L22.2 18.2M30 25.8L22.2 21.8M20 31.4L16.6 23.4M10 25.8L17.8 21.8M10 14.2L17.8 18.2" stroke="#F5F5F7" stroke-opacity="0.48" stroke-width="1.35" stroke-linecap="round"/>
      <path d="M20 14.4L21.55 18.45L25.6 20L21.55 21.55L20 25.6L18.45 21.55L14.4 20L18.45 18.45Z" fill="#F5F5F7"/>
      <circle cx="20" cy="20" r="1.45" fill="#FB7185"/>
    `;
  } else if (normalized === "focus-frame") {
    artwork = `
      <circle cx="23" cy="17" r="13.5" fill="url(#${glowId})"/>
      <path d="M8.5 14.2V10.6C8.5 9.44 9.44 8.5 10.6 8.5H14.2M25.8 8.5H29.4C30.56 8.5 31.5 9.44 31.5 10.6V14.2M31.5 25.8V29.4C31.5 30.56 30.56 31.5 29.4 31.5H25.8M14.2 31.5H10.6C9.44 31.5 8.5 30.56 8.5 29.4V25.8" stroke="#F5F5F7" stroke-opacity="0.88" stroke-width="2" stroke-linecap="round"/>
      <circle cx="19.6" cy="20.4" r="7.2" fill="url(#${lensId})" stroke="url(#${roseId})" stroke-width="2"/>
      <path d="M16.2 17.6C17.2 16.4 18.6 15.8 20.1 15.9" stroke="#F5F5F7" stroke-opacity="0.85" stroke-width="1.6" stroke-linecap="round"/>
      <path d="M28.6 8.3L29.6 11L32.3 12L29.6 13L28.6 15.7L27.6 13L24.9 12L27.6 11Z" fill="url(#${roseId})"/>
    `;
  } else {
    // aperture-spark (default)
    artwork = `
      <circle cx="24" cy="15" r="14" fill="url(#${glowId})"/>
      <circle cx="19.2" cy="20.8" r="10.4" fill="url(#${lensId})" stroke="url(#${roseId})" stroke-width="2"/>
      <path d="M24.2 15.6C22.4 14 19.6 13.8 17.5 15.1C15.6 16.3 15.3 18.6 17.9 19.8C20.5 21 22.8 22 22.4 24.4C22 26.6 19.4 27.8 16.7 27.1C15.3 26.7 14.3 25.9 13.7 25" stroke="#F5F5F7" stroke-width="2.2" stroke-linecap="round"/>
      <path d="M12.6 16.4A7.6 7.6 0 0 1 18.5 13.2" stroke="url(#${roseSoftId})" stroke-width="1.4" stroke-linecap="round"/>
      <path d="M29.4 6.8L30.55 10L33.75 11.15L30.55 12.3L29.4 15.5L28.25 12.3L25.05 11.15L28.25 10Z" fill="url(#${roseId})"/>
    `;
  }

  return `<svg viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg">${defs}${outerTile}${artwork}</svg>`;
}

export function buildLogoDataUri(id = DEFAULT_LOGO_ID) {
  const svg = buildBrandLogoSvg(id, "favicon").replace(/\s+/g, " ").trim();
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
