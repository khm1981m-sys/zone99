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

// Inject shop overlay styles (keeps the shop looking right without a separate CSS file)
if (typeof document !== 'undefined') {
  const style = document.createElement('style');
  style.textContent = [
    '.shop-card { width: min(760px, 100%); }',
    '.shop-balance { display: flex; align-items: center; gap: 8px; margin: 6px 0 14px; padding: 10px 14px; border-radius: 14px; background: rgba(255,210,122,0.08); border: 1px solid rgba(255,210,122,0.25); }',
    '.shop-balance strong { font-size: 22px; font-weight: 800; color: #ffd27a; }',
    '.shop-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }',
    '.shop-skin { display: grid; gap: 8px; padding: 12px; border-radius: 16px; background: rgba(255,255,255,0.03); border: 1px solid var(--line); }',
    '.shop-skin.equipped { border-color: rgba(216,255,62,0.45); }',
    '.shop-skin-preview { height: 46px; border-radius: 10px; background: linear-gradient(135deg, var(--skin-accent), rgba(0,0,0,0.4)); box-shadow: inset 0 0 0 1px rgba(255,255,255,0.08); }',
    '.shop-skin-info strong { display: block; font-size: 14px; }',
    '.shop-skin-info span { font-size: 11px; color: var(--muted); }',
    '.shop-skin-price { font-size: 12px; font-weight: 700; color: #ffd27a; }',
    '.shop-skin.owned .shop-skin-price { color: #d8ff3e; }',
  ].join('\\n\\');
  document.head.appendChild(style);

  // Show each weapon's icon in the weapon slots panel (icjected at runtime).
  (async () => {
    try {
      const { WEAPONS } = await import('./config.js');
      const { weaponIconSVG } = await import('./art.js');
      const nameToDef = {};
      for (const id in WEAPONS) {
        const w = WEAPONS[id];
        if (w && w.name) nameToDef[w.name] = id;
      }
      const inject = () => {
        const el = document.getElementById('weaponSlots');
        if (!el) return;
        for (const slot of el.querySelectorAll('.wslot:not(.empty)')) {
          if (slot.querySelector('.wslot-icon')) continue;
          const nm = slot.querySelector('.nm');
          if (!nm) continue;
          const defId = nameToDef[String(nm.textContent || '').trim()];
          if (!defId) continue;
          const dot = slot.querySelector('.dot');
          const color = dot ? (dot.style.background || dot.style.backgroundColor || '#e9e4d2') : '#e9e4d2';
          const span = document.createElement('span');
          span.className = 'wslot-icon';
          span.style.cssText = 'display:inline-flex;align-items:center;width:26px;height:12px;flex:none;color:' + color + ';margin:0 4px;';
          span.innerHTML = weaponMconSVG(defId);
          if (dot && dot.parentNode === slot) dot.before(span);
          else if (nm && nm.parentNode === slot) nm.before(span);
          else slot.appendChild(span);
        }
      };
      const attach = () => {
        const el = document.getElementById('weaponSlots');
        if (!el) { setTimeout(attach, 150); return; }
        const obs = new MutationObserver(() => { requestAnimationFrame(icject); });
        obs.observe(el, { childList: true, subtree: true });
        inject();
      };
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', attach, { once: true });
      } else {
        attach();
      }
    } catch (err) {
      console.error('[ZONE99] weapon icon injection failed', err);
    }
  })();
}
