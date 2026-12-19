// ---------------------------------------------------------------------------
// ZONE//99 — game configuration
// All gameplay numbers live here so the engine, renderer and tests agree.
// ---------------------------------------------------------------------------

export const WORLD_SIZE = 3600;
export const LAND_MARGIN = 96;
export const NAV_CELL = 30;
export const TOTAL_PLAYERS = 36;
export const MAX_BOTS = TOTAL_PLAYERS - 1;
export const PLAYER_RADIUS = 17;
export const BOT_RADIUS = 16;
export const BULLET_STEP = 18;

export const ZONE_START = { x: 1800, y: 1810, radius: 1580 };
export const ZONE_PHASES = [
  { wait: 32, shrink: 24, radius: 1270, dps: 2 },
  { wait: 26, shrink: 22, radius: 920, dps: 4 },
  { wait: 22, shrink: 20, radius: 600, dps: 7 },
  { wait: 18, shrink: 18, radius: 340, dps: 11 },
  { wait: 15, shrink: 16, radius: 180, dps: 16 },
  { wait: 12, shrink: 15, radius: 72, dps: 24 },
];
export const ZONE_FINAL_DPS = 32;

export const SCORE_RULES = {
  firstPlace: 1500,
  kill: 120,
  damage: 0.6,
  survivalPerSecond: 1.2,
  survivalCap: 1200,
};

/** Score is always derived from match stats. The Worker uses the same formula. */
export function computeScore({ kills = 0, placement = TOTAL_PLAYERS, damage = 0, survived = 0 } = {}) {
  const num = (v, fallback) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
  const place = Math.max(1, Math.min(TOTAL_PLAYERS, Math.round(num(placement, TOTAL_PLAYERS))));
  const k = Math.max(0, Math.min(TOTAL_PLAYERS - 1, num(kills, 0)));
  const dmg = Math.max(0, num(damage, 0));
  const surv = Math.max(0, num(survived, 0));
  const placementScore = Math.round(SCORE_RULES.firstPlace / Math.pow(place, 0.75));
  const killScore = Math.round(k * SCORE_RULES.kill);
  const damageScore = Math.round(dmg * SCORE_RULES.damage);
  const survivalScore = Math.round(Math.min(surv, SCORE_RULES.survivalCap) * SCORE_RULES.survivalPerSecond);
  return Math.max(0, placementScore + killScore + damageScore + survivalScore);
}

// ---------------------------------------------------------------------------
// Weapons
// damage is per pellet. rpm, spread in radians, range in world units.
// ---------------------------------------------------------------------------
export const RARITIES = [
  { id: 'common', name: 'معمولی', color: '#d4dbd0', glow: 'rgba(212,219,208,0.42)', mult: 1.0, mag: 0, spread: 1.0 },
  { id: 'rare', name: 'کمیاب', color: '#4db8ff', glow: 'rgba(77,184,255,0.48)', mult: 1.07, mag: 2, spread: 0.95 },
  { id: 'epic', name: 'حماسی', color: '#c482ff', glow: 'rgba(196,130,255,0.5)', mult: 1.14, mag: 4, spread: 0.9 },
  { id: 'legendary', name: 'افسانه‌ای', color: '#ffb52e', glow: 'rgba(255,181,46,0.55)', mult: 1.23, mag: 6, spread: 0.84 },
];

export const AMMO_TYPES = {
  light: { id: 'light', name: 'خشاب سبک', short: 'سبک', color: '#f2d568', cap: 260, pickup: 36 },
  heavy: { id: 'heavy', name: 'خشاب سنگین', short: 'سنگین', color: '#ff9d45', cap: 210, pickup: 30 },
  shell: { id: 'shell', name: 'فشنگ ساچمه‌ای', short: 'ساچمه', color: '#ff6a5c', cap: 48, pickup: 8 },
  sniper: { id: 'sniper', name: 'فشنگ کالیبر بالا', short: 'کالیبر بالا', color: '#72dcff', cap: 30, pickup: 6 },
};

export const WEAPONS = {
  pistol: {
    id: 'pistol', name: 'کبرا', latin: 'COBRA', typeLabel: 'کلت کمری', ammo: 'light',
    damage: 18, rpm: 330, mag: 14, reload: 1.25, spread: 0.032, adsSpread: 0.014, pellets: 1,
    speed: 1850, range: 720, auto: false, recoil: 0.012, zoom: 1.06, ideal: 300, power: 1.2,
    sound: 'pistol', desc: 'سبک و سریع؛ همراه مطمئن روزهای اول.',
  },
  smg: {
    id: 'smg', name: 'زنبور', latin: 'HORNET', typeLabel: 'مسلسل کمری', ammo: 'light',
    damage: 12, rpm: 840, mag: 32, reload: 1.7, spread: 0.058, adsSpread: 0.03, pellets: 1,
    speed: 1950, range: 760, auto: true, recoil: 0.0085, zoom: 1.05, ideal: 255, power: 3.1,
    sound: 'smg', desc: 'آتش سریع در فاصلهٔ نزدیک؛ خشاب را خالی نکن.',
  },
  ak: {
    id: 'ak', name: 'کالاش', latin: 'KALASH', typeLabel: 'تفنگ تهاجمی', ammo: 'heavy',
    damage: 23, rpm: 590, mag: 30, reload: 2.1, spread: 0.044, adsSpread: 0.018, pellets: 1,
    speed: 2250, range: 1180, auto: true, recoil: 0.0125, zoom: 1.11, ideal: 380, power: 5.0,
    sound: 'rifle', desc: 'ضربهٔ سنگین و برد متوسط. انتخاب کهنه‌کارها.',
  },
  m416: {
    id: 'm416', name: 'رعد', latin: 'THUNDER', typeLabel: 'کارابین تهاجمی', ammo: 'heavy',
    damage: 19, rpm: 710, mag: 30, reload: 1.9, spread: 0.036, adsSpread: 0.013, pellets: 1,
    speed: 2350, range: 1180, auto: true, recoil: 0.0095, zoom: 1.12, ideal: 365, power: 5.5,
    sound: 'rifle2', desc: 'پایداری عالی و پرش کم؛ برای شلیک‌های دقیق.',
  },
  shotgun: {
    id: 'shotgun', name: 'طوفان', latin: 'STORM', typeLabel: 'شاتگان', ammo: 'shell',
    damage: 11, pellets: 8, rpm: 76, mag: 6, reload: 2.35, spread: 0.112, adsSpread: 0.086,
    speed: 1550, range: 450, auto: false, recoil: 0.036, zoom: 1.04, ideal: 135, power: 3.2,
    sound: 'shotgun', desc: 'در فاصلهٔ نزدیک ویرانگر است؛ دور نشو.',
  },
  sniper: {
    id: 'sniper', name: 'شاهین', latin: 'FALCON', typeLabel: 'تفنگ تکتیرانداز', ammo: 'sniper',
    damage: 78, rpm: 42, mag: 5, reload: 2.8, spread: 0.026, adsSpread: 0.002, pellets: 1,
    speed: 3100, range: 1950, auto: false, recoil: 0.04, zoom: 1.25, ideal: 660, power: 4.6,
    sound: 'sniper', desc: 'یک شلیک، یک سرنوشت. با کلیک راست نشانه بگیر.',
  },
  dmr: {
    id: 'dmr', name: 'کمان', latin: 'LONGBOW', typeLabel: 'تفنگ نشانه‌زن', ammo: 'sniper',
    damage: 43, rpm: 170, mag: 10, reload: 2.3, spread: 0.022, adsSpread: 0.006, pellets: 1,
    speed: 2900, range: 1650, auto: false, recoil: 0.026, zoom: 1.2, ideal: 560, power: 5.8,
    sound: 'dmr', desc: 'شلیک‌های دقیق و پیاپی در برد بلند؛ پل بین کارابین و تک‌تیرانداز.',
  },
  lmg: {
    id: 'lmg', name: 'دروگر', latin: 'REAPER', typeLabel: 'مسلسل سنگین', ammo: 'heavy',
    damage: 21, rpm: 660, mag: 75, reload: 3.6, spread: 0.07, adsSpread: 0.03, pellets: 1,
    speed: 2200, range: 1300, auto: true, recoil: 0.013, zoom: 1.08, ideal: 420, power: 6.4,
    sound: 'lmg', desc: 'خشاب ۷۵ تیری؛ برای وقتی که باید یک خط را نگه داری.',
  },
  revolver: {
    id: 'revolver', name: 'دادگر', latin: 'JUDGE', typeLabel: 'کلت سنگین', ammo: 'light',
    damage: 47, rpm: 160, mag: 6, reload: 2.0, spread: 0.028, adsSpread: 0.01, pellets: 1,
    speed: 2000, range: 950, auto: false, recoil: 0.03, zoom: 1.08, ideal: 340, power: 2.9,
    sound: 'revolver', desc: 'شش گلولهٔ سنگین؛ هر شلیک باید حساب‌شده باشد.',
  },
  razor: {
    id: 'razor', name: 'تیغ', latin: 'RAZOR', typeLabel: 'مسلسل کمری', ammo: 'light',
    damage: 9, rpm: 1080, mag: 40, reload: 1.45, spread: 0.068, adsSpread: 0.036, pellets: 1,
    speed: 1900, range: 620, auto: true, recoil: 0.0065, zoom: 1.04, ideal: 200, power: 3.4,
    sound: 'smg', desc: 'خروجی گلوله بی‌رحم در فاصلهٔ نزدیک؛ زود خشابش را عوض کن.',
  },
  carbine: {
    id: 'carbine', name: 'شکاری', latin: 'HUNTER', typeLabel: 'کارابین', ammo: 'heavy',
    damage: 21, rpm: 650, mag: 24, reload: 1.95, spread: 0.04, adsSpread: 0.015, pellets: 1,
    speed: 2300, range: 1120, auto: true, recoil: 0.011, zoom: 1.1, ideal: 360, power: 4.8,
    sound: 'rifle', desc: 'کارابین سبک و پایدار؛ مناسب نبردهای متوسط.',
  },
};

export const WEAPON_IDS = Object.keys(WEAPONS);

/** Weapon instances merged with rarity stats. Cached per instance. */
export function resolveWeapon(inst) {
  if (inst._stats) return inst._stats;
  const base = WEAPONS[inst.defId];
  const rarity = RARITIES[inst.tier] || RARITIES[0];
  const stats = {
    ...base,
    tier: inst.tier,
    rarity,
    damage: +(base.damage * rarity.mult).toFixed(2),
    magSize: base.mag + rarity.mag,
    spread: base.spread * rarity.spread,
    adsSpread: base.adsSpread * rarity.spread,
    reload: +(base.reload * (1 - inst.tier * 0.035)).toFixed(2),
    power: base.power + inst.tier * 0.9,
  };
  Object.defineProperty(inst, '_stats', { value: stats, enumerable: false, configurable: true });
  return stats;
}

export function makeWeaponInstance(defId, tier = 0, fullMag = true) {
  const inst = { defId, tier: Math.max(0, Math.min(RARITIES.length - 1, tier | 0)), mag: 0 };
  const stats = resolveWeapon(inst);
  inst.mag = fullMag ? stats.magSize : 0;
  return inst;
}

export function damageAtDistance(stats, distance) {
  const start = stats.range * 0.55;
  if (distance <= start) return stats.damage;
  const k = Math.min(1, (distance - start) / Math.max(1, stats.range - start));
  return stats.damage * (1 - 0.38 * k);
}

export const LOOT_TABLE = {
  typeWeights: { weapon: 0.54, ammo: 0.16, med: 0.17, plate: 0.13 },
  weaponWeights: { pistol: 8, smg: 18, ak: 17, m416: 15, shotgun: 14, sniper: 10, dmr: 8, lmg: 5, revolver: 7, razor: 12, carbine: 1 },
  featuredWeaponWeights: { smg: 16, ak: 20, m416: 18, shotgun: 14, sniper: 10, dmr: 9, lmg: 7, revolver: 6, razor: 10, carbine: 1 },
  airdropWeapons: ['m416', 'ak', 'sniper', 'smg', 'dmr', 'lmg', 'razor'],
  airdropWeaponWeights: { m416: 0.2, ak: 0.16, sniper: 0.12, dmr: 0.14, lmg: 0.1, razor: 0.1, smg: 0.1, shotgun: 0.04, revolver: 0.04, carbine: 0.01 },
  botAirdropWeaponWeights: { m416: 0.24, ak: 0.18, sniper: 0.12, dmr: 0.13, lmg: 0.09, razor: 0.08, smg: 0.08, shotgun: 0.04, revolver: 0.04, carbine: 0.01 },
  tierWeights: [0.52, 0.28, 0.14, 0.06],
  ammoWeights: { light: 0.32, heavy: 0.36, shell: 0.18, sniper: 0.14 },
};

// ---------------------------------------------------------------------------
// Game modes. Everything is optional; missing fields fall back to classic.
// zoneWait / zoneShrink / zoneDps scale the shared ZONE_PHASES table.
// ---------------------------------------------------------------------------
export const GAME_MODES = {
  classic: {
    id: 'classic', name: 'کلاسیک', latin: 'CLASSIC', tag: 'بتل رویال استاندارد', color: '#d8ff3e',
    desc: '۳۶ مبارز، زون معمولی و غنیمت کامل. تجربهٔ اصلی زون ۹۹.',
    zoneWait: 1, zoneShrink: 1, zoneDps: 1,
    airdropPhases: [1, 3],
    startWeapons: ['pistol'], startArmor: 50, startAmmo: {}, startMeds: 2, startPlates: 2,
    lootWeaponWeights: null, featuredWeaponWeights: null,
    botWeaponTable: null, botTierWeights: null,
    botSkill: [0.32, 0.84], botCalm: [12, 21], botDamageToPlayer: 0.85, botVsBotScale: 1,
    airdropWeapons: null, botAirdropWeapons: null,
  },
  blitz: {
    id: 'blitz', name: 'طوفان سریع', latin: 'BLITZ', tag: 'نبرد سریع و پرهیجان', color: '#ffb02e',
    desc: 'زون دو برابر سریع‌تر بسته می‌شود، چهار صندوق کمک‌هوایی می‌رسد و ربات‌ها تهاجمی‌ترند. با مسلسل کمری شروع می‌کنی.',
    zoneWait: 0.5, zoneShrink: 0.65, zoneDps: 1.15,
    airdropPhases: [1, 2, 3, 4],
    startWeapons: ['smg'], startArmor: 50, startAmmo: { light: 60 }, startMeds: 2, startPlates: 2,
    lootWeaponWeights: { pistol: 5, smg: 18, ak: 18, m416: 15, shotgun: 16, sniper: 8, dmr: 7, lmg: 6, revolver: 6, razor: 16 },
    featuredWeaponWeights: { smg: 20, ak: 20, m416: 16, shotgun: 16, sniper: 6, dmr: 6, lmg: 6, razor: 16 },
    botWeaponTable: { pistol: 0.08, smg: 0.26, ak: 0.2, m416: 0.16, shotgun: 0.14, sniper: 0.05, dmr: 0.04, lmg: 0.03, revolver: 0.04, razor: 0.12 },
    botTierWeights: { 0: 0.5, 1: 0.32, 2: 0.18 },
    botSkill: [0.36, 0.86], botCalm: [4, 9], botDamageToPlayer: 0.85, botVsBotScale: 1.15,
    airdropWeapons: null, botAirdropWeapons: null,
  },
  hunter: {
    id: 'hunter', name: 'شکارچی', latin: 'HUNTER', tag: 'تک‌تیراندازی در برد بلند', color: '#82e0ff',
    desc: 'با تفنگ نشانه‌زن شروع می‌کنی و ربات‌ها هم بیشتر تیراندازان دوربرد هستند. زون آرام‌تر بسته می‌شود؛ صبر و دقت مهم‌تر است.',
    zoneWait: 1.25, zoneShrink: 1.1, zoneDps: 0.9,
    airdropPhases: [1, 3],
    startWeapons: ['dmr'], startArmor: 25, startAmmo: { sniper: 18, light: 36 }, startMeds: 2, startPlates: 1,
    lootWeaponWeights: { pistol: 4, smg: 8, ak: 8, m416: 10, shotgun: 8, sniper: 20, dmr: 24, lmg: 4, revolver: 14, razor: 6 },
    featuredWeaponWeights: { smg: 4, ak: 8, m416: 12, shotgun: 4, sniper: 24, dmr: 28, lmg: 4, revolver: 16, razor: 4 },
    botWeaponTable: { pistol: 0.03, smg: 0.04, ak: 0.06, m416: 0.1, shotgun: 0.04, sniper: 0.3, dmr: 0.3, lmg: 0.03, revolver: 0.08, razor: 0.02 },
    botTierWeights: { 0: 0.6, 1: 0.27, 2: 0.13 },
    botSkill: [0.42, 0.9], botCalm: [10, 18], botDamageToPlayer: 0.85, botVsBotScale: 0.9,
    airdropWeapons: { dmr: 0.3, sniper: 0.3, m416: 0.15, lmg: 0.15, ak: 0.1 },
    botAirdropWeapons: { dmr: 0.4, sniper: 0.4, m416: 0.2 },
  },
  hardcore: {
    id: 'hardcore', name: 'هاردکور', latin: 'HARDCORE', tag: 'بی‌رحم و بی‌امان', color: '#ff5f4b',
    desc: 'بدون زره شروع می‌کنی، فقط یک کیف درمان داری و آسیب ربات‌ها بیشتر است. زون سریع‌تر و کشنده‌تر می‌شود؛ فقط یک صندوق کمک‌هوایی می‌رسد.',
    zoneWait: 0.72, zoneShrink: 0.8, zoneDps: 1.6,
    airdropPhases: [2],
    startWeapons: ['pistol'], startArmor: 0, startAmmo: { light: 42 }, startMeds: 1, startPlates: 1,
    lootWeaponWeights: { pistol: 8, smg: 16, ak: 17, m416: 14, shotgun: 15, sniper: 9, dmr: 7, lmg: 6, revolver: 8, razor: 10 },
    featuredWeaponWeights: { smg: 14, ak: 20, m416: 16, shotgun: 16, sniper: 8, dmr: 8, lmg: 8, revolver: 8, razor: 12 },
    botWeaponTable: { pistol: 0.06, smg: 0.22, ak: 0.22, m416: 0.18, shotgun: 0.12, sniper: 0.06, dmr: 0.05, lmg: 0.04, revolver: 0.05, razor: 0.1 },
    botTierWeights: { 0: 0.45, 1: 0.32, 2: 0.17, 3: 0.06 },
    botSkill: [0.45, 0.92], botCalm: [2, 6], botDamageToPlayer: 1.3, botVsBotScale: 1.6,
    airdropWeapons: { revolver: 0.14, m416: 0.18, ak: 0.16, dmr: 0.16, lmg: 0.12, razor: 0.12, sniper: 0.12 },
    botAirdropWeapons: { revolver: 0.14, m416: 0.2, ak: 0.18, dmr: 0.16, lmg: 0.12, razor: 0.12, sniper: 0.08 },
  },
};
export const GAME_MODE_IDS = Object.keys(GAME_MODES);
export const DEFAULT_BOT_WEAPON_TABLE = { pistol: 0.16, smg: 0.25, ak: 0.2, m416: 0.17, shotgun: 0.14, sniper: 0.08 };
export const DEFAULT_BOT_TIER_WEIGHTS = { 0: 0.68, 1: 0.24, 2: 0.08 };

export const CONSUMABLES = {
  med: { name: 'کیف درمان', heal: 50, duration: 2.0, max: 5 },
  plate: { name: 'صفحهٔ زره', armor: 50, duration: 1.4, max: 4 },
};

// ---------------------------------------------------------------------------
// POI layouts. Offsets are relative to the POI centre.
// doors: n/s/e/w. interior adds a dividing wall with a wide centre gap.
// ---------------------------------------------------------------------------
export const POIS = [
  {
    id: 'dust', name: 'دهکدهٔ خاکی', latin: 'DUST VILLAGE', x: 830, y: 880, radius: 370,
    buildings: [
      { ox: -160, oy: -125, w: 250, h: 210, type: 'house', doors: ['s'] },
      { ox: 145, oy: -165, w: 280, h: 220, type: 'house', doors: ['s', 'w'], interior: true },
      { ox: -225, oy: 155, w: 230, h: 190, type: 'house', doors: ['n', 'e'] },
    ],
    props: [
      { kind: 'container', ox: 175, oy: 165, w: 150, h: 60, color: '#b95a34' },
      { kind: 'crates', ox: 65, oy: 85, w: 50, h: 50 },
      { kind: 'vehicle', ox: 300, oy: 255, w: 110, h: 54, color: '#8e3f2b' },
      { kind: 'sandbag', ox: -30, oy: -265, w: 130, h: 28 },
    ],
  },
  {
    id: 'delta', name: 'پایگاه دلتا', latin: 'DELTA BASE', x: 2620, y: 800, radius: 410,
    buildings: [
      { ox: -130, oy: -165, w: 380, h: 250, type: 'military', doors: ['s', 'e'], interior: true },
      { ox: 255, oy: 50, w: 300, h: 220, type: 'military', doors: ['w', 's'] },
      { ox: -160, oy: 140, w: 230, h: 180, type: 'military', doors: ['n', 'e'] },
    ],
    props: [
      { kind: 'container', ox: -330, oy: -100, w: 150, h: 60, color: '#526b55' },
      { kind: 'container', ox: 320, oy: -160, w: 160, h: 62, color: '#a45438' },
      { kind: 'crates', ox: -75, oy: 225, w: 52, h: 52 },
      { kind: 'sandbag', ox: 70, oy: -125, w: 150, h: 28 },
      { kind: 'vehicle', ox: -330, oy: 160, w: 58, h: 110, color: '#6f5942' },
    ],
  },
  {
    id: 'mill', name: 'کارخانهٔ فولاد', latin: 'STEEL MILL', x: 2970, y: 1830, radius: 440,
    buildings: [
      { ox: -70, oy: -160, w: 480, h: 330, type: 'factory', doors: ['s', 'w', 'e'], interior: true },
      { ox: 210, oy: 235, w: 280, h: 190, type: 'factory', doors: ['n', 'w'] },
      { ox: -235, oy: 230, w: 220, h: 180, type: 'factory', doors: ['e', 'n'] },
    ],
    props: [
      { kind: 'container', ox: -300, oy: -40, w: 60, h: 150, color: '#b25835' },
      { kind: 'container', ox: 330, oy: 40, w: 60, h: 150, color: '#4f6259' },
      { kind: 'crates', ox: -165, oy: 45, w: 52, h: 52 },
      { kind: 'vehicle', ox: 140, oy: 325, w: 110, h: 54, color: '#3f4b4c' },
      { kind: 'sandbag', ox: 120, oy: 140, w: 120, h: 28 },
    ],
  },
  {
    id: 'sunport', name: 'بندر آفتاب', latin: 'SUNPORT', x: 2520, y: 2820, radius: 420,
    buildings: [
      { ox: -170, oy: -125, w: 420, h: 250, type: 'factory', doors: ['s', 'e'] },
      { ox: 220, oy: 140, w: 270, h: 200, type: 'military', doors: ['w', 'n'] },
      { ox: -80, oy: 205, w: 250, h: 170, type: 'house', doors: ['n', 'e'] },
    ],
    props: [
      { kind: 'container', ox: -40, oy: -260, w: 160, h: 60, color: '#b85a36' },
      { kind: 'container', ox: 60, oy: 320, w: 150, h: 60, color: '#3f6b6f' },
      { kind: 'crates', ox: -300, oy: 120, w: 50, h: 50 },
      { kind: 'vehicle', ox: 350, oy: -10, w: 60, h: 120, color: '#3d4f57' },
      { kind: 'sandbag', ox: 365, oy: 300, w: 130, h: 28 },
    ],
  },
  {
    id: 'bazaar', name: 'بازار کهنه', latin: 'OLD BAZAAR', x: 980, y: 1930, radius: 370,
    buildings: [
      { ox: -165, oy: -125, w: 240, h: 180, type: 'shop', doors: ['s'] },
      { ox: 165, oy: -125, w: 250, h: 180, type: 'shop', doors: ['s', 'w'], interior: true },
      { ox: -160, oy: 135, w: 250, h: 180, type: 'shop', doors: ['n'] },
      { ox: 170, oy: 140, w: 230, h: 170, type: 'house', doors: ['n', 'w'] },
    ],
    props: [
      { kind: 'crates', ox: -330, oy: 85, w: 50, h: 50 },
      { kind: 'crates', ox: 335, oy: -125, w: 50, h: 50 },
      { kind: 'vehicle', ox: 335, oy: 205, w: 58, h: 110, color: '#7c4c33' },
      { kind: 'sandbag', ox: -65, oy: -285, w: 130, h: 28 },
    ],
  },
  {
    id: 'hill', name: 'تپهٔ کلاغ', latin: 'CROW HILL', x: 1750, y: 1720, radius: 330,
    buildings: [
      { ox: -20, oy: -60, w: 270, h: 240, type: 'military', doors: ['s', 'n'], interior: true },
    ],
    props: [
      { kind: 'crates', ox: 160, oy: 125, w: 52, h: 52 },
      { kind: 'container', ox: -265, oy: 135, w: 150, h: 60, color: '#5f5a4c' },
      { kind: 'vehicle', ox: -185, oy: -230, w: 110, h: 54, color: '#66533e' },
      { kind: 'sandbag', ox: 95, oy: -225, w: 130, h: 28 },
    ],
  },
  {
    id: 'oasis', name: 'واحهٔ سرخ', latin: 'RED OASIS', x: 760, y: 2860, radius: 320,
    buildings: [
      { ox: -145, oy: -10, w: 240, h: 190, type: 'house', doors: ['e', 'n'] },
      { ox: 140, oy: 150, w: 230, h: 180, type: 'house', doors: ['n', 'w'] },
    ],
    props: [
      { kind: 'crates', ox: 95, oy: -95, w: 50, h: 50 },
      { kind: 'vehicle', ox: -45, oy: 180, w: 58, h: 110, color: '#3f5b65' },
      { kind: 'sandbag', ox: 215, oy: -80, w: 120, h: 28 },
    ],
  },
  {
    id: 'farms', name: 'مزارع جنوبی', latin: 'SOUTH FARMS', x: 1730, y: 3050, radius: 390,
    buildings: [
      { ox: -70, oy: -175, w: 380, h: 230, type: 'barn', doors: ['s', 'n'] },
      { ox: -180, oy: 155, w: 240, h: 190, type: 'house', doors: ['n'] },
      { ox: 190, oy: 155, w: 200, h: 160, type: 'house', doors: ['n', 'w'] },
    ],
    props: [
      { kind: 'container', ox: 20, oy: 130, w: 140, h: 60, color: '#73543a' },
      { kind: 'crates', ox: 310, oy: -115, w: 50, h: 50 },
      { kind: 'vehicle', ox: 300, oy: -190, w: 110, h: 54, color: '#6c4d38' },
    ],
  },
];

// Road ribbons (drawn on the terrain and used to keep trees off the road).
export const ROADS = [
  { width: 80, points: [[830, 880], [1450, 790], [2100, 860], [2620, 800]] },
  { width: 76, points: [[980, 1930], [900, 1500], [830, 1280], [830, 880]] },
  { width: 76, points: [[980, 1930], [880, 2300], [760, 2600], [760, 2860]] },
  { width: 72, points: [[760, 2860], [1150, 2890], [1450, 2935], [1650, 2965], [1730, 3050]] },
  { width: 72, points: [[1730, 3050], [1760, 2985], [1960, 2950], [2200, 2960], [2520, 2820]] },
  { width: 76, points: [[2520, 2820], [2640, 2650], [2830, 2280], [2970, 1830]] },
  { width: 76, points: [[2620, 800], [2840, 1220], [2710, 1580], [2770, 1900], [2930, 1905], [2970, 1830]] },
  { width: 70, points: [[980, 1930], [1280, 1975], [1470, 1895], [1600, 1840]] },
  { width: 70, points: [[1970, 1830], [2200, 1870], [2450, 1880], [2680, 1885], [2890, 1900], [2930, 1835]] },
  { width: 70, points: [[1750, 1880], [1840, 2300], [1700, 2700], [1730, 2960]] },
  { width: 66, points: [[1865, 1540], [2150, 1200], [2400, 1000], [2620, 800]] },
];

// ---------------------------------------------------------------------------
// Bot names — Persian callsigns with a number when needed.
// ---------------------------------------------------------------------------
export const BOT_NAMES = [
  'گرگ', 'شبح', 'طوفان', 'عقاب', 'کژدم', 'پلنگ', 'رعد', 'سایه', 'نیزه', 'کوسه',
  'کرکس', 'زاغ', 'خنجر', 'آهنین', 'صاعقه', 'شهاب', 'مه', 'دود', 'کوه', 'دریا',
  'شیر', 'ببر', 'گراز', 'باز', 'شاهین', 'آرش', 'کاوه', 'بابک', 'تهمتن', 'کیان',
  'مانی', 'نوید', 'پویا', 'رادین', 'سام', 'سینا', 'شایان', 'فرزاد', 'کامران', 'میلاد',
  'بهرام', 'داریوش', 'اردلان', 'بردیا', 'پیروز', 'خسرو', 'رستم', 'سهند', 'سروش', 'سیاوش',
];

export const BOT_COLORS = [
  '#df5f4c', '#4a9fe0', '#a36fe6', '#3aae86', '#e2993a', '#d45a92', '#7b9e57', '#6a84d8',
];

// ---------------------------------------------------------------------------
// UI strings / labels
// ---------------------------------------------------------------------------
export const WEAPON_TYPE_LABEL = {
  pistol: 'کلت کمری', smg: 'مسلسل کمری', ak: 'تفنگ تهاجمی', m416: 'کارابین تهاجمی',
  shotgun: 'شاتگان', sniper: 'تکتیرانداز',
  dmr: 'تفنگ نشانه‌زن', lmg: 'مسلسل سنگین', revolver: 'کلت سنگین', razor: 'مسلسل کمری',
};

export const KEY_HINTS = [
  ['WASD', 'حرکت'],
  ['ماوس', 'نشانه‌گیری'],
  ['کلیک', 'شلیک'],
  ['Shift', 'دویدن'],
  ['R', 'خشاب'],
  ['E', 'برداشتن'],
  ['H', 'درمان'],
  ['G', 'زره'],
];
