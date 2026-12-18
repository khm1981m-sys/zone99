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
  ].join('\\n');
  document.head.appendChild(style);

  // Show each weapon's icon in the weapon slots panel (injected at runtime).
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
          span.innerHTML = weaponIconSVG(defId);
          if (dot && dot.parentNode === slot) dot.before(span);
          else if (nm && nm.parentNode === slot) nm.before(span);
          else slot.appendChild(span);
        }
      };
      const attach = () => {
        const el = document.getElementById('weaponSlots');
        if (!el) { setTimeout(attach, 150); return; }
        const obs = new MutationObserver(() => { requestAnimationFrame(inject); });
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

  // Coin transfer by player ID (UI + Worker sync, injected at runtime).
  (async () => {
    try {
      const { apiFetch } = await import('./api.js');
      const { getProfile, saveProfile } = await import('./leaderboard.js');
      const { ensurePlayer, normalizePlayerId } = await import('./social.js');
      const { faNum } = await import('./utils.js');

      const css = document.createElement('style');
      css.textContent = [
        '.coin-transfer { margin: 12px 0 16px; padding: 12px 14px; border-radius: 14px; background: rgba(114,220,255,0.06); border: 1px solid rgba(114,220,255,0.25); }',
        '.coin-transfer-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 8px; }',
        '.coin-transfer-head strong { font-size: 14px; color: #72dcff; }',
        '.coin-transfer-form { display: flex; gap: 8px; flex-wrap: wrap; }',
        '.coin-transfer-form input { flex: 1 1 140px; min-width: 0; padding: 9px 11px; border-radius: 10px; background: rgba(255,255,255,0.045); border: 1px solid var(--line); color: var(--text); font-family: var(--font-fa, Tahoma, sans-serif); font-size: 13px; outline: none; }',
        '.coin-transfer-form input#coinTransferId { text-align: center; text-transform: uppercase; font-family: var(--font-en, monospace); letter-spacing: 0.06em; }',
        '.coin-transfer-form input:focus { border-color: rgba(114,220,255,0.55); }',
        '.coin-transfer-form .btn { flex: none; }',
        '.coin-transfer-hint { margin: 8px 0 0; font-size: 11px; line-height: 1.8; color: var(--muted); }',
        '.coin-transfer-status { margin: 6px 0 0; font-size: 12px; color: var(--lime); }',
        '.coin-transfer-status:empty { display: none; }',
      ].join('\n');
      document.head.appendChild(css);

      let toastTimer = 0;
      const notify = (text) => {
        const t = document.getElementById('toast');
        if (!t) return;
        t.textContent = text;
        t.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
      };
      const currentProfile = () => (window.__ZONE99__ && window.__ZONE99__.state && window.__ZONE99__.state.profile) || getProfile();
      const applyCoins = (coins) => {
        const next = Math.max(0, Math.round(Number(coins) || 0));
        const p = saveProfile({ coins: next });
        if (window.__ZONE99__ && window.__ZONE99__.state) {
          window.__ZONE99__.state.profile = { ...(window.__ZONE99__.state.profile || p), ...p };
        }
        const acc = document.getElementById('accountCoins');
        if (acc) acc.textContent = faNum(p.coins || 0);
        const shopC = document.getElementById('shopCoins');
        if (shopC) shopC.textContent = faNum(p.coins || 0);
        const trC = document.getElementById('coinTransferBalance');
        if (trC) trC.textContent = `${faNum(p.coins || 0)} سکه`;
        return p;
      };
      let syncing = false;
      const syncCoins = async () => {
        if (syncing) return;
        syncing = true;
        try {
          const p = await ensurePlayer();
          if (!p.authToken) return;
          const local = Number(getProfile().coins) || 0;
          const res = await apiFetch('coins/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${p.authToken}` },
            body: JSON.stringify({ coins: local }),
          }, 5000);
          if (res.ok && res.data && Number.isFinite(Number(res.data.coins))) applyCoins(res.data.coins);
        } catch (err) { /* offline: coins stay local */ }
        finally { syncing = false; }
      };

      const setup = () => {
        const card = document.querySelector('#shopOverlay .shop-card');
        if (!card) { setTimeout(setup, 150); return; }
        if (document.getElementById('coinTransfer')) return;
        const balance = card.querySelector('.shop-balance');
        const box = document.createElement('div');
        box.className = 'coin-transfer';
        box.id = 'coinTransfer';
        box.innerHTML = [
          '<div class="coin-transfer-head"><span class="kicker">انتقال سکه با شناسه</span><strong id="coinTransferBalance">۰ سکه</strong></div>',
          '<form id="coinTransferForm" class="coin-transfer-form" autocomplete="off">',
          '  <input id="coinTransferId" type="text" dir="ltr" maxlength="12" autocapitalize="characters" spellcheck="false" placeholder="Z99-XXXXXX" aria-label="شناسهٔ بازیکن مقصد">',
          '  <input id="coinTransferAmount" type="number" min="1" inputmode="numeric" placeholder="مقدار سکه" aria-label="مقدار سکه">',
          '  <button id="coinTransferBtn" class="btn btn-small btn-primary" type="submit">انتقال سکه</button>',
          '</form>',
          '<p class="coin-transfer-hint">شناسهٔ بازیکن مقصد را وارد کن (مثل Z99-AB12CD)؛ سکه‌ها فوراً به حساب او می‌رود.</p>',
          '<p class="coin-transfer-status" id="coinTransferStatus" aria-live="polite"></p>',
        ].join('');
        if (balance && balance.parentNode === card) balance.after(box);
        else card.appendChild(box);
        applyCoins(currentProfile().coins || 0);

        const form = box.querySelector('#coinTransferForm');
        const idInput = box.querySelector('#coinTransferId');
        const amountInput = box.querySelector('#coinTransferAmount');
        const btn = box.querySelector('#coinTransferBtn');
        const status = box.querySelector('#coinTransferStatus');
        const setStatus = (text, ok = false) => {
          status.textContent = text || '';
          status.style.color = ok ? 'var(--lime)' : '#ffc9c0';
        };
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const to = normalizePlayerId(idInput.value);
          if (!to) { setStatus('شناسهٔ بازیکن باید مثل Z99-AB12CD باشد'); return; }
          const amount = Math.floor(Number(amountInput.value));
          if (!Number.isFinite(amount) || amount < 1) { setStatus('مقدار سکه را درست وارد کن'); return; }
          if (to === currentProfile().playerId) { setStatus('نمی‌توانی به خودت سکه بفرستی'); return; }
          if ((currentProfile().coins || 0) < amount) { setStatus('سکه کافی نیست'); return; }
          btn.disabled = true;
          setStatus('');
          try {
            const p = await ensurePlayer();
            const res = await apiFetch('coins/transfer', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${p.authToken}` },
              body: JSON.stringify({ to, amount, balance: Number(currentProfile().coins) || 0 }),
            }, 6500);
            if (res.ok && res.data && res.data.ok) {
              applyCoins(res.data.coins);
              idInput.value = '';
              amountInput.value = '';
              setStatus(`${faNum(amount)} سکه به ${to} منتقل شد`, true);
              notify(`${faNum(amount)} سکه به ${to} منتقل شد`);
              return;
            }
            const code = res.data && res.data.error;
            if (code === 'insufficient_coins') setStatus('سکه کافی نیست');
            else if (code === 'player_not_found') setStatus('بازیکنی با این شناسه پیدا نشد');
            else if (code === 'cannot_transfer_self') setStatus('نمی‌توانی به خودت سکه بفرستی');
            else if (code === 'invalid_player_id') setStatus('شناسهٔ بازیکن باید مثل Z99-AB12CD باشد');
            else if (code === 'invalid_amount') setStatus('مقدار سکه را درست وارد کن');
            else if (res.status === 401) setStatus('اول با دکمهٔ «ورود مهمان» وارد حساب شو');
            else setStatus('انتقال سکه ناموفق بود؛ دوباره تلاش کن');
          } catch (err) {
            setStatus('اتصال به سرور برقرار نشد؛ دوباره تلاش کن');
          } finally {
            btn.disabled = false;
          }
        });
        const openSync = () => setTimeout(syncCoins, 80);
        const shopBtn = document.getElementById('shopBtn');
        if (shopBtn) shopBtn.addEventListener('click', openSync);
        document.querySelectorAll('.nav-link[data-nav="shop"]').forEach((b) => b.addEventListener('click', openSync));
      };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup, { once: true });
      else setup();
      setTimeout(() => { if (document.querySelector('#shopOverlay .shop-card')) syncCoins(); }, 1200);
    } catch (err) {
      console.error('[ZONE99] coin transfer injection failed', err);
    }
  })();
}
