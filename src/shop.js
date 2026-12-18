// ---------------------------------------------------------------------------
// ZONE//99 — weapon skin catalog (sold in the shop for coins)
// ---------------------------------------------------------------------------
export const SKINS = [
  { id: 'gold', name: 'طلایی کلاسیک', desc: 'طلای گرم روی بدنهٔ سلاح', price: 800, accent: '#ffd27a' },
  { id: 'neon', name: 'نئون سبز', desc: 'نوارهای نئونی سبز فسفری', price: 1200, accent: '#3cff9a' },
  { id: 'ice', name: 'یخ آبی', desc: 'پوشش سرد آبی کریستالی', price: 1800, accent: '#72dcff' },
  { id: 'blood', name: 'قرمز خون', desc: 'خط‌های قرمز خشن', price: 2400, accent: '#ff5a5a' },
  { id: 'violet', name: 'بنفش افسانه‌ای', desc: 'درخشش بنفش شاهانه', price: 3500, accent: '#b07cff' },
  { id: 'diamond', name: 'الماس', desc: 'پوشش الماسی درخشان', price: 5000, accent: '#e0f7ff' },
];

export function getSkin(id) {
  return SKINS.find((s) => s.id === id) || null;
}

export function isOwned(profile, id) {
  return !!(profile && Array.isArray(profile.ownedSkins) && profile.ownedSkins.includes(id));
}
