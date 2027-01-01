// ---------------------------------------------------------------------------
// ZONE//99 — application shell: menu, HUD, input, overlays, leaderboard
// ---------------------------------------------------------------------------
import './styles.css';
import { Game } from './game.js';
import { generateWorld, buildTerrainCanvas } from './world.js';
import { GameRenderer, MenuRenderer, makeMiniBase, drawMinimap, drawTacticalMap } from './render.js';
import { Renderer3D } from './render3d.js';
import { AudioEngine } from './audio.js';
import {
  WEAPONS, RARITIES, AMMO_TYPES, ZONE_PHASES, TOTAL_PLAYERS, GAME_MODES, GAME_MODE_IDS,
  resolveWeapon, computeScore,
} from './config.js';
import { getDailyMissions, recordMissionProgress, claimMission } from './missions.js';
import { SKINS, getSkin, isOwned } from './shop.js';
import { apiFetch } from './api.js';
import { faNum, formatTime, formatClockShort, faPercent, clamp } from './utils.js';
import { weaponIconSVG } from './art.js';
import {
  getProfile, saveProfile, sanitizeName, fetchLeaderboard, submitScore, recordMatchResult, levelFromXp, xpForLevel,
} from './leaderboard.js';
import {
  ensurePlayer, loginAsGuest, syncPlayerName,
  normalizePlayerId, fetchFriends, addFriend, removeFriend,
  setAccountPassword, recoverAccount,
  fetchDuels, createDuel, acceptDuel, submitDuelScore, sendDuelLive, fetchDuelLive,
  uploadAvatar, pingPlayer, fetchOnlinePlayers,
  sendChatMessage, fetchChatMessages,
} from './social.js';
import { DuelVoice } from './voice.js';

// ---------------------------------------------------------------------------
// Element cache
// ---------------------------------------------------------------------------
const IDS = [
  'menuScreen', 'menuCanvas', 'gameScreen', 'gameCanvas', 'gameCanvas3d', 'hud', 'minimapCanvas', 'mapBtn',
  'zoneCard', 'zonePhaseLabel', 'zoneStateLabel', 'zoneTimer', 'zoneBarFill', 'zoneSub',
  'aliveCount', 'killCount', 'killFeed', 'banner', 'bannerKicker', 'bannerText', 'bannerSub',
  'dropBanner', 'vitalsPanel', 'hpValue', 'armorValue', 'hpBarFill', 'armorBarFill',
  'healBtn', 'plateBtn', 'medCount', 'plateCount', 'weaponPanel', 'weaponIcon', 'weaponName',
  'weaponRarity', 'weaponType', 'ammoMag', 'ammoReserve', 'reloadFill', 'weaponSlots',
  'pickupPrompt', 'pickupKey', 'pickupLabel', 'pickupSub', 'pickupAction', 'notice',
  'reloadHint', 'reloadHintText', 'reloadHintFill', 'crosshair', 'hitmarker', 'zoneWarning',
  'healProgress', 'actionLabel', 'actionFill', 'hurtVignette', 'zoneVignette', 'touchControls',
  'joyMove', 'joyMoveKnob', 'joyAim', 'joyAimKnob', 'touchFire', 'touchAds', 'touchHeal',
  'touchMedCount', 'touchPlate', 'touchPlateCount', 'touchPickup', 'touchReload', 'touchSwitch',
  'gameSoundBtn', 'pauseBtn', 'pauseOverlay', 'pauseCloseBtn', 'pauseAlive', 'pauseKills',
  'pauseTime', 'resumeBtn', 'restartBtn', 'exitToMenuBtn', 'leaderboardOverlay', 'boardCloseBtn',
  'boardFullList', 'boardOverlayStatus', 'boardRefreshBtn', 'mapOverlay', 'mapCloseBtn',
  'tacticalCanvas', 'guideOverlay', 'guideCloseBtn', 'endScreen', 'endCard', 'endKicker',
  'endTitle', 'endSub', 'endScore', 'endRank', 'endKills', 'endDamage', 'endSurvived',
  'endAccuracy', 'endBreakdown', 'endSubmit', 'endSubmitText', 'playAgainBtn', 'endBoardBtn',
  'endMenuBtn', 'toast', 'menuBoardList', 'boardStatus', 'boardTotal', 'playerNameInput',
  'nameCount', 'playBtn', 'menuLeaderboardBtn', 'sideBoardBtn', 'menuSoundBtn', 'menuFullBtn',
  'brandLink', 'dropBanner', 'modePicker', 'modeDesc', 'missionsList', 'missionsOverlay',
  'missionsCloseBtn', 'missionsOverlayList', 'missionCrates', 'missionCratesOverlay', 'endMissions',
  'shopOverlay', 'shopCloseBtn', 'shopCoins', 'shopList',
  'missionsQuickBtn', 'friendsOverlay', 'friendsCloseBtn', 'friendsMyId', 'friendsCopyIdBtn',
  'profileOverlay', 'profileCloseBtn', 'profileBody', 'profileBtn',
  'playerCardOverlay', 'playerCardCloseBtn', 'playerCardBody',
  'chatOverlay', 'chatCloseBtn', 'chatMessages', 'chatInput', 'chatSendBtn',
  'friendAddForm', 'friendIdInput', 'friendAddBtn', 'friendsList', 'friendsStatus', 'duelsList', 'duelsStatus', 'duelBar', 'duelMicBtn', 'duelMicLabel',
  'accountPasswordForm', 'accountPasswordInput', 'accountCurrentPasswordInput', 'accountPasswordSaveBtn',
  'accountRecoverForm', 'recoverIdInput', 'recoverPasswordInput', 'recoverBtn',
  'accountPanel', 'accountKind', 'accountName', 'accountLevel', 'accountXpBar', 'accountXpText', 'playerIdText', 'copyPlayerIdBtn', 'guestLoginBtn',
  'friendsBtn', 'accountCoins', 'shopBtn', 'chatBtn', 'supportBtn', 'coinEventBtn', 'coinEventStatus', 'viewToggle',
  'coinEventOverlay', 'coinEventCloseBtn', 'coinEventKillsInput', 'coinEventCoinsInput', 'coinEventSaveBtn', 'coinEventCancelBtn', 'coinEventHud',
  'serverToggleBtn', 'serverOffScreen', 'serverOnBtn', 'serverEnterBtn',
];
const els = {};
for (const id of IDS) els[id] = document.getElementById(id);

const ICON_SOUND_ON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/><path d="M19 6a8.5 8.5 0 0 1 0 12"/></svg>';
const ICON_SOUND_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M17 9l5 6M22 9l-5 6"/></svg>';
const TROPHY_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3"/></svg>';

// ---------------------------------------------------------------------------
// Application state
// ---------------------------------------------------------------------------
const state = {
  screen: 'menu',
  selectedMode: 'classic',
  view3d: false,
  bonusUsed: false,
  world: null, terrain: null, miniBase: null,
  renderer: null, renderer3d: null, menuRenderer: null, audio: null,
  game: null,
  overlay: null,
  boardContext: 'menu',
  profile: null,
  board: { entries: [], total: 0, offline: false, loading: false, updatedAt: 0, period: 'daily' },
  friends: { list: [], loading: false, error: null },
  duels: { list: [], loading: false, error: null },
  voice: null,
  onlinePlayers: [],
  duel: null,
  isTouchDevice: false,
  touch: false,
  mouseMoved: false,
  lastFrame: 0,
  frameCount: 0,
  quality: 'high',
  dprScale: 1,
  perf: { acc: 0, frames: 0, low: 0, high: 0 },
  hudCache: {},
  hurtPulse: 0,
  lastWheelSwitch: 0,
  lastAimVec: { x: 1, y: 0 },
  timers: { banner: 0, notice: 0, hit: 0, toast: 0 },
  end: { pending: null, timer: 0, shown: false, result: null },
  coinEvent: { progress: 0, awarded: false },
  server: { dismissed: false },
  input: {
    keys: new Set(), mouseX: 0, mouseY: 0, mouseDown: false, rightDown: false, firePressed: false,
    moveVec: { x: 0, y: 0 }, aimVec: { x: 0, y: 0, active: false }, touchFire: false, touchAds: false,
  },
};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
function txt(id, value) {
  const k = `t:${id}`;
  if (state.hudCache[k] !== value) {
    state.hudCache[k] = value;
    els[id].textContent = value;
  }
}
function css(id, prop, value) {
  const k = `s:${id}:${prop}`;
  if (state.hudCache[k] !== value) {
    state.hudCache[k] = value;
    els[id].style.setProperty(prop, value);
  }
}
function cls(id, name, on) {
  const k = `c:${id}:${name}`;
  on = !!on;
  if (state.hudCache[k] !== on) {
    state.hudCache[k] = on;
    els[id].classList.toggle(name, on);
  }
}

function showToast(text, duration = 2800) {
  els.toast.textContent = text;
  els.toast.classList.add('show');
  clearTimeout(state.timers.toast);
  state.timers.toast = setTimeout(() => els.toast.classList.remove('show'), duration);
}

function showBanner(kicker, text, sub, tone = '', duration = 2800) {
  els.bannerKicker.textContent = kicker || '';
  els.bannerText.textContent = text || '';
  els.bannerSub.textContent = sub || '';
  els.banner.className = `banner show ${tone}`.trim();
  clearTimeout(state.timers.banner);
  state.timers.banner = setTimeout(() => els.banner.classList.remove('show'), duration);
}

function showNotice(text, tone = '', color = null) {
  els.notice.textContent = text;
  els.notice.className = `notice show ${tone}`.trim();
  els.notice.style.color = color || '';
  clearTimeout(state.timers.notice);
  state.timers.notice = setTimeout(() => els.notice.classList.remove('show'), 1800);
}

function triggerHitmarker(kill) {
  const hm = els.hitmarker;
  hm.classList.remove('show', 'kill');
  void hm.offsetWidth;
  hm.classList.toggle('kill', !!kill);
  hm.classList.add('show');
  clearTimeout(state.timers.hit);
  state.timers.hit = setTimeout(() => hm.classList.remove('show'), 190);
}

// ---------------------------------------------------------------------------
// Sound
// ---------------------------------------------------------------------------
function updateSoundButtons() {
  const muted = state.profile.muted;
  const html = muted ? ICON_SOUND_OFF : ICON_SOUND_ON;
  els.menuSoundBtn.innerHTML = html;
  els.gameSoundBtn.innerHTML = html;
  els.menuSoundBtn.classList.toggle('muted', muted);
  els.gameSoundBtn.classList.toggle('muted', muted);
  const label = muted ? 'روشن کردن صدا' : 'خاموش کردن صدا';
  els.menuSoundBtn.setAttribute('aria-label', label);
  els.gameSoundBtn.setAttribute('aria-label', label);
}

function toggleSound() {
  state.profile = saveProfile({ muted: !state.profile.muted });
  state.audio.setMuted(state.profile.muted);
  if (!state.profile.muted) {
    state.audio.unlock();
    if (state.screen === 'game' && state.game && !state.game.over) state.audio.startAmbient();
  }
  updateSoundButtons();
}

// ---------------------------------------------------------------------------
// Leaderboard UI
// ---------------------------------------------------------------------------
function createGhostMenuRows(n = 5) {
  const frag = document.createDocumentFragment();
  for (let i = 0; i < n; i++) {
    const row = document.createElement('div');
    row.className = 'board-row board-ghost';
    row.innerHTML = '<span class="b-rank">—</span><div class="b-who"><span class="ghost-bar"></span><span class="ghost-bar short"></span></div><span class="b-kills"><span class="ghost-bar tiny"></span></span><span class="b-coins"><span class="ghost-bar tiny"></span></span><span class="b-score"><span class="ghost-bar short"></span></span>';
    frag.appendChild(row);
  }
  return frag;
}

function createSkeletonFull(n = 8) {
  const wrap = document.createElement('div');
  wrap.className = 'board-skeleton';
  for (let i = 0; i < n; i++) {
    const row = document.createElement('div');
    row.className = 'sk-row';
    row.innerHTML = '<span class="sk-bar"></span><span class="sk-bar"></span><span class="sk-bar"></span><span class="sk-bar"></span><span class="sk-bar"></span><span class="sk-bar"></span>';
    wrap.appendChild(row);
  }
  return wrap;
}

function createEmptyBoard(full) {
  const wrap = document.createElement('div');
  wrap.className = full ? 'board-empty-full' : 'board-empty';
  const icon = document.createElement('span');
  icon.className = 'be-icon';
  icon.innerHTML = TROPHY_SVG;
  const strong = document.createElement('strong');
  strong.textContent = state.board.offline ? 'هنوز رکوردی ثبت نشده' : 'هنوز قهرمانی ثبت نشده';
  const span = document.createElement('span');
  span.textContent = 'اولین نفر باش! وارد میدان شو و اولین رکورد فصل را ثبت کن.';
  wrap.append(icon, strong, span);
  return wrap;
}

function createBoardRow(entry, { full = false, highlight = false } = {}) {
  const row = document.createElement('div');
  row.className = `board-row${highlight ? ' me' : ''}`;
  const rank = document.createElement('span');
  rank.className = `b-rank${entry.rank <= 3 ? ` top${entry.rank}` : ''}`;
  rank.textContent = faNum(entry.rank);
  const who = document.createElement('div');
  who.className = 'b-who';
  const avatar = document.createElement('span');
  avatar.className = 'b-avatar';
  if (entry.avatar) {
    const img = document.createElement('img');
    img.src = entry.avatar;
    img.alt = '';
    avatar.appendChild(img);
  } else {
    avatar.textContent = Array.from(String(entry.name || 'م'))[0] || 'م';
  }
  who.appendChild(avatar);
  const strong = document.createElement('strong');
  strong.textContent = entry.name;
  who.appendChild(strong);
  if (full && highlight) {
    const tag = document.createElement('span');
    tag.className = 'you-tag';
    tag.textContent = 'تو';
    who.appendChild(tag);
  }
  const small = document.createElement('small');
  small.textContent = entry.result === 'win'
    ? 'فاتح میدان'
    : (full ? `رتبهٔ ${faNum(entry.placement)} از ${faNum(TOTAL_PLAYERS)}` : `رتبهٔ ${faNum(entry.placement)}`);
  who.appendChild(small);
  const kills = document.createElement('span');
  kills.className = 'b-kills';
  kills.textContent = faNum(entry.kills);
  const ks = document.createElement('small');
  ks.textContent = 'حذف';
  kills.appendChild(ks);
  const coins = document.createElement('span');
  coins.className = 'b-coins';
  coins.textContent = faNum(Math.max(0, Math.round(Number(entry.coins) || 0)), true);
  const cs = document.createElement('small');
  cs.textContent = 'سکه';
  coins.appendChild(cs);
  const score = document.createElement('span');
  score.className = 'b-score';
  score.textContent = faNum(entry.score, true);
  const ss = document.createElement('small');
  ss.textContent = 'امتیاز';
  score.appendChild(ss);
  row.append(rank, who, kills);
  if (full) {
    const result = document.createElement('div');
    result.className = 'b-result';
    const pill = document.createElement('span');
    pill.className = `res-pill ${entry.result === 'win' ? 'res-win' : 'res-out'}`;
    pill.textContent = entry.result === 'win' ? 'فاتح' : 'حذف';
    result.appendChild(pill);
    row.appendChild(result);
  }
  row.append(coins, score);
  if (!entry.isLocal) {
    row.classList.add('clickable');
    if (entry.playerId) row.dataset.playerId = entry.playerId;
    row.setAttribute('role', 'button');
    row.setAttribute('tabindex', '0');
    row.setAttribute('title', 'مشاهدهٔ پروفایل و درخواست دوستی');
    const open = () => openPlayerCard(entry, { full, highlight });
    row.addEventListener('click', open);
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
    });
  }
  return row;
}

// Player profile card opened from the leaderboard: shows stats and a friend request button.
function openPlayerCard(entry, opts = {}) {
  const body = els.playerCardBody;
  if (!body || !entry) return;
  const me = state.profile || getProfile();
  const isMe = !!entry.playerId && !!me.playerId && me.playerId === entry.playerId;
  const friend = entry.playerId ? ((state.friends && state.friends.list) || []).find((f) => f.id === entry.playerId) : null;
  const avatarHtml = entry.avatar
    ? `<img class="profile-avatar-img" src="${escHtml(entry.avatar)}" alt="" />`
    : `<span class="profile-avatar-initial">${escHtml(Array.from(String(entry.name || 'م'))[0] || 'م')}</span>`;
  let action = '';
  if (!entry.playerId) {
    action = '<span class="player-card-note">این بازیکن هنوز به حساب بازیکن وصل نیست؛ درخواست دوستی برایش فعال نیست.</span>';
  } else if (isMe) {
    action = '<span class="player-card-note">این پروفایل خودت است</span>';
  } else if (friend) {
    action = '<span class="player-card-note">در فهرست دوستانت است</span>';
  } else {
    action = '<button id="playerCardFriendBtn" class="btn btn-primary" type="button">درخواست دوستی</button>';
  }
  body.innerHTML = `
    <div class="profile-head">
      <div class="profile-avatar" aria-hidden="true">${avatarHtml}</div>
      <div class="profile-who">
        <strong>${escHtml(entry.name || 'مبارز')}</strong>
        <code class="player-id" dir="ltr">${escHtml(entry.playerId || 'بدون شناسه')}</code>
      </div>
    </div>
    <div class="profile-stats">
      <div class="profile-stat"><span>رتبه</span><strong>${entry.rank ? faNum(entry.rank) : '—'}</strong></div>
      <div class="profile-stat"><span>امتیاز</span><strong>${faNum(entry.score || 0, true)}</strong></div>
      <div class="profile-stat"><span>حذف</span><strong>${faNum(entry.kills || 0)}</strong></div>
      <div class="profile-stat"><span>سکه</span><strong>${faNum(Math.max(0, Math.round(Number(entry.coins) || 0)), true)}</strong></div>
      <div class="profile-stat"><span>جایگاه</span><strong>${entry.result === 'win' ? 'فاتح میدان' : `رتبهٔ ${faNum(entry.placement || 0)}`}</strong></div>
    </div>
    <div class="profile-actions player-card-actions">${action}</div>`;
  const friendBtn = document.getElementById('playerCardFriendBtn');
  if (friendBtn) {
    friendBtn.addEventListener('click', async () => {
      friendBtn.disabled = true;
      friendBtn.textContent = 'در حال ارسال…';
      try {
        state.profile = await ensurePlayer();
        renderAccount();
        const added = await addFriend(entry.playerId);
        if (!state.friends.list.some((f) => f.id === added.id)) state.friends.list.unshift(added);
        state.friends.error = null;
        renderFriends();
        showToast(`${added.name || entry.name} به دوستانت اضافه شد`);
        openPlayerCard(entry, opts);
      } catch (err) {
        friendBtn.disabled = false;
        friendBtn.textContent = 'درخواست دوستی';
        const code = err && err.code;
        if (code === 'friend_not_found') showToast('بازیکنی با این شناسه پیدا نشد');
        else if (code === 'cannot_add_self') showToast('نمی‌توانی خودت را اضافه کنی');
        else if (code === 'friend_limit') showToast('فهرست دوستانت پر است');
        else showToast('درخواست دوستی ناموفق بود؛ دوباره تلاش کن');
      }
    });
  }
  if (els.playerCardOverlay) els.playerCardOverlay.classList.remove('hidden');
}

function renderMenuBoard() {
  const b = state.board;
  const list = els.menuBoardList;
  list.replaceChildren();
  if (b.loading) {
    list.appendChild(createGhostMenuRows(5));
  } else if (!b.entries.length) {
    list.appendChild(createEmptyBoard(false));
  } else {
    b.entries.slice(0, 5).forEach((e) => list.appendChild(createBoardRow(e, { full: false })));
  }
  if (b.loading) {
    els.boardStatus.innerHTML = '<i class="live-dot"></i> در حال اتصال…';
  } else if (b.offline) {
    els.boardStatus.innerHTML = '<span class="offline">حالت آفلاین • رکوردهای محلی</span>';
  } else {
    els.boardStatus.innerHTML = '<i class="live-dot"></i> لیدربورد جهانی متصل است';
  }
  els.boardTotal.textContent = b.total > 0 ? `${faNum(b.total)} بازیکن` : '';
}

function renderFullBoard() {
  document.querySelectorAll('.board-period').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.period === (state.board.period || 'daily'));
  });
  const b = state.board;
  const list = els.boardFullList;
  list.replaceChildren();
  if (b.loading) {
    list.appendChild(createSkeletonFull(8));
    els.boardOverlayStatus.textContent = 'در حال بارگذاری…';
    return;
  }
  if (!b.entries.length) {
    list.appendChild(createEmptyBoard(true));
  } else {
    let highlighted = false;
    for (const e of b.entries) {
      const isMe = !highlighted && e.name === state.profile.name;
      if (isMe) highlighted = true;
      list.appendChild(createBoardRow(e, { full: true, highlight: isMe }));
    }
  }
  if (b.offline) {
    els.boardOverlayStatus.innerHTML = '<span class="offline">حالت آفلاین • نمایش رکوردهای ذخیره‌شده روی این دستگاه</span>';
  } else {
    els.boardOverlayStatus.textContent = `لیدربورد جهانی • ${faNum(b.total)} بازیکن`;
  }
}

let boardRetryTimer = 0;

async function refreshLeaderboard(force = false, period = state.board.period || 'daily') {
  const b = state.board;
  if (b.loading) return;
  if (!force && b.period === period && b.updatedAt && Date.now() - b.updatedAt < 12000) return;
  b.loading = true;
  b.period = period;
  if (boardRetryTimer) { clearTimeout(boardRetryTimer); boardRetryTimer = 0; }
  renderMenuBoard();
  if (state.overlay === 'leaderboard') renderFullBoard();
  let res;
  try {
    res = await fetchLeaderboard(period);
  } catch (err) {
    res = { entries: [], total: 0, offline: true };
  }
  if (res.offline && (!res.entries || !res.entries.length) && state.board && state.board.entries && state.board.entries.length) {
    res = { ...res, entries: state.board.entries, total: state.board.total || res.total };
  }
  state.board = { ...res, loading: false, updatedAt: Date.now(), period: res.period || period };
  renderMenuBoard();
  if (state.overlay === 'leaderboard') renderFullBoard();
  // While offline, try again in the background so the board comes back on its own.
  if (res.offline) {
    boardRetryTimer = setTimeout(() => {
      boardRetryTimer = 0;
      if (state.board.offline) refreshLeaderboard(true, state.board.period || period);
    }, 4000);
  }
}

// ---------------------------------------------------------------------------
// Account, player ID and friends
// ---------------------------------------------------------------------------
function escHtml(raw) {
  return String(raw == null ? '' : raw)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function renderAccount() {
  const p = state.profile || getProfile();
  const isGoogle = p.authType === 'google';
  if (els.accountKind) els.accountKind.textContent = isGoogle ? 'حساب گوگل' : 'کاربر مهمان';
  if (els.accountName) els.accountName.textContent = p.name || 'مبارز';
  if (els.playerIdText) els.playerIdText.textContent = p.playerId || '…';
  if (els.accountCoins) els.accountCoins.textContent = faNum(p.coins || 0);
  const lvl = p.level || levelFromXp(p.xp || 0);
  if (els.accountLevel) els.accountLevel.textContent = `لول ${faNum(lvl)}`;
  const curXp = p.xp || 0;
  const nextXp = xpForLevel(lvl + 1);
  const prevXp = xpForLevel(lvl);
  const pct = lvl >= 100 ? 100 : Math.max(0, Math.min(100, ((curXp - prevXp) / Math.max(1, nextXp - prevXp)) * 100));
  if (els.accountXpBar) els.accountXpBar.style.width = `${pct}%`;
  if (els.accountXpText) els.accountXpText.textContent = lvl >= 100 ? 'Max' : `${faNum(curXp - prevXp)} / ${faNum(nextXp - prevXp)} XP`;
  if (els.friendsMyId) els.friendsMyId.textContent = p.playerId || '…';
  if (els.coinEventBtn) els.coinEventBtn.style.display = '';
  updateCoinEventStatus();
  if (els.accountPanel) els.accountPanel.classList.toggle('google', isGoogle);
  const hasId = !!p.playerId;
  if (els.copyPlayerIdBtn) els.copyPlayerIdBtn.disabled = !hasId;
  if (els.friendsCopyIdBtn) els.friendsCopyIdBtn.disabled = !hasId;
}

function renderFriends() {
  if (!els.friendsList) return;
  const f = state.friends;
  if (f.loading && !f.list.length) {
    els.friendsStatus.textContent = 'در حال بارگذاری…';
    els.friendsList.innerHTML = '';
    return;
  }
  if (!f.list.length) {
    els.friendsStatus.innerHTML = f.error
      ? `<span class="offline">${escHtml(f.error)}</span>`
      : 'هنوز دوستی نداری';
    els.friendsList.innerHTML = '<div class="friends-empty">شناسهٔ دوستت را (مثل Z99-AB12CD) بالا وارد کن تا به فهرست اضافه شود.</div>';
    return;
  }
  els.friendsStatus.innerHTML = `<i class="live-dot"></i> ${faNum(f.list.length)} دوست`;
  els.friendsList.innerHTML = f.list.map((fr) => {
    const initial = Array.from(String(fr.name || 'م'))[0] || 'م';
    return `
      <div class="friend-row" data-friend-id="${escHtml(fr.id)}">
        <span class="friend-avatar" aria-hidden="true">${escHtml(initial)}</span>
        <div class="friend-info">
          <strong>${escHtml(fr.name || 'مبارز')}</strong>
          <code dir="ltr">${escHtml(fr.id)}</code>
        </div>
        <span class="friend-score">${faNum(Math.round(fr.bestScore || 0))}<small>امتیاز</small></span>
        <button class="btn btn-small btn-ghost friend-remove" type="button" data-friend-id="${escHtml(fr.id)}">حذف</button>
        <div class="friend-actions">
          <button class="btn btn-small btn-primary friend-duel" type="button" data-friend-id="${escHtml(fr.id)}">ساخت دوئل</button>
        </div>
      </div>`;
  }).join('');
}

function duelOpponent(d, meId) {
  const isChallenger = d.challengerId === meId;
  return {
    isChallenger,
    name: isChallenger ? d.opponentName : d.challengerName,
    id: isChallenger ? d.opponentId : d.challengerId,
    myScore: isChallenger ? d.challengerScore : d.opponentScore,
    theirScore: isChallenger ? d.opponentScore : d.challengerScore,
    theirLiveAt: Number(isChallenger ? d.opponentLiveAt : d.challengerLiveAt) || 0,
    theirLiveScore: Number(isChallenger ? d.opponentLiveScore : d.challengerLiveScore) || 0,
    theirX: isChallenger ? d.opponentX : d.challengerX,
    theirY: isChallenger ? d.opponentY : d.challengerY,
  };
}

function renderDuels() {
  if (!els.duelsList) return;
  const meId = (state.profile && state.profile.playerId) || '';
  const list = (state.duels && state.duels.list) || [];
  if (els.duelsStatus) {
    els.duelsStatus.innerHTML = state.duels.error
      ? `<span class="offline">${escHtml(state.duels.error)}</span>`
      : (list.length ? `${faNum(list.length)} دوئل` : '');
  }
  const emptyHtml = '<div class="duels-empty">هنوز دوئلی نداری. روی دوستت بزن و «ساخت دوئل» را انتخاب کن.</div>';
  if (!list.length) {
    els.duelsList.innerHTML = emptyHtml;
    return;
  }
  els.duelsList.innerHTML = list.slice(0, 12).map((d) => {
    if (meId && d.opponentId !== meId && d.challengerId !== meId) return '';
    const o = duelOpponent(d, meId);
    let line = '';
    let action = '';
    if (d.status === 'pending') {
      if (!o.isChallenger) {
        line = `<strong>${escHtml(o.name)}</strong> تو را به دوئل دعوت کرده`;
        action = `<button class="btn btn-small btn-primary duel-accept" type="button" data-duel-id="${escHtml(d.id)}">قبول و شروع دوئل</button>`;
      } else {
        line = `دعوت دوئل برای <strong>${escHtml(o.name)}</strong> فرستاده شد • در انتظار قبول او`;
      }
    } else if (d.status === 'active') {
      if (o.myScore == null) {
        const online = o.theirLiveAt && Date.now() - o.theirLiveAt < 8000;
        line = `دوئل با <strong>${escHtml(o.name)}</strong>${online ? ' • دوستت الان در دوئل است، هم‌زمان بازی کن!' : ' • نوبت توست'}`;
        action = `<button class="btn btn-small btn-primary duel-play" type="button" data-duel-id="${escHtml(d.id)}">${online ? 'بازی هم‌زمان' : 'شروع دوئل'}</button>`;
      } else {
        line = `امتیاز تو ثبت شد: ${faNum(o.myScore)} • منتظر امتیاز <strong>${escHtml(o.name)}</strong>`;
      }
    } else if (d.status === 'finished') {
      const mine = o.myScore == null ? 0 : o.myScore;
      const theirs = o.theirScore == null ? 0 : o.theirScore;
      const verdict = mine > theirs ? 'بردی!' : mine < theirs ? 'باختی' : 'مساوی';
      line = `<strong>${verdict}</strong> • تو ${faNum(mine)} — ${escHtml(o.name)} ${faNum(theirs)}`;
    }
    if (!line) return '';
    return `<div class="duel-row${d.status === 'finished' ? ' done' : ''}"><div class="duel-info">${line}</div>${action}</div>`;
  }).join('') || emptyHtml;
}

async function refreshDuels() {
  if (!els.duelsList) return;
  state.duels.loading = true;
  try {
    state.profile = await ensurePlayer();
    state.duels.list = await fetchDuels();
    state.duels.error = null;
  } catch (err) {
    state.duels.error = 'فهرست دوئل‌ها در دسترس نیست';
  } finally {
    state.duels.loading = false;
    renderDuels();
  }
}

async function playDuel(id) {
  const duel = (state.duels.list || []).find((d) => d.id === id);
  if (!duel) return;
  try {
    state.profile = await ensurePlayer();
    renderAccount();
    let accepted = duel;
    if (duel.status === 'pending') accepted = await acceptDuel(duel.id);
    const o = duelOpponent(accepted, state.profile.playerId);
    if (o.myScore != null) {
      showToast('امتیاز تو در این دوئل ثبت شده؛ منتظر دوستت باش');
      refreshDuels();
      return;
    }
    state.duel = {
      id: accepted.id, seed: Number(accepted.seed) || 0, opponentName: o.name, opponentId: o.id,
      isCaller: accepted.challengerId === state.profile.playerId,
      opponent: null, myLiveScore: 0, opponentScore: null, myFinalScore: null, syncTimer: null, pollTimer: null,
    };
    state.voice = null;
    closeOverlay();
    startGame();
  } catch (err) {
    const code = err && err.code;
    if (code === 'duel_not_found') showToast('این دوئل پیدا نشد');
    else if (code === 'not_opponent') showToast('فقط بازیکن دعوت‌شده می‌تواند قبول کند');
    else if (code === 'unauthorized') showToast('اول با دکمهٔ «ورود مهمان» وارد حساب شو');
    else showToast('شروع دوئل ناموفق بود؛ دوباره تلاش کن');
    refreshDuels();
  }
}

function stopDuelLive() {
  if (state.voice) { try { state.voice.stop(true); } catch (err) {} state.voice = null; }
  updateMicBtn('off');
  const d = state.duel;
  if (!d) return;
  if (d.syncTimer) clearInterval(d.syncTimer);
  if (d.pollTimer) clearInterval(d.pollTimer);
  d.syncTimer = null;
  d.pollTimer = null;
}

function startDuelLive(duelCtx) {
  const meId = (state.profile && state.profile.playerId) || '';
  const send = async () => {
    const g = state.game;
    if (!g || !state.duel || state.duel !== duelCtx) return;
    const p = g.player;
    const liveScore = computeScore({
      kills: p.stats.kills,
      placement: g.aliveCount,
      damage: Math.round(p.stats.damage),
      survived: Math.round(g.time),
    });
    duelCtx.myLiveScore = liveScore;
    try {
      await sendDuelLive(duelCtx.id, { x: p.x, y: p.y, alive: p.alive ? 1 : 0, score: liveScore });
    } catch (err) { /* try again on the next tick */ }
  };
  const poll = async () => {
    if (!state.duel || state.duel !== duelCtx) return;
    try {
      const d = await fetchDuelLive(duelCtx.id);
      if (!state.duel || state.duel !== duelCtx) return;
      const isC = d.challengerId === meId;
      const at = Number(isC ? d.opponentLiveAt : d.challengerLiveAt) || 0;
      const ox = isC ? d.opponentX : d.challengerX;
      const oy = isC ? d.opponentY : d.challengerY;
      duelCtx.opponent = {
        name: isC ? d.opponentName : d.challengerName,
        x: ox, y: oy,
        alive: !!(isC ? d.opponentAlive : d.challengerAlive),
        at,
        score: Number(isC ? d.opponentLiveScore : d.challengerLiveScore) || 0,
      };
      duelCtx.opponentScore = isC ? d.opponentScore : d.challengerScore;
      duelCtx.myFinalScore = isC ? d.challengerScore : d.opponentScore;
      const g = state.game;
      if (g && at && ox != null && oy != null && Date.now() - at < 8000) {
        g.opponentGhost = {
          x: Number(ox), y: Number(oy), alive: duelCtx.opponent.alive, at,
          name: duelCtx.opponentName, score: duelCtx.opponent.score,
        };
      } else if (g) {
        g.opponentGhost = null;
      }
    } catch (err) { /* keep the last known position */ }
  };
  stopDuelLive();
  send();
  poll();
  duelCtx.syncTimer = setInterval(send, 900);
  duelCtx.pollTimer = setInterval(poll, 900);
}

function updateMicBtn(mode) {
  const btn = els.duelMicBtn;
  if (!btn) return;
  if (!state.duel) { btn.classList.add('hidden'); return; }
  btn.classList.remove('hidden');
  const labels = {
    requesting: 'در حال اتصال…', connecting: 'در حال اتصال…', connected: 'صحبت روشن — قطع',
    denied: 'دسترسی میکروفون داده نشد', unsupported: 'میکروفون پشتیبانی نمی‌شود',
    failed: 'اتصال صدا برقرار نشد', ended: 'صحبت', off: 'صحبت',
  };
  const label = labels[mode] || labels.off;
  if (els.duelMicLabel) els.duelMicLabel.textContent = label;
  else btn.textContent = label;
  btn.dataset.mode = mode || 'off';
  btn.setAttribute('aria-pressed', mode === 'connected' ? 'true' : 'false');
  btn.classList.toggle('is-live', mode === 'connected' || mode === 'connecting' || mode === 'requesting');
  btn.classList.toggle('is-error', mode === 'denied' || mode === 'unsupported' || mode === 'failed');
}

async function toggleDuelVoice() {
  const d = state.duel;
  if (!d) return;
  if (state.voice) {
    const mode = (els.duelMicBtn && els.duelMicBtn.dataset.mode) || '';
    const live = mode === 'connecting' || mode === 'requesting' || mode === 'connected';
    try { state.voice.stop(live); } catch (err) {}
    state.voice = null;
    updateMicBtn('off');
    if (live) return;
  }
  const voice = new DuelVoice(d.id, !!d.isCaller, (s) => updateMicBtn(s));
  state.voice = voice;
  await voice.start();
  if (state.voice !== voice) { try { voice.stop(true); } catch (err) {} }
}

function updateDuelHud(g) {
  const el = els.duelBar;
  if (!el) return;
  const d = state.duel;
  if (!d) {
    if (!el.classList.contains('hidden')) {
      el.classList.add('hidden');
      el.dataset.key = '';
    }
    updateMicBtn('off');
    return;
  }
  updateMicBtn((state.voice && els.duelMicBtn && els.duelMicBtn.dataset.mode) || 'off');
  const opp = d.opponent;
  const fresh = opp && opp.at && Date.now() - opp.at < 8000;
  const myLive = computeScore({
    kills: g.player.stats.kills, placement: g.aliveCount,
    damage: Math.round(g.player.stats.damage), survived: Math.round(g.time),
  });
  const my = d.myFinalScore != null ? d.myFinalScore : myLive;
  let their = null;
  if (fresh) their = opp.score;
  else if (d.opponentScore != null) their = d.opponentScore;
  const key = `${d.id}|${my}|${their}|${fresh ? 1 : 0}|${d.opponentName}|${fresh && opp.alive ? 1 : 0}`;
  el.classList.remove('hidden');
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.innerHTML = `
    <span class="duel-bar-title">دوئل با ${escHtml(d.opponentName || 'دوست')}</span>
    <span class="duel-bar-score">تو <b>${faNum(my)}</b> — ${escHtml(d.opponentName || 'دوست')} <b>${their == null ? '—' : faNum(their)}</b></span>
    <span class="duel-bar-status">${fresh ? `<i class="live-dot"></i>${opp.alive ? 'دوستت در جزیره است' : 'دوستت حذف شد'}` : 'دوستت هنوز وارد نشده'}</span>`;
}

async function refreshFriends() {
  state.friends.loading = true;
  state.friends.error = null;
  renderFriends();
  try {
    state.profile = await ensurePlayer();
    renderAccount();
    state.friends.list = await fetchFriends();
    state.friends.error = null;
    try {
      state.duels.list = await fetchDuels();
      state.duels.error = null;
    } catch (err2) {
      state.duels.error = 'فهرست دوئل‌ها در دسترس نیست';
    }
  } catch (err) {
    state.friends.error = 'اتصال به سرور برقرار نشد؛ دوستان فعلاً در دسترس نیستند';
  } finally {
    state.friends.loading = false;
    renderFriends();
    renderDuels();
  }
}

function openFriends() {
  hideAllOverlays();
  state.overlay = 'friends';
  resetInputs();
  els.friendsOverlay.classList.remove('hidden');
  renderAccount();
  renderFriends();
  renderDuels();
  refreshFriends();
  if (state.duelsTimer) clearInterval(state.duelsTimer);
  state.duelsTimer = setInterval(() => {
    if (state.overlay === 'friends' && state.screen === 'menu') refreshDuels();
    else if (state.overlay !== 'friends') { clearInterval(state.duelsTimer); state.duelsTimer = null; }
  }, 3500);
}

function renderProfile() {
  if (!els.profileBody) return;
  const p = state.profile || getProfile();
  const isGoogle = p.authType === 'google';
  let rank = null;
  const entries = (state.board && state.board.entries) || [];
  const me = entries.find((e) => e.name === (p.name || ''));
  if (me) rank = me.rank;
  const friendsCount = (state.friends && Array.isArray(state.friends.list)) ? state.friends.list.length : 0;
  const duelsCount = (state.duels && Array.isArray(state.duels.list)) ? state.duels.list.length : 0;
  const equipped = p.equippedSkin ? ((getSkin(p.equippedSkin) && getSkin(p.equippedSkin).name) || p.equippedSkin) : 'پیش‌فرض';
  const ownedCount = Array.isArray(p.ownedSkins) ? p.ownedSkins.length : 0;
  const winRate = p.matches ? Math.round((p.wins || 0) / p.matches * 100) : 0;
  const avatarHtml = p.avatar
    ? `<img class="profile-avatar-img" src="${escHtml(p.avatar)}" alt="" />`
    : `<span class="profile-avatar-initial">${escHtml(Array.from(String(p.name || 'م'))[0] || 'م')}</span>`;
  els.profileBody.innerHTML = `
    <div class="profile-head">
      <label class="profile-avatar-wrap" for="profileAvatarInput" title="تغییر عکس پروفایل">
        <div class="profile-avatar" aria-hidden="true">${avatarHtml}</div>
        <span class="profile-avatar-edit">📷</span>
      </label>
      <input id="profileAvatarInput" type="file" accept="image/*" class="profile-avatar-file" />
      <div class="profile-who">
        <strong>${escHtml(p.name || 'مبارز')}</strong>
        <span class="account-kind">${isGoogle ? 'حساب گوگل' : 'کاربر مهمان'}</span>
        <code class="player-id" dir="ltr">${escHtml(p.playerId || '…')}</code>
      </div>
    </div>
    <div class="profile-stats">
      <div class="profile-stat"><span>سکه</span><strong>${faNum(p.coins || 0)}</strong></div>
      <div class="profile-stat"><span>بهترین امتیاز</span><strong>${faNum(p.bestScore || 0)}</strong></div>
      <div class="profile-stat"><span>نبردها</span><strong>${faNum(p.matches || 0)}</strong></div>
      <div class="profile-stat"><span>بردها</span><strong>${faNum(p.wins || 0)}</strong></div>
      <div class="profile-stat"><span>درصد برد</span><strong>${faNum(winRate)}٪</strong></div>
      <div class="profile-stat"><span>حذف‌ها</span><strong>${faNum(p.kills || 0)}</strong></div>
      <div class="profile-stat"><span>بستهٔ تدارکات</span><strong>${faNum(p.crates || 0)}</strong></div>
      <div class="profile-stat"><span>رتبهٔ جهانی</span><strong>${rank ? faNum(rank) : '—'}</strong></div>
      <div class="profile-stat"><span>دوستان</span><strong>${faNum(friendsCount)}</strong></div>
      <div class="profile-stat"><span>دوئل‌ها</span><strong>${faNum(duelsCount)}</strong></div>
      <div class="profile-stat"><span>اسکین‌های در اختیار</span><strong>${faNum(ownedCount)}</strong></div>
      <div class="profile-stat"><span>اسکین فعال</span><strong>${escHtml(equipped)}</strong></div>
    </div>
    <div class="profile-actions">
      <button id="profileCopyIdBtn" class="btn btn-small btn-ghost" type="button">کپی شناسه</button>
      <button id="profileAvatarBtn" class="btn btn-small btn-ghost" type="button">آپلود عکس</button>
    </div>
    <div class="profile-online">
      <h3>بازیکنان آنلاین</h3>
      <div id="profileOnlineList" class="friends-list" aria-live="polite"></div>
    </div>`;
  const btn = document.getElementById('profileCopyIdBtn');
  if (btn) btn.addEventListener('click', copyPlayerId);
  const avatarInput = document.getElementById('profileAvatarInput');
  const avatarBtn = document.getElementById('profileAvatarBtn');
  if (avatarBtn && avatarInput) {
    avatarBtn.addEventListener('click', () => avatarInput.click());
    avatarInput.addEventListener('change', async () => {
      const file = avatarInput.files && avatarInput.files[0];
      if (!file) return;
      try {
        const dataUrl = await resizeImageFile(file, 128);
        await uploadAvatar(dataUrl);
        state.profile = { ...(state.profile || getProfile()), avatar: dataUrl };
        saveProfile({ avatar: dataUrl });
        renderProfile();
        renderAccount();
        showToast('عکس پروفایل آپلود شد');
      } catch (err) {
        showToast('آپلود عکس انجام نشد');
      } finally {
        avatarInput.value = '';
      }
    });
  }
  renderOnlinePlayers();
}

async function renderOnlinePlayers() {
  const list = document.getElementById('profileOnlineList');
  if (!list) return;
  const players = state.onlinePlayers || [];
  if (!players.length) {
    list.innerHTML = '<div class="friends-empty">کسی آنلاین نیست</div>';
    return;
  }
  list.innerHTML = players.map((pl) => {
    const avatar = pl.avatar
      ? `<img class="online-avatar-img" src="${escHtml(pl.avatar)}" alt="" />`
      : `<span class="online-avatar-initial">${escHtml(Array.from(String(pl.name || 'م'))[0] || 'م')}</span>`;
    return `
      <div class="online-row">
        <span class="online-avatar">${avatar}</span>
        <div class="friend-info">
          <strong>${escHtml(pl.name || 'مبارز')}</strong>
          <code dir="ltr">${escHtml(pl.id)}</code>
        </div>
        <span class="friend-score">${faNum(Math.round(pl.bestScore || 0))}<small>امتیاز</small></span>
      </div>`;
  }).join('');
}

function resizeImageFile(file, size) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read failed'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('image failed'));
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          const scale = Math.max(size / img.width, size / img.height);
          const w = img.width * scale;
          const h = img.height * scale;
          const x = (size - w) / 2;
          const y = (size - h) / 2;
          ctx.drawImage(img, x, y, w, h);
          resolve(canvas.toDataURL('image/jpeg', 0.78));
        } catch (err) {
          reject(err);
        }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function openProfile() {
  if (state.duelsTimer) { clearInterval(state.duelsTimer); state.duelsTimer = null; }
  hideAllOverlays();
  state.overlay = 'profile';
  resetInputs();
  if (els.profileOverlay) els.profileOverlay.classList.remove('hidden');
  renderProfile();
  try {
    state.profile = await ensurePlayer();
    renderAccount();
    renderProfile();
    try { state.friends.list = await fetchFriends(); } catch (err) { /* ignore */ }
    try { state.duels.list = await fetchDuels(); } catch (err) { /* ignore */ }
    if (!state.board.entries.length || Date.now() - state.board.updatedAt > 12000) {
      await refreshLeaderboard(true);
    }
    try { state.onlinePlayers = await fetchOnlinePlayers(); } catch (err) { state.onlinePlayers = []; }
    pingPlayer();
    renderProfile();
  } catch (err) { /* ignore */ }
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function openChat() {
  hideAllOverlays();
  state.overlay = 'chat';
  resetInputs();
  if (els.chatOverlay) els.chatOverlay.classList.remove('hidden');
  renderChat([]);
  try {
    state.profile = state.profile || await ensurePlayer();
  } catch (err) { /* ignore */ }
  await refreshChat();
  if (state.chatTimer) clearInterval(state.chatTimer);
  state.chatTimer = setInterval(refreshChat, 5000);
}

async function refreshChat() {
  try {
    const msgs = await fetchChatMessages(state.chatSince || 0);
    if (msgs.length) {
      state.chatSince = Math.max(state.chatSince || 0, ...msgs.map(m => m.created_at || 0));
      state.chatMessages = (state.chatMessages || []).concat(msgs).slice(-100);
      renderChat(state.chatMessages);
    }
  } catch (err) { /* ignore */ }
}

function renderChat(messages) {
  if (!els.chatMessages) return;
  const list = messages || state.chatMessages || [];
  els.chatMessages.innerHTML = list.map(m => `<div style="margin:4px 0;"><b>${escapeHtml(m.player_name || 'مبارز')}</b>: ${escapeHtml(m.text || '')}</div>`).join('');
  els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
}

async function closeChat() {
  if (state.chatTimer) { clearInterval(state.chatTimer); state.chatTimer = null; }
  if (els.chatOverlay) els.chatOverlay.classList.add('hidden');
  state.overlay = null;
}

function openSupport() {
  showToast('برای این که با پشتیبانی زون۹۹ صحبت کنید باید در روبیکا سرچ کنید @Zone99m', 6000);
}

async function copyPlayerId() {
  const id = state.profile && state.profile.playerId;
  if (!id) return;
  let ok = false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(id);
      ok = true;
    }
  } catch (err) { ok = false; }
  if (!ok) {
    try {
      const ta = document.createElement('textarea');
      ta.value = id;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      ok = document.execCommand('copy');
      ta.remove();
    } catch (err) { ok = false; }
  }
  showToast(ok ? `شناسه کپی شد: ${id}` : `شناسهٔ تو: ${id}`);
}

async function handleGuestLoginClick() {
  els.guestLoginBtn.disabled = true;
  try {
    state.profile = await loginAsGuest(state.profile.name);
    els.playerNameInput.value = state.profile.name;
    updateNameCount();
    renderAccount();
    if (state.overlay === 'friends') refreshFriends();
    showToast(`به‌عنوان مهمان وارد شدی • شناسه: ${state.profile.playerId}`);
  } finally {
    els.guestLoginBtn.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Overlays
// ---------------------------------------------------------------------------
function hideAllOverlays() {
  els.pauseOverlay.classList.add('hidden');
  els.leaderboardOverlay.classList.add('hidden');
  els.mapOverlay.classList.add('hidden');
  els.guideOverlay.classList.add('hidden');
  els.missionsOverlay.classList.add('hidden');
  els.friendsOverlay.classList.add('hidden');
  if (els.profileOverlay) els.profileOverlay.classList.add('hidden');
  if (els.playerCardOverlay) els.playerCardOverlay.classList.add('hidden');
  if (els.shopOverlay) els.shopOverlay.classList.add('hidden');
  if (els.chatOverlay) els.chatOverlay.classList.add('hidden');
  if (els.coinEventOverlay) els.coinEventOverlay.classList.add('hidden');
  els.leaderboardOverlay.style.zIndex = '';
}

// ---------------------------------------------------------------------------
// Game modes + daily missions UI
// ---------------------------------------------------------------------------
function selectMode(id, { silent = false } = {}) {
  const next = GAME_MODES[id] ? id : 'classic';
  state.selectedMode = next;
  if (state.profile) state.profile = saveProfile({ mode: next });
  document.querySelectorAll('.mode-btn').forEach((btn) => {
    const on = btn.dataset.mode === next;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  if (els.modeDesc) els.modeDesc.textContent = GAME_MODES[next].desc;
  if (!silent && state.audio) { state.audio.unlock(); state.audio.play('click', { volume: 0.6 }); }
}

function renderModePicker() {
  if (!els.modePicker) return;
  els.modePicker.innerHTML = GAME_MODE_IDS.map((id) => {
    const m = GAME_MODES[id];
    return `<button class="mode-btn" type="button" role="radio" aria-checked="false" data-mode="${id}" style="--mode-color:${m.color}"><strong>${m.name}</strong><small>${m.tag}</small></button>`;
  }).join('');
  els.modePicker.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => selectMode(btn.dataset.mode));
  });
  selectMode(state.selectedMode, { silent: true });
}

function renderViewToggle() {
  if (!els.viewToggle) return;
  els.viewToggle.querySelectorAll('.view-btn').forEach((btn) => {
    const on = (btn.dataset.view === '3d') === !!state.view3d;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-checked', on ? 'true' : 'false');
  });
}

function selectView(view) {
  const next = view === '3d';
  if (next && !state.renderer3d) {
    showToast('مرورگر تو از نمای سه‌بعدی پشتیبانی نمی‌کند.');
    return;
  }
  state.view3d = next;
  if (state.profile) state.profile = saveProfile({ view3d: next });
  renderViewToggle();
  if (state.audio) { state.audio.unlock(); state.audio.play('click', { volume: 0.6 }); }
}

function missionRow(m) {
  const item = document.createElement('div');
  item.className = `mission-item${m.completed ? ' done' : ''}${m.claimed ? ' claimed' : ''}`;
  const top = document.createElement('div');
  top.className = 'mission-top';
  const title = document.createElement('span');
  title.className = 'mission-title';
  title.textContent = m.title;
  const reward = document.createElement('span');
  reward.className = 'mission-reward';
  reward.textContent = `جایزه: ${faNum(m.reward)} بسته`;
  top.append(title, reward);
  const bottom = document.createElement('div');
  bottom.className = 'mission-bottom';
  const bar = document.createElement('div');
  bar.className = 'mission-bar';
  const fill = document.createElement('i');
  fill.style.transform = `scaleX(${clamp(m.progress / m.target, 0, 1).toFixed(3)})`;
  bar.appendChild(fill);
  const prog = document.createElement('span');
  prog.className = 'mission-progress';
  prog.textContent = `${faNum(m.progress)} / ${faNum(m.target)} ${m.unit}`;
  bottom.append(bar, prog);
  if (m.claimed) {
    const done = document.createElement('span');
    done.className = 'mission-claimed';
    done.textContent = 'دریافت شد';
    bottom.appendChild(done);
  } else if (m.completed) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mission-claim';
    btn.dataset.mission = m.id;
    btn.textContent = 'دریافت جایزه';
    bottom.appendChild(btn);
  }
  item.append(top, bottom);
  return item;
}

function renderMissions() {
  const missions = getDailyMissions();
  const crates = state.profile ? (state.profile.crates || 0) : 0;
  if (els.missionCrates) els.missionCrates.textContent = `بسته: ${faNum(crates)}`;
  if (els.missionCratesOverlay) els.missionCratesOverlay.textContent = `بستهٔ تدارکات: ${faNum(crates)}`;
  for (const el of [els.missionsList, els.missionsOverlayList]) {
    if (!el) continue;
    el.replaceChildren(...missions.map(missionRow));
  }
}

function claimMissionById(id) {
  const reward = claimMission(id);
  if (!reward) return;
  state.profile = saveProfile({ crates: (state.profile.crates || 0) + reward });
  state.audio.unlock();
  state.audio.play('pickup', { volume: 0.7 });
  showToast(`جایزه گرفتی: ${faNum(reward)} بستهٔ تدارکات`);
  renderMissions();
}

function openMissions() {
  hideAllOverlays();
  state.overlay = 'missions';
  resetInputs();
  renderMissions();
  els.missionsOverlay.classList.remove('hidden');
}

function renderShop() {
  const profile = state.profile || getProfile();
  if (els.shopCoins) els.shopCoins.textContent = faNum(profile.coins || 0);
  if (!els.shopList) return;
  els.shopList.replaceChildren();
  for (const skin of SKINS) {
    const owned = isOwned(profile, skin.id);
    const equipped = profile.equippedSkin === skin.id;
    const card = document.createElement('div');
    card.className = 'shop-skin' + (equipped ? ' equipped' : '') + (owned ? ' owned' : '');
    const preview = document.createElement('div');
    preview.className = 'shop-skin-preview';
    preview.style.setProperty('--skin-accent', skin.accent);
    const info = document.createElement('div');
    info.className = 'shop-skin-info';
    const name = document.createElement('strong');
    name.textContent = skin.name;
    const desc = document.createElement('span');
    desc.textContent = skin.desc;
    info.append(name, desc);
    const price = document.createElement('div');
    price.className = 'shop-skin-price';
    price.textContent = owned ? (equipped ? 'تجهیز شده' : 'در اختیار') : `${faNum(skin.price)} سکه`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-small ' + (owned ? 'btn-ghost' : 'btn-primary');
    btn.dataset.skin = skin.id;
    btn.textContent = owned ? (equipped ? 'تجهیز' : 'تجهیز') : 'خرید';
    if (!owned && (profile.coins || 0) < skin.price) btn.disabled = true;
    card.append(preview, info, price, btn);
    els.shopList.appendChild(card);
  }
}

function buySkin(id) {
  const skin = getSkin(id);
  if (!skin) return;
  const profile = state.profile || getProfile();
  if (isOwned(profile, id)) {
    state.profile = saveProfile({ equippedSkin: id });
    state.audio.unlock();
    state.audio.play('pickup', { volume: 0.7 });
    showToast(`اسکین ${skin.name} تجهیز شد`);
    renderShop();
    return;
  }
  if ((profile.coins || 0) < skin.price) {
    showToast('سکه کافی نیست');
    return;
  }
  state.profile = saveProfile({
    coins: (profile.coins || 0) - skin.price,
    ownedSkins: [...(profile.ownedSkins || []), id],
    equippedSkin: id,
  });
  state.audio.unlock();
  state.audio.play('pickup', { volume: 0.8 });
  showToast(`اسکین ${skin.name} خریداری و تجهیز شد`);
  renderShop();
  renderAccount();
}

function openShop() {
  hideAllOverlays();
  state.overlay = 'shop';
  resetInputs();
  renderShop();
  if (els.shopOverlay) els.shopOverlay.classList.remove('hidden');
}

function resetJoystickVisuals() {
  if (els.joyMoveKnob) els.joyMoveKnob.style.transform = 'translate(0px, 0px)';
  if (els.joyAimKnob) els.joyAimKnob.style.transform = 'translate(0px, 0px)';
}

function resetInputs() {
  const inp = state.input;
  inp.keys.clear();
  inp.mouseDown = false;
  inp.rightDown = false;
  inp.firePressed = false;
  inp.touchFire = false;
  inp.touchAds = false;
  inp.moveVec.x = 0; inp.moveVec.y = 0;
  inp.aimVec.x = 0; inp.aimVec.y = 0; inp.aimVec.active = false;
  resetJoystickVisuals();
  els.touchFire.classList.remove('pressed');
  els.touchAds.classList.remove('active');
}

function closeOverlay() {
  if (state.duelsTimer) { clearInterval(state.duelsTimer); state.duelsTimer = null; }
  if (state.chatTimer) { clearInterval(state.chatTimer); state.chatTimer = null; }
  hideAllOverlays();
  state.overlay = null;
  resetInputs();
  state.lastFrame = performance.now();
}

function openPause() {
  if (state.screen !== 'game' || !state.game || state.game.over || state.end.shown || state.overlay) return;
  hideAllOverlays();
  state.overlay = 'pause';
  resetInputs();
  els.pauseAlive.textContent = faNum(state.game.aliveCount);
  els.pauseKills.textContent = faNum(state.game.player.stats.kills);
  els.pauseTime.textContent = formatClockShort(state.game.time);
  els.pauseOverlay.classList.remove('hidden');
}

function openLeaderboard(context = 'menu') {
  hideAllOverlays();
  state.overlay = 'leaderboard';
  state.boardContext = context;
  resetInputs();
  els.leaderboardOverlay.style.zIndex = state.end.shown ? '70' : '';
  els.leaderboardOverlay.classList.remove('hidden');
  renderFullBoard();
  if (!state.board.entries.length || Date.now() - state.board.updatedAt > 12000) refreshLeaderboard(true);
}

function openGuide() {
  hideAllOverlays();
  state.overlay = 'guide';
  resetInputs();
  els.guideOverlay.classList.remove('hidden');
}

function openMap() {
  if (state.screen !== 'game' || !state.game || state.game.over || state.end.shown || state.overlay) return;
  hideAllOverlays();
  state.overlay = 'map';
  resetInputs();
  els.mapOverlay.classList.remove('hidden');
  drawTacticalMap(els.tacticalCanvas, state.terrain, state.game, performance.now() / 1000);
}

// ---------------------------------------------------------------------------
// Coin event challenge
// ---------------------------------------------------------------------------
const COIN_EVENT_KEY = 'zone99.coinEvent.v1';
const ADMIN_PLAYER_IDS = new Set(['Z99-ECJZ52']);
let coinEventConfig = { required: 10, reward: 2000, active: false };

function isAdminPlayer(id) {
  return ADMIN_PLAYER_IDS.has(String(id || '').trim().toUpperCase());
}

function loadCoinEventCache() {
  try {
    const raw = localStorage.getItem(COIN_EVENT_KEY);
    const d = raw ? JSON.parse(raw) : null;
    if (d && typeof d === 'object') {
      coinEventConfig = {
        required: Math.max(1, Math.round(Number(d.required) || 10)),
        reward: Math.max(0, Math.round(Number(d.reward) || 0)),
        active: !!d.active,
      };
    }
  } catch (e) { /* ignore */ }
}
loadCoinEventCache();

function getCoinEvent() {
  return { required: coinEventConfig.required, reward: coinEventConfig.reward, active: coinEventConfig.active };
}

function setCoinEventConfig(ev) {
  coinEventConfig = {
    required: Math.max(1, Math.round(Number(ev && ev.required) || 10)),
    reward: Math.max(0, Math.round(Number(ev && ev.reward) || 0)),
    active: !!(ev && ev.active),
  };
  try { localStorage.setItem(COIN_EVENT_KEY, JSON.stringify(coinEventConfig)); } catch (e) { /* ignore */ }
}

function updateCoinEventStatus() {
  const el = els.coinEventStatus;
  if (!el) return;
  const ev = getCoinEvent();
  if (!ev.active) { el.classList.add('hidden'); el.textContent = ''; return; }
  el.classList.remove('hidden');
  el.textContent = `رویداد سکه فعال: ${faNum(ev.required)} کشتن = ${faNum(ev.reward)} سکه`;
}

async function fetchCoinEventConfig() {
  try {
    const res = await apiFetch('coin-event', { headers: { Accept: 'application/json' } }, 5000);
    if (res.ok && res.data && res.data.event) {
      setCoinEventConfig(res.data.event);
      if (state.game) updateCoinEventHud(state.game);
      updateCoinEventStatus();
      return;
    }
  } catch (e) { /* ignore */ }
  loadCoinEventCache();
  if (state.game) updateCoinEventHud(state.game);
  updateCoinEventStatus();
}

async function openCoinEvent() {
  await fetchCoinEventConfig();
  hideAllOverlays();
  state.overlay = 'coinEvent';
  resetInputs();
  if (els.coinEventOverlay) els.coinEventOverlay.classList.remove('hidden');
  const ev = getCoinEvent();
  const isAdmin = isAdminPlayer((state.profile || getProfile()).playerId);
  if (els.coinEventKillsInput) {
    els.coinEventKillsInput.value = String(ev.required || 10);
    els.coinEventKillsInput.disabled = !isAdmin;
  }
  if (els.coinEventCoinsInput) {
    els.coinEventCoinsInput.value = String(ev.reward || 2000);
    els.coinEventCoinsInput.disabled = !isAdmin;
  }
  if (els.coinEventSaveBtn) els.coinEventSaveBtn.style.display = isAdmin ? '' : 'none';
  if (els.coinEventCancelBtn) els.coinEventCancelBtn.style.display = isAdmin && ev.active ? '' : 'none';
  applyServerStateUI();
}

function closeCoinEvent() {
  if (els.coinEventOverlay) els.coinEventOverlay.classList.add('hidden');
  state.overlay = null;
  resetInputs();
}

async function saveCoinEvent() {
  if (!isAdminPlayer((state.profile || getProfile()).playerId)) return;
  const req = Math.max(1, Math.round(Number(els.coinEventKillsInput && els.coinEventKillsInput.value) || 10));
  const rew = Math.max(0, Math.round(Number(els.coinEventCoinsInput && els.coinEventCoinsInput.value) || 0));
  const p = await ensurePlayer();
  if (!p || !p.authToken) { showToast('برای فعال‌سازی باید وارد حساب شوید'); return; }
  try {
    const res = await apiFetch('coin-event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${p.authToken}` },
      body: JSON.stringify({ required: req, reward: rew, active: true }),
    }, 6000);
    if (!res.ok || !res.data || !res.data.event) throw new Error((res.data && res.data.error) || 'failed');
    setCoinEventConfig(res.data.event);
    closeCoinEvent();
    updateCoinEventStatus();
    showToast(`رویداد سکه فعال شد: ${faNum(req)} کشتن = ${faNum(rew)} سکه`);
    if (state.game) updateCoinEventHud(state.game);
  } catch (err) {
    showToast('فعال‌سازی رویداد ناموفق بود');
  }
}

async function cancelCoinEvent() {
  if (!isAdminPlayer((state.profile || getProfile()).playerId)) return;
  const p = await ensurePlayer();
  if (!p || !p.authToken) { showToast('برای لغو باید وارد حساب شوید'); return; }
  const ev = getCoinEvent();
  try {
    const res = await apiFetch('coin-event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${p.authToken}` },
      body: JSON.stringify({ required: ev.required, reward: ev.reward, active: false }),
    }, 6000);
    if (!res.ok || !res.data || !res.data.event) throw new Error((res.data && res.data.error) || 'failed');
    setCoinEventConfig(res.data.event);
    closeCoinEvent();
    updateCoinEventStatus();
    showToast('رویداد سکه لغو شد');
    if (state.game) updateCoinEventHud(state.game);
  } catch (err) {
    showToast('لغو رویداد ناموفق بود');
  }
}

function updateCoinEventHud(g) {
  const el = els.coinEventHud;
  if (!el) return;
  const ev = getCoinEvent();
  if (!ev.active) {
    if (!el.classList.contains('hidden')) el.classList.add('hidden');
    return;
  }
  const prog = state.coinEvent.progress || 0;
  const req = ev.required;
  const key = `${prog}|${req}|${ev.reward}|${state.coinEvent.awarded ? 1 : 0}`;
  el.classList.remove('hidden');
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  const done = state.coinEvent.awarded ? ' • تکمیل شد' : '';
  el.innerHTML = `<span class="duel-bar-title">رویداد سکه</span><span class="duel-bar-score">${faNum(Math.min(prog, req))} / ${faNum(req)} حذف${done}</span><span class="duel-bar-status">پاداش: ${faNum(ev.reward)} سکه</span>`;
}

function awardCoinEventIfNeeded(g) {
  const ev = getCoinEvent();
  if (!ev.active || state.coinEvent.awarded) return;
  const prog = state.coinEvent.progress || 0;
  if (prog < ev.required) return;
  state.coinEvent.awarded = true;
  const p = state.profile || getProfile();
  state.profile = saveProfile({ coins: (p.coins || 0) + ev.reward });
  renderAccount();
  if (els.accountCoins) els.accountCoins.textContent = faNum(state.profile.coins || 0);
  syncCoinsToServer().catch(() => {});
  showToast(`رویداد سکه تکمیل شد! +${faNum(ev.reward)} سکه`, 4000);
  updateCoinEventHud(g);
}

function handleCoinEventKill() {
  const ev = getCoinEvent();
  if (!ev.active || state.coinEvent.awarded) return;
  state.coinEvent.progress = (state.coinEvent.progress || 0) + 1;
  if (state.game) updateCoinEventHud(state.game);
  awardCoinEventIfNeeded(state.game);
}

// ---------------------------------------------------------------------------
// Server on/off switch (owner only)
// ---------------------------------------------------------------------------
const SERVER_STATE_KEY = 'zone99.serverState.v1';
let serverOff = false;
try { serverOff = localStorage.getItem(SERVER_STATE_KEY) === '1'; } catch (e) { /* ignore */ }

function isServerOwner() {
  return isAdminPlayer((state.profile || getProfile()).playerId);
}

function applyServerStateUI() {
  const admin = isServerOwner();
  const off = serverOff;
  const showOff = off && !(admin && state.server.dismissed);
  if (els.serverOffScreen) els.serverOffScreen.classList.toggle('hidden', !showOff);
  if (els.serverOnBtn) els.serverOnBtn.classList.toggle('hidden', !(off && admin));
  if (els.serverEnterBtn) els.serverEnterBtn.classList.toggle('hidden', !(off && admin));
  if (els.serverToggleBtn) {
    els.serverToggleBtn.style.display = admin ? '' : 'none';
    els.serverToggleBtn.textContent = off ? 'روشن کردن سرور' : 'خاموش کردن سرور';
  }
  if (off && state.screen === 'game' && state.game) exitToMenu();
}

function setServerOff(off) {
  const next = !!off;
  if (serverOff !== next) {
    state.server.dismissed = false;
    if (next) {
      hideAllOverlays();
      state.overlay = null;
    }
  }
  serverOff = next;
  try { localStorage.setItem(SERVER_STATE_KEY, serverOff ? '1' : '0'); } catch (e) { /* ignore */ }
  applyServerStateUI();
}

async function fetchServerState() {
  try {
    const res = await apiFetch('server-state', { headers: { Accept: 'application/json' } }, 5000);
    if (res.ok && res.data && res.data.state) setServerOff(!!res.data.state.off);
  } catch (e) { /* offline: keep the last known state */ }
}

async function setServerOffAsOwner(off) {
  if (!isServerOwner()) return;
  const p = await ensurePlayer();
  if (!p || !p.authToken) { showToast('برای این کار باید با حساب مدیر وارد شوی'); return; }
  if (els.serverOnBtn) els.serverOnBtn.disabled = true;
  if (els.serverToggleBtn) els.serverToggleBtn.disabled = true;
  try {
    const res = await apiFetch('server-state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${p.authToken}` },
      body: JSON.stringify({ off: !!off }),
    }, 6000);
    if (!res.ok || !res.data || !res.data.state) {
      const code = res.data && res.data.error;
      showToast(code === 'forbidden' ? 'فقط صاحب سرور می‌تواند این کار را بکند' : 'تغییر وضعیت سرور ناموفق بود');
      return;
    }
    setServerOff(!!res.data.state.off);
    if (!res.data.state.off) {
      refreshLeaderboard(true);
      fetchCoinEventConfig();
    }
    showToast(res.data.state.off ? 'سرور خاموش شد' : 'سرور روشن شد');
  } catch (err) {
    showToast('تغییر وضعیت سرور ناموفق بود');
  } finally {
    if (els.serverOnBtn) els.serverOnBtn.disabled = false;
    if (els.serverToggleBtn) els.serverToggleBtn.disabled = false;
  }
}

function enterGameAsOwner() {
  if (!isServerOwner()) return;
  state.server.dismissed = true;
  applyServerStateUI();
}

// ---------------------------------------------------------------------------
// Game events
// ---------------------------------------------------------------------------
function addFeedItem(build) {
  const item = document.createElement('div');
  item.className = 'feed-item';
  build(item);
  els.killFeed.appendChild(item);
  while (els.killFeed.children.length > 5) els.killFeed.firstElementChild.remove();
  setTimeout(() => {
    item.classList.add('out');
    setTimeout(() => item.remove(), 380);
  }, 5200);
}

function addFeedSystem(text) {
  addFeedItem((item) => {
    item.classList.add('system');
    const span = document.createElement('span');
    span.textContent = text;
    item.appendChild(span);
  });
}

function handleKillEvent(data) {
  if (data.victimIsPlayer) return;
  const v = data.victim;
  const k = data.killer;
  const byMe = !!data.byPlayer;
  addFeedItem((item) => {
    if (byMe) item.classList.add('me');
    if (data.isZone || !k) {
      const vn = document.createElement('span');
      vn.className = 'f-name victim';
      vn.textContent = v.name;
      const z = document.createElement('span');
      z.className = 'f-zone';
      z.textContent = 'بلعیده شد توسط زون';
      item.append(vn, z);
      return;
    }
    const kn = document.createElement('span');
    kn.className = `f-name${k.isPlayer ? ' me' : ''}`;
    kn.textContent = k.name;
    const wb = document.createElement('span');
    wb.className = 'f-weapon';
    wb.textContent = (WEAPONS[data.weaponId] && WEAPONS[data.weaponId].name) || 'نبرد';
    const vn = document.createElement('span');
    vn.className = 'f-name victim';
    vn.textContent = v.name;
    item.append(kn, wb, vn);
  });
  if (byMe) showNotice(`حذف شد: ${v.name}`, 'ok');
  if (byMe) handleCoinEventKill();
}

function handleGameEvent(type, data) {
  switch (type) {
    case 'landed': {
      els.hud.classList.remove('dropping');
      state.audio.startAmbient();
      const g = state.game;
      const modeName = g && g.modeCfg ? g.modeCfg.name : 'کلاسیک';
      showBanner('فرود موفق', `حالت ${modeName}`, 'به منطقهٔ امن برس و غنیمت جمع کن', 'win', 3200);
      if (state.bonusUsed) {
        state.bonusUsed = false;
        showNotice('بستهٔ تدارکات فعال شد: +۱ درمان و +۱ زره', 'ok');
      }
      if (g) {
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2;
          g.addParticle({
            type: 'dust', layer: 'ground', x: g.player.x + Math.cos(a) * 16, y: g.player.y + Math.sin(a) * 10 + 6,
            vx: Math.cos(a) * 55, vy: Math.sin(a) * 32, life: 0.55, maxLife: 0.55, size: 5,
            color: 'rgba(215,198,160,0.35)', drag: 2.6,
          });
        }
      }
      setTimeout(() => {
        if (state.screen === 'game' && state.game && !state.game.over) {
          showNotice(state.touch ? 'جوی‌استیک چپ: حرکت • جوی‌استیک راست: نشانه‌گیری' : 'برای برداشتن غنیمت E را بزن • برای دویدن Shift', 'muted');
        }
      }, 1400);
      break;
    }
    case 'zoneShrink':
      showBanner(`فاز ${faNum(data.phase)}`, 'زون در حال بسته شدن است', 'به دایرهٔ سفید خط‌چین برو', 'danger', 3000);
      break;
    case 'zonePhase':
      showBanner(`فاز ${faNum(data.phase)}`, 'زون جدید باز شد', 'زمان حرکت به منطقهٔ امن بعدی', 'win', 2800);
      break;
    case 'zoneFinal':
      showBanner('فاز نهایی', 'زون به آخرین حلقه رسید', 'فقط یک نفر زنده می‌ماند', 'danger', 3200);
      break;
    case 'airdrop':
      showBanner('کمک‌هوایی', 'صندوق کمک‌هوایی در راه است', 'روی نقشه با نشان نارنجی مشخص شده', 'air', 3400);
      break;
    case 'airdropLanded':
      showBanner('کمک‌هوایی', 'صندوق فرود آمد', 'اسلحهٔ افسانه‌ای منتظر توست', 'air', 2800);
      break;
    case 'kill':
      handleKillEvent(data);
      break;
    case 'killfeed':
      if (data.system === 'airdrop') addFeedSystem(`${data.killer} صندوق کمک‌هوایی را باز کرد`);
      break;
    case 'hitmarker':
      triggerHitmarker(data.kill);
      state.audio.play('hitmarker', { volume: 0.55 });
      break;
    case 'playerHurt':
      state.hurtPulse = 1;
      break;
    case 'pickup':
      if (data.kind === 'airdrop') {
        showBanner('کمک‌هوایی', 'صندوق را باز کردی', 'اسلحهٔ افسانه‌ای، زره و درمان حالا مال توست', 'air', 3200);
      } else {
        showNotice(`برداشتی: ${data.name}`, 'ok', data.rarity ? data.rarity.color : (data.color || null));
      }
      break;
    case 'notice':
      showNotice(data.text, data.tone || '');
      break;
    case 'healed':
      showNotice(data.kind === 'med' ? 'سلامتی بازیابی شد' : 'صفحهٔ زره نصب شد', 'ok');
      break;
    case 'matchOver':
      state.end.pending = data;
      state.end.timer = performance.now() + 900;
      resetInputs();
      break;
    default:
      break;
  }
}

// ---------------------------------------------------------------------------
// HUD
// ---------------------------------------------------------------------------
function updateHUD(g, dt, now) {
  updateDuelHud(g);
  const p = g.player;
  const z = g.zone;
  txt('aliveCount', faNum(g.aliveCount));
  txt('killCount', faNum(p.stats.kills));

  // Zone card.
  const final = z.state === 'final';
  txt('zonePhaseLabel', final ? 'فاز نهایی' : `فاز ${faNum(z.phase + 1)} از ${faNum(ZONE_PHASES.length)}`);
  txt('zoneStateLabel', final ? 'زون نهایی' : z.state === 'shrinking' ? 'زون در حال بسته شدن' : 'زون در انتظار');
  txt('zoneTimer', final ? '—' : formatTime(Math.max(0, z.timer)));
  let zk = 1;
  if (!final) {
    if (z.state === 'waiting') {
      const cfg = ZONE_PHASES[z.phase];
      zk = cfg ? clamp(z.timer / cfg.wait, 0, 1) : 0;
    } else {
      zk = clamp(z.timer / Math.max(0.01, z.shrinkDuration), 0, 1);
    }
  }
  css('zoneBarFill', 'transform', `scaleX(${zk.toFixed(3)})`);
  cls('zoneCard', 'shrinking', z.state === 'shrinking');
  cls('zoneCard', 'final', final);
  txt('zoneSub', final ? 'در حلقهٔ نهایی بجنگ' : z.state === 'shrinking' ? 'به سمت دایرهٔ سفید حرکت کن' : 'به منطقهٔ امن بعدی برس');

  // Vitals.
  const hp = Math.max(0, Math.ceil(p.hp));
  const armor = Math.max(0, Math.ceil(p.armor));
  txt('hpValue', faNum(hp));
  txt('armorValue', faNum(armor));
  css('hpBarFill', 'transform', `scaleX(${clamp(p.hp / p.maxHp, 0, 1).toFixed(3)})`);
  css('armorBarFill', 'transform', `scaleX(${clamp(p.armor / p.maxArmor, 0, 1).toFixed(3)})`);
  cls('vitalsPanel', 'low', p.hp < 50 && p.hp >= 25);
  cls('vitalsPanel', 'critical', p.hp < 25);
  txt('medCount', faNum(p.meds));
  txt('plateCount', faNum(p.plates));
  cls('healBtn', 'empty', p.meds <= 0);
  cls('healBtn', 'active', !!(p.heal && p.heal.type === 'med'));
  cls('plateBtn', 'empty', p.plates <= 0);
  cls('plateBtn', 'active', !!(p.heal && p.heal.type === 'plate'));

  // Weapon panel.
  const active = g.getActiveWeapon();
  if (active) {
    const { inst, stats: st } = active;
    const rar = st.rarity;
    txt('weaponName', st.name);
    txt('weaponRarity', rar.name);
    txt('weaponType', st.typeLabel);
    txt('ammoMag', faNum(inst.mag));
    txt('ammoReserve', faNum(p.ammo[st.ammo] || 0));
    css('weaponPanel', '--rarity-color', rar.color);
    cls('weaponPanel', 'low-ammo', inst.mag <= Math.max(1, Math.floor(st.magSize * 0.2)));
    const iconKey = `${st.id}:${st.tier}`;
    if (state.hudCache.iconKey !== iconKey) {
      state.hudCache.iconKey = iconKey;
      els.weaponIcon.innerHTML = weaponIconSVG(st.id);
      els.weaponIcon.style.color = getSkin((state.profile || {}).equippedSkin || '')?.accent || '#e9e4d2';
    }
    const slotsKey = `${p.weapons.map((w) => (w ? `${w.defId}:${w.tier}:${w.mag}` : '-')).join('|')}|${p.active}`;
    if (state.hudCache.slotsKey !== slotsKey) {
      state.hudCache.slotsKey = slotsKey;
      els.weaponSlots.innerHTML = p.weapons.map((w, i) => {
        if (!w) return '<div class="wslot empty">خالی</div>';
        const ws = resolveWeapon(w);
        return `<div class="wslot${i === p.active ? ' active' : ''}"><span class="num">${faNum(i + 1)}</span><span class="dot" style="background:${ws.rarity.color}"></span><span class="nm">${ws.name}</span><span class="am">${faNum(w.mag)}</span></div>`;
      }).join('');
    }
    const reloading = p.reloading;
    const empty = inst.mag === 0 && (p.ammo[st.ammo] || 0) > 0;
    const showReload = reloading || (empty && !p.heal);
    cls('reloadHint', 'show', showReload);
    if (showReload) {
      txt('reloadHintText', reloading ? 'در حال پر کردن خشاب…' : 'خشاب خالی است • R');
      const k = reloading ? 1 - clamp(p.reloadTimer / st.reload, 0, 1) : 0;
      css('reloadHintFill', 'transform', `scaleX(${k.toFixed(3)})`);
    }
    const rk = reloading ? 1 - clamp(p.reloadTimer / st.reload, 0, 1) : 0;
    css('reloadFill', 'transform', `scaleX(${rk.toFixed(3)})`);
  }

  // Healing progress.
  const healing = !!p.heal;
  cls('healProgress', 'show', healing);
  if (healing) {
    cls('healProgress', 'plate', p.heal.type === 'plate');
    txt('actionLabel', p.heal.type === 'med' ? 'در حال استفاده از کیف درمان…' : 'در حال نصب صفحهٔ زره…');
    css('actionFill', 'transform', `scaleX(${clamp(p.heal.timer / p.heal.duration, 0, 1).toFixed(3)})`);
  }

  // Pickup prompt.
  const info = (g.phase === 'playing' && !g.over) ? g.getPickupInfo() : null;
  const pk = info ? `${info.label}|${info.sub}|${info.action}|${info.color}|${info.canPick}` : '';
  if (state.hudCache.pickupKey !== pk) {
    state.hudCache.pickupKey = pk;
    if (info) {
      els.pickupPrompt.classList.add('show');
      els.pickupPrompt.classList.toggle('disabled', !info.canPick);
      els.pickupLabel.textContent = info.label;
      els.pickupSub.textContent = info.sub;
      els.pickupAction.textContent = info.action;
      els.pickupPrompt.style.setProperty('--pickup-color', info.color);
    } else {
      els.pickupPrompt.classList.remove('show');
    }
  }

  // Touch-only bits.
  if (state.touch) {
    txt('touchMedCount', faNum(p.meds));
    txt('touchPlateCount', faNum(p.plates));
    const can = !!(info && info.canPick);
    if (state.hudCache.touchPickup !== can) {
      state.hudCache.touchPickup = can;
      els.touchPickup.disabled = !can;
    }
    cls('touchAds', 'active', state.input.touchAds);
    cls('touchFire', 'pressed', state.input.touchFire);
  }

  // Vignettes and zone warning.
  state.hurtPulse = Math.max(0, state.hurtPulse - dt * 2.2);
  const lowPulse = (p.hp < 30 && p.alive) ? (0.16 + 0.12 * (0.5 + 0.5 * Math.sin(now / 170))) : 0;
  const hurt = clamp(Math.max(p.hitFlash * 0.5, state.hurtPulse * 0.55, lowPulse), 0, 0.85);
  css('hurtVignette', 'opacity', hurt.toFixed(3));
  const outside = p.alive && Math.hypot(p.x - z.center.x, p.y - z.center.y) > z.radius;
  css('zoneVignette', 'opacity', outside ? '0.9' : '0');
  cls('zoneWarning', 'show', outside && !g.over && g.phase === 'playing');
  cls('hud', 'dropping', g.phase === 'drop');
  updateCoinEventHud(g);
}

function updateCrosshair(g, now) {
  const ch = els.crosshair;
  if (state.touch || state.overlay || state.end.shown || !g || g.over || g.phase !== 'playing') {
    ch.classList.add('hidden-ch');
    return;
  }
  ch.classList.remove('hidden-ch');
  const x = state.input.mouseX;
  const y = state.input.mouseY;
  ch.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  const active = g.getActiveWeapon();
  if (!active) return;
  const p = g.player;
  const st = active.stats;
  const moveFactor = 1 + clamp(p.speed / 320, 0, 1) * (p.ads ? 0.55 : 0.95);
  const cone = (p.ads ? st.adsSpread : st.spread) * moveFactor + p.bloom;
  const gap = clamp(5 + cone * 300 * g.camera.zoom, 5, 36);
  ch.style.setProperty('--gap', `${gap.toFixed(1)}px`);
  ch.classList.toggle('ads', p.ads);
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------
function buildInput() {
  const inp = state.input;
  let mx = 0; let my = 0;
  if (inp.keys.has('KeyW') || inp.keys.has('ArrowUp')) my -= 1;
  if (inp.keys.has('KeyS') || inp.keys.has('ArrowDown')) my += 1;
  if (inp.keys.has('KeyA') || inp.keys.has('ArrowLeft')) mx -= 1;
  if (inp.keys.has('KeyD') || inp.keys.has('ArrowRight')) mx += 1;
  if (inp.moveVec.x || inp.moveVec.y) { mx = inp.moveVec.x; my = inp.moveVec.y; }
  const sprint = inp.keys.has('ShiftLeft') || inp.keys.has('ShiftRight');
  let aimVector = null;
  if (state.touch) {
    const av = inp.aimVec.active ? inp.aimVec : state.lastAimVec;
    aimVector = { x: av.x, y: av.y, active: true };
  } else if (state.view3d && state.renderer3d && state.game && state.game.player) {
    // 3D view: map the mouse onto the ground plane under the cursor.
    const a = state.renderer3d.screenAim(inp.mouseX, inp.mouseY, state.game.player.x, state.game.player.y);
    if (a) aimVector = a;
  }
  return {
    moveX: mx, moveY: my,
    mouseX: inp.mouseX, mouseY: inp.mouseY,
    aimVector,
    fire: inp.mouseDown || inp.touchFire,
    firePressed: inp.firePressed,
    ads: inp.rightDown || inp.touchAds,
    sprint,
    isTouch: state.touch,
    viewW: window.innerWidth, viewH: window.innerHeight,
  };
}

function isGameInteractive() {
  return state.screen === 'game' && state.game && !state.overlay && !state.end.shown && !state.game.over;
}

function handleKeydown(e) {
  const target = e.target;
  const isInput = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA');

  // Typing in the callsign field.
  if (isInput) {
    if (e.code === 'Enter' && state.screen === 'menu' && !state.overlay) {
      e.preventDefault();
      startGame();
    } else if (e.code === 'Escape') {
      target.blur();
    }
    return;
  }

  // An overlay is open.
  if (state.overlay) {
    if (e.code === 'Escape') {
      e.preventDefault();
      closeOverlay();
      return;
    }
    if (state.overlay === 'map' && e.code === 'KeyM') {
      e.preventDefault();
      closeOverlay();
      return;
    }
    if (state.screen === 'game' && e.code === 'Tab') {
      e.preventDefault();
      if (state.overlay === 'leaderboard') closeOverlay();
      return;
    }
    return;
  }

  if (state.screen === 'menu') {
    if (e.code === 'Enter' && (target === document.body || target === els.menuScreen)) {
      e.preventDefault();
      startGame();
    }
    return;
  }

  if (state.screen !== 'game' || !state.game) return;

  // Tab / M / Escape work even after the match ended (only overlays are relevant).
  if (e.code === 'Tab') {
    e.preventDefault();
    if (!state.end.shown && !state.game.over) openLeaderboard('game');
    return;
  }
  if (e.code === 'KeyM') {
    e.preventDefault();
    if (!state.end.shown && !state.game.over) openMap();
    return;
  }
  if (e.code === 'Escape' || e.code === 'KeyP') {
    e.preventDefault();
    if (!state.end.shown && !state.game.over) openPause();
    return;
  }

  if (!isGameInteractive()) return;
  if (e.repeat) {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
    return;
  }

  const g = state.game;
  switch (e.code) {
    case 'KeyR': g.startReload(); break;
    case 'KeyH': g.startHeal('med'); break;
    case 'KeyG': g.startHeal('plate'); break;
    case 'KeyE': g.tryPickup(); break;
    case 'Digit1': g.switchWeapon(0); break;
    case 'Digit2': g.switchWeapon(1); break;
    case 'KeyQ': g.switchWeapon('next'); break;
    default: break;
  }
  if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight', 'Space'].includes(e.code)) {
    e.preventDefault();
    state.input.keys.add(e.code);
  }
}

function handleKeyup(e) {
  state.input.keys.delete(e.code);
}

function setupInput() {
  window.addEventListener('keydown', handleKeydown);
  window.addEventListener('keyup', handleKeyup);

  window.addEventListener('mousemove', (e) => {
    state.input.mouseX = e.clientX;
    state.input.mouseY = e.clientY;
    state.mouseMoved = true;
  });

  window.addEventListener('mousedown', (e) => {
    if (state.touch) return;
    if (!isGameInteractive()) return;
    if (e.target && e.target.closest && e.target.closest('button, .overlay, .minimap-wrap')) return;
    if (e.button === 0) {
      state.input.mouseDown = true;
      state.input.firePressed = true;
      e.preventDefault();
    } else if (e.button === 2) {
      state.input.rightDown = true;
      e.preventDefault();
    }
  });

  window.addEventListener('mouseup', (e) => {
    if (e.button === 0) state.input.mouseDown = false;
    if (e.button === 2) state.input.rightDown = false;
  });

  els.gameScreen.addEventListener('contextmenu', (e) => e.preventDefault());
  els.gameScreen.addEventListener('dragstart', (e) => e.preventDefault());

  els.gameScreen.addEventListener('wheel', (e) => {
    if (!isGameInteractive()) return;
    e.preventDefault();
    const now = performance.now();
    if (now - state.lastWheelSwitch < 170) return;
    state.lastWheelSwitch = now;
    state.game.switchWeapon('next');
  }, { passive: false });

  window.addEventListener('blur', () => {
    state.input.keys.clear();
    state.input.mouseDown = false;
    state.input.rightDown = false;
    state.input.touchFire = false;
    if (state.screen === 'game' && state.game && !state.overlay && !state.end.shown && !state.game.over) openPause();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.screen === 'game' && state.game && !state.overlay && !state.end.shown && !state.game.over) openPause();
  });

  window.addEventListener('pointerdown', () => state.audio.unlock(), { capture: true, once: true });
  window.addEventListener('keydown', () => state.audio.unlock(), { capture: true, once: true });
}

// ---------------------------------------------------------------------------
// Touch controls
// ---------------------------------------------------------------------------
function setupJoystick(baseEl, knobEl, onChange) {
  let pid = null;
  let cx = 0; let cy = 0; let radius = 48;
  const move = (e) => {
    if (pid === null || e.pointerId !== pid) return;
    let dx = e.clientX - cx;
    let dy = e.clientY - cy;
    const len = Math.hypot(dx, dy);
    if (len > radius) { dx = (dx / len) * radius; dy = (dy / len) * radius; }
    knobEl.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
    onChange(dx / radius, dy / radius, Math.min(1, len / radius));
  };
  const end = (e) => {
    if (pid === null || (e && e.pointerId !== pid)) return;
    pid = null;
    knobEl.style.transform = 'translate(0px, 0px)';
    onChange(0, 0, 0);
  };
  baseEl.addEventListener('pointerdown', (e) => {
    if (pid !== null) return;
    pid = e.pointerId;
    try { baseEl.setPointerCapture(pid); } catch (err) { /* ignore */ }
    const r = baseEl.getBoundingClientRect();
    cx = r.left + r.width / 2;
    cy = r.top + r.height / 2;
    radius = r.width * 0.34;
    move(e);
    e.preventDefault();
  });
  baseEl.addEventListener('pointermove', (e) => { move(e); e.preventDefault(); });
  baseEl.addEventListener('pointerup', end);
  baseEl.addEventListener('pointercancel', end);
  baseEl.addEventListener('lostpointercapture', end);
}

function setupTouch() {
  setupJoystick(els.joyMove, els.joyMoveKnob, (nx, ny, mag) => {
    if (mag > 0.14) { state.input.moveVec.x = nx; state.input.moveVec.y = ny; }
    else { state.input.moveVec.x = 0; state.input.moveVec.y = 0; }
  });
  setupJoystick(els.joyAim, els.joyAimKnob, (nx, ny, mag) => {
    if (mag > 0.22) {
      const len = Math.hypot(nx, ny) || 1;
      state.input.aimVec.x = nx / len;
      state.input.aimVec.y = ny / len;
      state.input.aimVec.active = true;
      state.lastAimVec.x = nx / len;
      state.lastAimVec.y = ny / len;
    } else {
      state.input.aimVec.active = false;
    }
  });

  const holdButton = (el, onDown, onUp) => {
    let pid = null;
    el.addEventListener('pointerdown', (e) => {
      if (pid !== null) return;
      pid = e.pointerId;
      try { el.setPointerCapture(pid); } catch (err) { /* ignore */ }
      el.classList.add('pressed');
      onDown();
      e.preventDefault();
    });
    const up = (e) => {
      if (pid === null || (e && e.pointerId !== pid)) return;
      pid = null;
      el.classList.remove('pressed');
      if (onUp) onUp();
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('lostpointercapture', up);
  };

  holdButton(els.touchFire, () => {
    if (!isGameInteractive()) return;
    state.input.touchFire = true;
    state.input.firePressed = true;
  }, () => { state.input.touchFire = false; });

  const tapButton = (el, fn) => {
    el.addEventListener('pointerdown', (e) => {
      el.classList.add('pressed');
      setTimeout(() => el.classList.remove('pressed'), 130);
      if (isGameInteractive()) fn(state.game);
      e.preventDefault();
    });
  };
  els.touchAds.addEventListener('pointerdown', (e) => {
    if (isGameInteractive()) {
      state.input.touchAds = !state.input.touchAds;
      els.touchAds.classList.toggle('active', state.input.touchAds);
    }
    e.preventDefault();
  });
  tapButton(els.touchHeal, (g) => g.startHeal('med'));
  tapButton(els.touchPlate, (g) => g.startHeal('plate'));
  tapButton(els.touchPickup, (g) => g.tryPickup());
  tapButton(els.touchReload, (g) => g.startReload());
  tapButton(els.touchSwitch, (g) => g.switchWeapon('next'));
}

// ---------------------------------------------------------------------------
// Menu / overlay wiring
// ---------------------------------------------------------------------------
function updateNameCount() {
  const n = Array.from(els.playerNameInput.value || '').length;
  els.nameCount.textContent = faNum(n);
}

function setupMenuUI() {
  els.playerNameInput.value = state.profile.name;
  updateNameCount();
  els.playerNameInput.addEventListener('input', updateNameCount);
  const commitName = () => {
    const prev = state.profile.name;
    const name = sanitizeName(els.playerNameInput.value, prev);
    state.profile = saveProfile({ name });
    els.playerNameInput.value = name;
    updateNameCount();
    renderAccount();
    if (name !== prev) syncPlayerName(name);
  };
  els.playerNameInput.addEventListener('change', commitName);
  els.playerNameInput.addEventListener('blur', commitName);

  els.playBtn.addEventListener('click', () => startGame());
  if (els.viewToggle) {
    els.viewToggle.querySelectorAll('.view-btn').forEach((btn) => {
      btn.addEventListener('click', () => selectView(btn.dataset.view));
    });
  }
  els.menuLeaderboardBtn.addEventListener('click', () => openLeaderboard('menu'));
  els.sideBoardBtn.addEventListener('click', () => openLeaderboard('menu'));
  els.friendsBtn.addEventListener('click', openFriends);
  if (els.profileBtn) els.profileBtn.addEventListener('click', openProfile);
  if (els.shopBtn) els.shopBtn.addEventListener('click', openShop);
  if (els.chatBtn) els.chatBtn.addEventListener('click', openChat);
  if (els.supportBtn) els.supportBtn.addEventListener('click', openSupport);
  if (els.coinEventBtn) els.coinEventBtn.addEventListener('click', openCoinEvent);
  if (els.coinEventCloseBtn) els.coinEventCloseBtn.addEventListener('click', closeCoinEvent);
  if (els.coinEventSaveBtn) els.coinEventSaveBtn.addEventListener('click', saveCoinEvent);
  if (els.coinEventCancelBtn) els.coinEventCancelBtn.addEventListener('click', cancelCoinEvent);
  if (els.serverToggleBtn) els.serverToggleBtn.addEventListener('click', () => setServerOffAsOwner(!serverOff));
  if (els.serverOnBtn) els.serverOnBtn.addEventListener('click', () => setServerOffAsOwner(false));
  if (els.serverEnterBtn) els.serverEnterBtn.addEventListener('click', enterGameAsOwner);
  els.guestLoginBtn.addEventListener('click', handleGuestLoginClick);
  els.copyPlayerIdBtn.addEventListener('click', copyPlayerId);
  els.friendsCopyIdBtn.addEventListener('click', copyPlayerId);
  els.friendAddForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = normalizePlayerId(els.friendIdInput.value);
    if (!id) {
      showToast('شناسهٔ بازیکن باید مثل Z99-AB12CD باشد');
      return;
    }
    if (state.profile.playerId && id === state.profile.playerId) {
      showToast('نمی‌توانی خودت را اضافه کنی');
      return;
    }
    els.friendAddBtn.disabled = true;
    try {
      state.profile = await ensurePlayer();
      renderAccount();
      const friend = await addFriend(id);
      els.friendIdInput.value = '';
      if (!state.friends.list.some((f) => f.id === friend.id)) state.friends.list.unshift(friend);
      state.friends.error = null;
      renderFriends();
      showToast(`${friend.name} به دوستانت اضافه شد`);
    } catch (err) {
      const code = err && err.code;
      if (code === 'friend_not_found') showToast('بازیکنی با این شناسه پیدا نشد');
      else if (code === 'invalid_player_id') showToast('شناسهٔ بازیکن باید مثل Z99-AB12CD باشد');
      else if (code === 'cannot_add_self') showToast('نمی‌توانی خودت را اضافه کنی');
      else if (code === 'friend_limit') showToast('فهرست دوستانت پر است');
      else showToast('افزودن دوست ناموفق بود؛ دوباره تلاش کن');
    } finally {
      els.friendAddBtn.disabled = false;
    }
  });
  if (els.accountPasswordForm) els.accountPasswordForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pwd = els.accountPasswordInput.value;
    const cur = els.accountCurrentPasswordInput.value;
    if (pwd.length < 6 || pwd.length > 100) {
      showToast('پسورد باید بین ۶ تا ۱۰۰ کاراکتر باشد');
      return;
    }
    els.accountPasswordSaveBtn.disabled = true;
    try {
      state.profile = await ensurePlayer();
      renderAccount();
      await setAccountPassword(pwd, cur);
      els.accountPasswordInput.value = '';
      els.accountCurrentPasswordInput.value = '';
      showToast('پسورد اکانت ذخیره شد');
    } catch (err) {
      const code = err && err.code;
      if (code === 'wrong_password') showToast('پسورد فعلی را درست وارد کن');
      else if (code === 'invalid_password') showToast('پسورد باید بین ۶ تا ۱۰۰ کاراکتر باشد');
      else if (code === 'unauthorized') showToast('اول با دکمهٔ «ورود مهمان» وارد حساب شو');
      else showToast('ذخیرهٔ پسورد ناموفق بود؛ دوباره تلاش کن');
    } finally {
      els.accountPasswordSaveBtn.disabled = false;
    }
  });
  if (els.accountRecoverForm) els.accountRecoverForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = normalizePlayerId(els.recoverIdInput.value);
    if (!id) {
      showToast('شناسهٔ بازیکن باید مثل Z99-AB12CD باشد');
      return;
    }
    const pwd = els.recoverPasswordInput.value;
    if (!pwd) {
      showToast('پسورد را وارد کن');
      return;
    }
    els.recoverBtn.disabled = true;
    try {
      const { player, token } = await recoverAccount(id, pwd);
      const local = getProfile();
      const coins = Math.max(Number(local.coins) || 0, Number(player.coins) || 0);
      state.profile = saveProfile({
        playerId: player.id,
        authToken: token,
        name: player.name || state.profile.name,
        coins,
        authType: player.google ? 'google' : 'guest',
        email: player.email || '',
        synced: true,
      });
      els.playerNameInput.value = state.profile.name;
      updateNameCount();
      els.recoverIdInput.value = '';
      els.recoverPasswordInput.value = '';
      renderAccount();
      renderFriends();
      refreshFriends();
      showToast(`اکانت بازیابی شد • ${state.profile.name}`);
    } catch (err) {
      const code = err && err.code;
      if (code === 'no_password') showToast('برای این حساب پسوردی ثبت نشده است');
      else if (code === 'invalid_player_id') showToast('شناسهٔ بازیکن باید مثل Z99-AB12CD باشد');
      else if (code === 'invalid_credentials') showToast('شناسه یا پسورد اشتباه است');
      else if (code === 'too_many_attempts') showToast('تلاش زیاد شد؛ چند دقیقه بعد امتحان کن');
      else showToast('بازیابی اکانت ناموفق بود؛ دوباره تلاش کن');
    } finally {
      els.recoverBtn.disabled = false;
    }
  });
  els.friendsList.addEventListener('click', async (e) => {
    const duelBtn = e.target && e.target.closest ? e.target.closest('.friend-duel') : null;
    if (duelBtn) {
      const id = duelBtn.dataset.friendId;
      if (!id) return;
      duelBtn.disabled = true;
      try {
        state.profile = await ensurePlayer();
        renderAccount();
        await createDuel(id);
        showToast('دوئل ساخته شد؛ منتظر قبول دوستت باش');
        refreshDuels();
      } catch (err) {
        const code = err && err.code;
        if (code === 'player_not_found') showToast('بازیکنی با این شناسه پیدا نشد');
        else if (code === 'duel_limit') showToast('دوئل‌های باز با این دوست زیاد است؛ اول آن‌ها را تمام کن');
        else if (code === 'unauthorized') showToast('اول با دکمهٔ «ورود مهمان» وارد حساب شو');
        else if (code === 'invalid_player_id') showToast('شناسهٔ بازیکن باید مثل Z99-AB12CD باشد');
        else showToast('ساخت دوئل ناموفق بود؛ دوباره تلاش کن');
      } finally {
        duelBtn.disabled = false;
      }
      return;
    }
    const btn = e.target && e.target.closest ? e.target.closest('.friend-remove') : null;
    if (btn) {
      const id = btn.dataset.friendId;
      if (!id) return;
      btn.disabled = true;
      const ok = await removeFriend(id);
      if (ok) {
        state.friends.list = state.friends.list.filter((f) => f.id !== id);
        renderFriends();
        showToast('از دوستانت حذف شد');
      } else {
        btn.disabled = false;
        showToast('حذف دوست ناموفق بود؛ دوباره تلاش کن');
      }
      return;
    }
    if (e.target && e.target.closest) {
      const row = e.target.closest('.friend-row');
      if (row) row.classList.toggle('open');
    }
  });
  if (els.duelsList) els.duelsList.addEventListener('click', async (e) => {
    const btn = e.target && e.target.closest ? e.target.closest('.duel-accept, .duel-play') : null;
    if (!btn) return;
    const id = btn.dataset.duelId;
    if (!id) return;
    btn.disabled = true;
    await playDuel(id);
  });
  els.friendsCloseBtn.addEventListener('click', closeOverlay);
  if (els.profileCloseBtn) els.profileCloseBtn.addEventListener('click', closeOverlay);
  if (els.playerCardCloseBtn) els.playerCardCloseBtn.addEventListener('click', () => {
    if (els.playerCardOverlay) els.playerCardOverlay.classList.add('hidden');
  });
  if (els.chatCloseBtn) els.chatCloseBtn.addEventListener('click', closeOverlay);
  if (els.chatSendBtn) els.chatSendBtn.addEventListener('click', async () => {
    const input = els.chatInput;
    const text = input ? input.value.trim() : '';
    if (!text) return;
    if (input) input.value = '';
    try { await sendChatMessage(text); } catch (err) { /* ignore */ }
    await refreshChat();
  });
  els.menuSoundBtn.addEventListener('click', toggleSound);
  els.gameSoundBtn.addEventListener('click', toggleSound);
  els.menuFullBtn.addEventListener('click', toggleFullscreen);
  els.brandLink.addEventListener('click', (e) => {
    e.preventDefault();
    if (state.overlay) closeOverlay();
    window.scrollTo(0, 0);
  });

  document.querySelectorAll('.nav-link').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nav = btn.dataset.nav;
      if (nav === 'leaderboard') openLeaderboard('menu');
      else if (nav === 'friends') openFriends();
      else if (nav === 'profile') openProfile();
      else if (nav === 'chat') openChat();
      else if (nav === 'support') openSupport();
      else if (nav === 'guide') openGuide();
      else if (nav === 'missions') openMissions();
      else if (nav === 'shop') openShop();
      else {
        if (state.overlay) closeOverlay();
        window.scrollTo(0, 0);
        els.playBtn.focus({ preventScroll: true });
      }
    });
  });

  // Overlay buttons.
  els.pauseCloseBtn.addEventListener('click', closeOverlay);
  els.resumeBtn.addEventListener('click', closeOverlay);
  if (els.duelMicBtn) els.duelMicBtn.addEventListener('click', toggleDuelVoice);
  els.restartBtn.addEventListener('click', () => startGame());
  els.exitToMenuBtn.addEventListener('click', exitToMenu);
  els.boardCloseBtn.addEventListener('click', closeOverlay);
  els.boardRefreshBtn.addEventListener('click', () => refreshLeaderboard(true, state.board.period || 'daily'));
  document.querySelectorAll('.board-period').forEach((btn) => {
    btn.addEventListener('click', () => {
      const period = btn.dataset.period;
      if (!period) return;
      refreshLeaderboard(true, period);
    });
  });
  els.mapCloseBtn.addEventListener('click', closeOverlay);
  els.guideCloseBtn.addEventListener('click', closeOverlay);
  els.playAgainBtn.addEventListener('click', () => startGame());
  els.endBoardBtn.addEventListener('click', () => openLeaderboard('end'));
  els.endMenuBtn.addEventListener('click', exitToMenu);
  els.missionsCloseBtn.addEventListener('click', closeOverlay);
  if (els.shopCloseBtn) els.shopCloseBtn.addEventListener('click', closeOverlay);
  els.missionsQuickBtn.addEventListener('click', openMissions);
  for (const el of [els.missionsList, els.missionsOverlayList]) {
    if (!el) continue;
    el.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('.mission-claim') : null;
      if (btn) claimMissionById(btn.dataset.mission);
    });
  }
  if (els.shopList) {
    els.shopList.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('button[data-skin]') : null;
      if (btn) buySkin(btn.dataset.skin);
    });
  }

  // In-game quick buttons.
  els.pauseBtn.addEventListener('click', openPause);
  els.mapBtn.addEventListener('click', openMap);
  els.healBtn.addEventListener('click', () => { if (isGameInteractive()) state.game.startHeal('med'); });
  els.plateBtn.addEventListener('click', () => { if (isGameInteractive()) state.game.startHeal('plate'); });

  // Clicking the dim area closes overlays (not the end screen).
  for (const ov of [els.pauseOverlay, els.leaderboardOverlay, els.mapOverlay, els.guideOverlay, els.missionsOverlay, els.friendsOverlay, els.profileOverlay]) {
    ov.addEventListener('pointerdown', (e) => {
      if (e.target === ov) closeOverlay();
    });
  }
}

function toggleFullscreen() {
  try {
    if (!document.fullscreenElement) {
      const p = document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
      if (p && p.catch) p.catch(() => showToast('مرورگر اجازهٔ تمام‌صفحه نداد.'));
    } else if (document.exitFullscreen) {
      document.exitFullscreen();
    }
  } catch (err) {
    showToast('مرورگر اجازهٔ تمام‌صفحه نداد.');
  }
}

// ---------------------------------------------------------------------------
// Start / end / exit
// ---------------------------------------------------------------------------
function hideEndScreen() {
  els.endScreen.classList.add('hidden');
  els.endCard.classList.remove('win', 'lose');
  els.endSubmit.className = 'end-submit';
  state.end = { pending: null, timer: 0, shown: false, result: null };
}

function startGame() {
  if (!state.world || !state.renderer) return;
  if (serverOff && !isServerOwner()) { showToast('سرور خاموش است'); return; }
  state.audio.unlock();
  const name = sanitizeName(els.playerNameInput.value, state.profile.name);
  state.profile = saveProfile({ name });
  els.playerNameInput.value = name;
  updateNameCount();
  renderAccount();
  syncPlayerName(name);

  hideAllOverlays();
  hideEndScreen();
  state.overlay = null;
  state.screen = 'game';
  document.body.dataset.screen = 'game';
  els.menuScreen.classList.add('hidden');
  els.gameScreen.classList.remove('hidden');
  state.touch = state.isTouchDevice;
  document.body.classList.toggle('touch', state.touch);
  els.touchControls.setAttribute('aria-hidden', state.touch ? 'false' : 'true');
  resetInputs();
  if (!state.mouseMoved) {
    state.input.mouseX = window.innerWidth * 0.5;
    state.input.mouseY = window.innerHeight * 0.42;
  }

  // Reset transient HUD state.
  state.hudCache = {};
  state.hurtPulse = 0;
  els.hud.classList.add('dropping');
  els.killFeed.innerHTML = '';
  els.banner.className = 'banner';
  els.notice.className = 'notice';
  els.pickupPrompt.classList.remove('show');
  els.zoneWarning.classList.remove('show');
  els.reloadHint.classList.remove('show');
  els.healProgress.classList.remove('show');
  els.hurtVignette.style.opacity = '0';
  els.zoneVignette.style.opacity = '0';
  els.crosshair.classList.remove('hidden-ch');
  els.weaponSlots.innerHTML = '';
  els.weaponIcon.innerHTML = '';

  const duelCtx = state.duel;
  const mode = duelCtx ? 'classic' : (GAME_MODES[state.selectedMode] ? state.selectedMode : 'classic');
  let bonusSupplies = 0;
  if ((state.profile.crates || 0) > 0) {
    bonusSupplies = 1;
    state.profile = saveProfile({ crates: state.profile.crates - 1 });
  }
  state.bonusUsed = bonusSupplies > 0;
  if (els.dropBanner) {
    const sub = els.dropBanner.querySelector('small');
    if (sub) sub.textContent = `${duelCtx ? 'دوئل با ' + duelCtx.opponentName + ' • ' : ''}${GAME_MODES[mode].name} • در حال فرود در جزیرهٔ خاکستر…`;
  }
  const seed = duelCtx && duelCtx.seed ? duelCtx.seed : (((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 1);
  state.coinEvent.progress = 0;
  state.coinEvent.awarded = false;
  fetchCoinEventConfig();
  state.game = new Game(state.world, {
    playerName: name, seed, audio: state.audio, onEvent: handleGameEvent, touchMode: state.touch, mode, bonusSupplies,
  });
  const skin = getSkin(state.profile.equippedSkin || '');
  state.game.skinAccent = skin ? skin.accent : null;
  if (duelCtx) {
    state.game.opponentGhost = null;
    startDuelLive(duelCtx);
  } else {
    stopDuelLive();
  }
  state.renderer.resize(window.innerWidth, window.innerHeight);
  state.view3d = !!(state.renderer3d && state.profile && state.profile.view3d);
  if (state.renderer3d) {
    state.renderer3d.resize(window.innerWidth, window.innerHeight);
    state.renderer3d.quality = state.quality;
  }
  if (els.gameCanvas3d) els.gameCanvas3d.classList.toggle('hidden', !state.view3d);
  els.gameCanvas.classList.toggle('hidden', state.view3d);
  state.lastFrame = performance.now();
  state.audio.startAmbient();
  updateHUD(state.game, 0.016, performance.now());
  updateCrosshair(state.game, performance.now());
}

function exitToMenu() {
  hideAllOverlays();
  hideEndScreen();
  state.overlay = null;
  state.screen = 'menu';
  document.body.dataset.screen = 'menu';
  els.gameScreen.classList.add('hidden');
  els.menuScreen.classList.remove('hidden');
  stopDuelLive();
  state.game = null;
  state.duel = null;
  state.audio.stopAmbient();
  resetInputs();
  els.hud.classList.remove('dropping');
  els.killFeed.innerHTML = '';
  els.banner.className = 'banner';
  els.pickupPrompt.classList.remove('show');
  els.zoneWarning.classList.remove('show');
  els.reloadHint.classList.remove('show');
  els.healProgress.classList.remove('show');
  els.hurtVignette.style.opacity = '0';
  els.zoneVignette.style.opacity = '0';
  document.body.classList.remove('touch');
  state.lastFrame = performance.now();
  resizeAll();
  renderMissions();
  refreshLeaderboard(true);
}

// Push the current coin balance to the server so the leaderboard can show it.
async function syncCoinsToServer() {
  try {
    const p = await ensurePlayer();
    if (!p || !p.authToken) return p || null;
    const res = await apiFetch('coins/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${p.authToken}` },
      body: JSON.stringify({ coins: Number(p.coins) || 0 }),
    }, 5000);
    if (res.ok && res.data && Number.isFinite(Number(res.data.coins))) {
      const coins = Math.max(0, Math.round(Number(res.data.coins)));
      if (coins !== p.coins) {
        state.profile = saveProfile({ coins });
        renderAccount();
      }
      return state.profile;
    }
    return p;
  } catch (err) {
    return null;
  }
}

function showEndScreen(result) {
  if (!result || state.end.shown) return;
  hideAllOverlays();
  resetInputs();
  state.overlay = null;
  state.end.pending = null;
  state.end.timer = 0;
  state.end.shown = true;
  state.end.result = result;
  state.lastFrame = performance.now();

  const win = result.result === 'win';
  els.endCard.className = `overlay-card end-card ${win ? 'win' : 'lose'}`;
  els.endKicker.textContent = win ? 'عملیات با پیروزی پایان یافت' : 'پایان عملیات';
  els.endTitle.textContent = win ? 'فاتح میدان' : 'حذف شدی';
  if (win) {
    els.endSub.textContent = `از میان ${faNum(result.totalPlayers)} مبارز، فقط تو زنده ماندی. جزیرهٔ خاکستر امشب مال توست.`;
  } else if (result.killedByZone) {
    els.endSub.textContent = 'زون تو را بلعید؛ دفعهٔ بعد زودتر به دایرهٔ امن برس.';
  } else if (result.killedBy) {
    els.endSub.textContent = `توسط ${result.killedBy} حذف شدی. انتقامت را در نبرد بعدی بگیر.`;
  } else {
    els.endSub.textContent = 'این بار شانس با تو نبود؛ دوباره تلاش کن.';
  }
  els.endScore.textContent = faNum(result.score, true);
  els.endRank.textContent = `رتبهٔ ${faNum(result.placement)} از ${faNum(result.totalPlayers)}`;
  els.endKills.textContent = faNum(result.kills);
  els.endDamage.textContent = faNum(result.damage, true);
  els.endSurvived.textContent = formatClockShort(result.survived);
  els.endAccuracy.textContent = faPercent(result.accuracy || 0);

  els.endBreakdown.replaceChildren();
  const parts = result.scoreParts || {};
  const items = [
    ['سهم رتبه', parts.placement || 0],
    ['حذف‌ها', parts.kills || 0],
    ['آسیب', parts.damage || 0],
    ['بقا', parts.survival || 0],
  ];
  for (const [label, value] of items) {
    const span = document.createElement('span');
    const b = document.createElement('b');
    b.textContent = faNum(value);
    span.append(b, document.createTextNode(label));
    els.endBreakdown.appendChild(span);
  }

  // Advance today's missions with this match.
  let missionInfo = null;
  try { missionInfo = recordMissionProgress(result); } catch (err) { missionInfo = null; }
  renderMissions();
  els.endMissions.replaceChildren();
  if (missionInfo && missionInfo.newlyCompleted.length) {
    for (const m of missionInfo.newlyCompleted) {
      const span = document.createElement('span');
      span.textContent = `ماموریت روزانه کامل شد: ${m.title} • جایزه‌ات را از بخش ماموریت‌ها بگیر`;
      els.endMissions.appendChild(span);
    }
    setTimeout(() => showToast(`${faNum(missionInfo.newlyCompleted.length)} ماموریت روزانه کامل شد!`), 700);
  }

  els.endSubmit.className = 'end-submit';
  els.endSubmitText.textContent = 'در حال ثبت رکورد در لیدربورد…';
  els.endScreen.classList.remove('hidden');

  state.audio.stopAmbient();
  state.audio.play(win ? 'victory' : 'defeat', { volume: 0.8 });
  const prevLevel = (state.profile || getProfile()).level || 1;
  state.profile = recordMatchResult(result);
  const newLevel = state.profile.level || 1;
  if (newLevel > prevLevel) setTimeout(() => showToast(`لول ${faNum(newLevel)} شدی!`), 2000);
  const earnedCoins = Math.max(10, Math.floor((result.score || 0) / 40) + (result.kills || 0) * 8 + (result.result === 'win' ? 150 : 0));
  state.profile = saveProfile({ coins: (state.profile.coins || 0) + earnedCoins });
  setTimeout(() => showToast(`+${faNum(earnedCoins)} سکه دریافت کردی`), 1200);

  const duelCtx = state.duel;
  stopDuelLive();
  state.duel = null;
  if (duelCtx) {
    submitDuelScore(duelCtx.id, result.score).then((d) => {
      const isChallenger = d.challengerId === state.profile.playerId;
      const mine = isChallenger ? d.challengerScore : d.opponentScore;
      const theirs = isChallenger ? d.opponentScore : d.challengerScore;
      const oppName = isChallenger ? d.opponentName : d.challengerName;
      let msg;
      if (d.status === 'finished' && mine != null && theirs != null) {
        if (mine > theirs) msg = `دوئل را بردی! ${faNum(mine)} به ${faNum(theirs)}`;
        else if (mine < theirs) msg = `دوئل را باختی ${faNum(mine)} به ${faNum(theirs)}`;
        else msg = `دوئل مساوی شد (${faNum(mine)})`;
      } else {
        msg = `امتیاز تو در دوئل ثبت شد: ${faNum(mine == null ? 0 : mine)} • منتظر ${oppName}`;
      }
      setTimeout(() => showToast(msg), 1800);
      refreshDuels();
    }).catch(() => {
      setTimeout(() => showToast('ثبت امتیاز دوئل ناموفق بود'), 1800);
    });
  }

  // Sync the new coin balance first so the refreshed board shows it at once.
  syncCoinsToServer().then((p) => submitScore({
    ...result,
    playerId: (p && p.playerId) || getProfile().playerId,
    coins: p && Number.isFinite(Number(p.coins)) ? Number(p.coins) : (state.profile.coins || 0),
  })).then((res) => {
    if (state.end.result !== result) return;
    if (res.ok) {
      els.endSubmit.className = 'end-submit ok';
      const rank = res.rank ? `رتبهٔ ${faNum(res.rank)}` : 'رکورد جدید';
      const total = res.total ? ` از ${faNum(res.total)}` : '';
      els.endSubmitText.textContent = `رکورد ثبت شد • ${rank}${total}`;
    } else {
      els.endSubmit.className = 'end-submit local';
      els.endSubmitText.textContent = 'اتصال به سرور برقرار نشد؛ رکورد به‌صورت محلی ذخیره شد';
    }
    refreshLeaderboard(true);
  }).catch(() => {
    if (state.end.result !== result) return;
    els.endSubmit.className = 'end-submit error';
    els.endSubmitText.textContent = 'ثبت رکورد ناموفق بود؛ دوباره تلاش کن';
  });
}

// ---------------------------------------------------------------------------
// Frame loop
// ---------------------------------------------------------------------------
function frame(now) {
  const rawDt = (now - state.lastFrame) / 1000 || 0.016;
  const dt = Math.min(0.05, Math.max(0.001, rawDt));
  state.lastFrame = now;

  if (state.screen === 'menu') {
    // The menu backdrop is ambient; on the light profile it only needs ~30fps.
    const minGap = state.quality === 'low' ? 30 : 0;
    if (state.menuRenderer && now - (state.lastMenuRender || 0) >= minGap) {
      state.lastMenuRender = now;
      state.menuRenderer.render(now);
    }
  } else if (state.screen === 'game' && state.game) {
    const g = state.game;
    const paused = state.overlay !== null || state.end.shown;
    if (!paused) {
      const input = buildInput();
      g.update(dt, input, { w: window.innerWidth, h: window.innerHeight });
      state.input.firePressed = false;
      updateHUD(g, dt, now);
      if (state.end.pending && state.end.timer && now >= state.end.timer && !state.end.shown) {
        showEndScreen(state.end.pending);
      }
    }
    // While an overlay or the end screen is open the canvas keeps its last
    // frame, so skip world rendering and HUD work until play resumes.
    if (!paused) {
      if (state.view3d && state.renderer3d) state.renderer3d.render(g, now / 1000);
      else state.renderer.render(g, now / 1000);
      const every = state.quality === 'low' ? 3 : 2;
      if (state.frameCount % every === 0) drawMinimap(els.minimapCanvas, state.miniBase, g, now / 1000);
      updateCrosshair(g, now);
    }
  }
  state.frameCount++;
  adaptQuality(rawDt);
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------------------
// Adaptive quality: if frames get slow, switch to cheaper effects and then
// lower the canvas resolution; raise it again when there is headroom.
// ---------------------------------------------------------------------------
function applyQuality() {
  const dprCap = state.isTouchDevice ? 1.5 : 2;
  for (const r of [state.renderer, state.menuRenderer, state.renderer3d]) {
    if (!r) continue;
    r.quality = state.quality;
    r.dprCap = dprCap;
    r.dprScale = state.dprScale;
  }
  resizeAll();
}

function adaptQuality(rawDt) {
  if (!(rawDt > 0) || rawDt > 0.25) return; // ignore tab-switch stalls
  const perf = state.perf;
  perf.acc += rawDt;
  perf.frames++;
  if (perf.frames < 40) return;
  const avg = perf.acc / perf.frames;
  perf.acc = 0;
  perf.frames = 0;
  if (avg > 0.024) {
    perf.low++; perf.high = 0;
    if (perf.low >= 2) {
      perf.low = 0;
      if (state.quality !== 'low') {
        state.quality = 'low';
        applyQuality();
      } else if (state.dprScale > 0.6) {
        state.dprScale = Math.max(0.6, state.dprScale - 0.15);
        applyQuality();
      }
    }
  } else if (avg < 0.0155) {
    perf.high++; perf.low = 0;
    if (perf.high >= 3 && state.dprScale < 1) {
      perf.high = 0;
      state.dprScale = Math.min(1, state.dprScale + 0.1);
      applyQuality();
    }
  } else {
    perf.low = 0; perf.high = 0;
  }
}

// ---------------------------------------------------------------------------
// Resize + boot
// ---------------------------------------------------------------------------
function resizeAll() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (state.menuRenderer) state.menuRenderer.resize(w, h);
  if (state.renderer) state.renderer.resize(w, h);
  if (state.renderer3d) state.renderer3d.resize(w, h);
  if (state.overlay === 'map' && state.game) drawTacticalMap(els.tacticalCanvas, state.terrain, state.game, performance.now() / 1000);
}

function pickTerrainScale() {
  const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  return coarse ? 0.55 : 0.7;
}

async function boot() {
  els.playBtn.disabled = true;
  state.profile = getProfile();
  state.selectedMode = GAME_MODES[state.profile.mode] ? state.profile.mode : 'classic';
  state.audio = new AudioEngine();
  state.audio.setMuted(state.profile.muted);
  updateSoundButtons();
  state.isTouchDevice = !!(
    (window.matchMedia && window.matchMedia('(pointer: coarse)').matches)
    || (navigator.maxTouchPoints > 0 && window.innerWidth <= 1024)
  );
  state.input.mouseX = window.innerWidth * 0.5;
  state.input.mouseY = window.innerHeight * 0.42;

  setupMenuUI();
  setupInput();
  setupTouch();
  renderModePicker();
  renderMissions();

  // Make sure the display fonts are ready before baking labels into the terrain.
  try {
    await Promise.all([
      document.fonts.load('800 58px "Barlow Condensed"'),
      document.fonts.load('700 30px "Vazirmatn"'),
      document.fonts.load('900 60px "Vazirmatn"'),
    ]);
    await document.fonts.ready;
  } catch (err) { /* fall back to system fonts */ }

  state.world = generateWorld(9931);
  state.terrain = buildTerrainCanvas(state.world, { scale: pickTerrainScale() });
  state.miniBase = makeMiniBase(state.terrain, 480);
  state.menuRenderer = new MenuRenderer(els.menuCanvas, state.terrain, state.world);
  state.renderer = new GameRenderer(els.gameCanvas, state.terrain, state.miniBase);
  try {
    state.renderer3d = new Renderer3D(els.gameCanvas3d, state.terrain, state.world);
  } catch (err) {
    state.renderer3d = null;
    console.warn('[ZONE99] 3D view unavailable', err);
  }
  state.view3d = !!(state.profile.view3d && state.renderer3d);
  renderViewToggle();
  // Phones and low-power machines start on the light quality profile.
  const coarse = state.isTouchDevice || !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  const lowEnd = coarse || (navigator.hardwareConcurrency || 8) <= 2 || (navigator.deviceMemory || 8) <= 2;
  state.quality = lowEnd ? 'low' : 'high';
  applyQuality();
  window.addEventListener('resize', resizeAll);
  window.addEventListener('orientationchange', () => { applyQuality(); setTimeout(applyQuality, 220); });
  document.addEventListener('fullscreenchange', resizeAll);
  // Reconnect the leaderboard as soon as the network or the tab comes back.
  window.addEventListener('online', () => refreshLeaderboard(true));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.board.offline) refreshLeaderboard(true);
  });

  renderMenuBoard();
  refreshLeaderboard(true);
  ensurePlayer().then((p) => { state.profile = p; renderAccount(); applyServerStateUI(); pingPlayer(); fetchCoinEventConfig(); }).catch(() => {});
  renderAccount();
  applyServerStateUI();
  fetchCoinEventConfig();
  fetchServerState();
  setInterval(() => { pingPlayer(); fetchCoinEventConfig(); }, 30000);
  setInterval(fetchServerState, 6000);

  els.playBtn.disabled = false;
  state.lastFrame = performance.now();
  requestAnimationFrame(frame);

  // Small debug surface for automated checks and curious players.
  window.__ZONE99__ = {
    get state() { return state; },
    get game() { return state.game; },
    startGame, exitToMenu, openPause, openMap, openLeaderboard, closeOverlay, refreshLeaderboard, showEndScreen,
    openMissions, selectMode, selectView, renderMissions,
  };
}

boot().catch((err) => {
  window.__ZONE99_BOOT_ERROR__ = { message: String((err && err.message) || err), stack: String((err && err.stack) || '') };
  console.error('[ZONE99] boot failed', err);
  els.playBtn.disabled = true;
  showToast('راه‌اندازی بازی ناموفق بود. صفحه را دوباره بارگذاری کن.');
});
