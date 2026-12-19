// Weapon iconography. The same path data feeds DOM icons and the canvas loot art.
import { roundRect } from './utils.js';

export const WEAPON_ICON_PATHS = {
  ak: 'M4 18 L20 15 L25 19 L28 27 L13 27 L8 24 L4 24 Z M21 17 H80 V26 H21 Z M80 19 H108 V23 H80 Z M101 14 H105 V19 H101 Z M58 13 H86 V16 H58 Z M46 26 H62 L66 34 Q65 42 56 42 H47 L52 34 L48 26 Z M32 26 H41 L38 38 H29 Z',
  m416: 'M4 18 H22 V26 H4 Z M8 22 H14 V25 H8 Z M20 16 H83 V25 H20 Z M78 12 H102 V16 H78 Z M84 20 H113 V23 H84 Z M47 25 H60 L57 39 H45 Z M31 25 H40 L37 37 H28 Z M32 12 H46 V15 H32 Z',
  smg: 'M3 19 H17 V23 H3 Z M11 15 H16 V19 H11 Z M16 15 H79 V27 H16 Z M79 20 H98 V24 H79 Z M59 27 H71 V42 H59 Z M30 27 H39 L36 40 H27 Z M26 12 H63 V15 H26 Z M69 17 H77 V19 H69 Z',
  shotgun: 'M4 19 L22 15 L29 19 L29 27 L13 27 L7 25 L4 25 Z M26 17 H65 V26 H26 Z M65 18 H114 V22 H65 Z M60 23 H102 V27 H60 Z M72 22 H91 V29 H72 Z M34 26 H42 L39 38 H31 Z',
  sniper: 'M4 19 L22 16 L29 20 L29 27 L15 27 L9 25 L4 25 Z M27 18 H72 V25 H27 Z M72 20 H117 V23 H72 Z M108 17 H117 V25 H108 Z M40 10 H76 V15 H40 Z M48 15 H52 V19 H48 Z M64 15 H68 V19 H64 Z M45 25 H58 L56 34 H43 Z M32 25 H40 L37 36 H29 Z',
  pistol: 'M36 16 H88 V24 H36 Z M88 18 H95 V23 H88 Z M42 24 H58 L54 43 H35 Z M58 24 H69 V27 H62 L61 32 H56 L58 27 H58 Z M40 19 H46 V22 H40 Z',
  dmr: 'M4 19 L22 16 L29 19 L29 27 L15 27 L9 25 L4 25 Z M26 18 H74 V25 H26 Z M74 20 H116 V23 H74 Z M108 17 H117 V25 H108 Z M36 10 H80 V15 H36 Z M46 15 H51 V19 H46 Z M68 15 H73 V19 H68 Z M45 25 H56 L54 36 H43 Z M31 25 H39 L36 36 H28 Z M32 12 H42 V15 H32 Z',
  lmg: 'M4 19 L22 15 L30 19 L30 27 L13 27 L7 25 L4 25 Z M27 16 H82 V27 H27 Z M82 19 H110 V24 H82 Z M101 14 H106 V19 H101 Z M44 27 H60 L58 42 H42 Z M32 26 H40 L37 37 H29 Z M34 10 H64 V14 H34 Z',
  revolver: 'M34 15 H84 V24 H34 Z M84 17 H97 V23 H84 Z M42 24 H58 L55 44 H34 Z M58 24 H68 V27 H61 L60 33 H55 L57 27 H58 Z M62 18 H76 V22 H62 Z',
  razor: 'M3 19 H17 V23 H3 Z M11 15 H16 V19 H11 Z M16 15 H74 V27 H16 Z M74 20 H92 V24 H74 Z M54 27 H66 V42 H54 Z M32 27 H40 L37 38 H29 Z M22 12 H58 V15 H22 Z M66 17 H73 V19 H66 Z',
  carbine: 'M4 18 H22 V26 H4 Z M8 22 H14 V25 H8 Z M20 16 H80 V25 H20 Z M75 12 H98 V16 H75 Z M82 20 H110 V23 H82 Z M45 25 H58 L55 38 H43 Z M30 25 H39 L36 36 H27 Z M30 12 H44 V15 H30 Z',
};

const pathCache = new Map();

export function weaponIconPath(type) {
  if (typeof Path2D === 'undefined') return null;
  if (!pathCache.has(type)) pathCache.set(type, new Path2D(WEAPON_ICON_PATHS[type] || WEAPON_ICON_PATHS.ak));
  return pathCache.get(type);
}

/** Inline SVG for HUD weapon panels. */
export function weaponIconSVG(type) {
  const d = WEAPON_ICON_PATHS[type] || WEAPON_ICON_PATHS.ak;
  return `<svg class="gun-svg" viewBox="0 0 120 48" aria-hidden="true" focusable="false"><path d="${d}" fill="currentColor"/></svg>`;
}

// ---------------------------------------------------------------------------
// Top-down weapon drawings (local coordinates: +X forward, origin at hands)
// ---------------------------------------------------------------------------
export function gunLength(type) {
  return { pistol: 23, smg: 44, ak: 62, m416: 60, shotgun: 60, sniper: 78, dmr: 72, lmg: 66, revolver: 27, razor: 38, carbine: 58 }[type] || 56;
}

export function drawGunTop(ctx, type, accent = '#e9e4d2') {
  ctx.save();
  ctx.lineJoin = 'round';
  const steel = '#2a312f';
  const steelLight = '#4b5551';
  const dark = '#141918';

  // Stock / grip anchor.
  ctx.fillStyle = dark;
  if (type === 'pistol' || type === 'revolver') {
    const heavy = type === 'revolver';
    if (heavy) {
      roundRect(ctx, 0, -4.5, 23, 8.5, 2.5); ctx.fill();
      roundRect(ctx, -2, 2, 8, 10, 2.5); ctx.fill();
      roundRect(ctx, 9, -3.5, 10, 7, 2.5); ctx.fillStyle = steelLight; ctx.fill();
      ctx.fillStyle = accent;
      ctx.fillRect(20, -3.5, 2.4, 6);
    } else {
      roundRect(ctx, 0, -4, 19, 7, 2); ctx.fill();
      roundRect(ctx, -2, 1, 7, 8, 2); ctx.fill();
      ctx.fillStyle = steelLight;
      roundRect(ctx, 2, -3, 15, 2, 1); ctx.fill();
      ctx.fillStyle = accent;
      ctx.fillRect(15, -3, 2, 5);
    }
  } else {
    roundRect(ctx, -12, -4, 16, 8, 3); ctx.fill();
    roundRect(ctx, -8, -3, 10, 3, 1.5); ctx.fillStyle = steel; ctx.fill();
    ctx.fillStyle = steel;
    // Receiver
    const bodyLen = { smg: 30, ak: 36, m416: 34, shotgun: 30, sniper: 34, dmr: 38, lmg: 40, razor: 26, carbine: 34 }[type] || 32;
    roundRect(ctx, 0, -5, bodyLen, 10, 2.5); ctx.fill();
    ctx.fillStyle = steelLight;
    roundRect(ctx, 2, -4.2, bodyLen - 4, 2.2, 1); ctx.fill();
    ctx.fillStyle = accent;
    ctx.fillRect(bodyLen - 9, -3.5, 5, 2);
    // Barrel
    const barrels = { smg: [30, 42], ak: [36, 60], m416: [34, 58], shotgun: [30, 58], sniper: [34, 77], dmr: [38, 71], lmg: [40, 64], razor: [26, 37], carbine: [34, 57] };
    const [b0, b1] = barrels[type] || [32, 56];
    ctx.fillStyle = dark;
    roundRect(ctx, b0, -2.2, b1 - b0, 4.4, 1.6); ctx.fill();
    ctx.fillStyle = steelLight;
    ctx.fillRect(b0 + 2, -1.8, b1 - b0 - 4, 1.2);
    // Magazine + foregrip
    ctx.fillStyle = '#1c2322';
    if (type === 'ak') {
      ctx.beginPath();
      ctx.moveTo(13, 5); ctx.lineTo(23, 5); ctx.lineTo(25, 14); ctx.quadraticCurveTo(20, 16, 15, 15); ctx.closePath(); ctx.fill();
    } else if (type === 'smg') {
      ctx.fillRect(12, 5, 8, 14);
    } else if (type === 'shotgun') {
      roundRect(ctx, 25, -6.5, 15, 6.5, 2.5); ctx.fill();
    } else if (type === 'sniper' || type === 'dmr') {
      roundRect(ctx, 14, 5, 8, type === 'dmr' ? 11 : 9, 1.5); ctx.fill();
      ctx.fillStyle = '#101514';
      roundRect(ctx, 6, -9, type === 'dmr' ? 25 : 23, 5, 2.5); ctx.fill();
      ctx.fillStyle = 'rgba(160, 200, 210, 0.4)';
      ctx.fillRect(type === 'dmr' ? 30 : 28, -7.5, 2, 2);
    } else if (type === 'lmg') {
      roundRect(ctx, 13, 5, 14, 17, 3); ctx.fill();
      ctx.fillStyle = steelLight;
      ctx.fillRect(15, 8, 10, 2);
    } else if (type === 'razor') {
      ctx.fillRect(10, 5, 7, 15);
    } else {
      ctx.fillRect(14, 5, 8, 12);
    }
  }
  ctx.restore();
}
