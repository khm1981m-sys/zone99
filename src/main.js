// ---------------------------------------------------------------------------
// ZONE//99 β€” application shell: menu, HUD, input, overlays, leaderboard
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
  'chatOverlay', 'chatCloseBtn', 'chatMessages', 'chatInput', 'chatSendBtn',
  'friendAddForm', 'friendIdInput', 'friendAddBtn', 'friendsList', 'friendsStatus', 'duelsList', 'duelsStatus', 'duelBar',
  'accountPasswordForm', 'accountPasswordInput', 'accountCurrentPasswordInput', 'accountPasswordSaveBtn',
  'accountRecoverForm', 'recoverIdInput', 'recoverPasswordInput', 'recoverBtn',
  'accountPanel', 'accountKind', 'accountName', 'accountLevel', 'accountXpBar', 'accountXpText', 'playerIdText', 'copyPlayerIdBtn', 'guestLoginBtn',
  'friendsBtn', 'accountCoins', 'shopBtn', 'chatBtn', 'supportBtn', 'coinEventBtn', 'coinEventStatus', 'viewToggle',
  'coinEventOverlay', 'coinEventCloseBtn', 'coinEventKillsInput', 'coinEventCoinsInput', 'coinEventSaveBtn', 'coinEventHud',
];
const els = {};
for (const id of IDS) els[id] = document.getElementById(id);

const ICON_SOUND_ON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 -®ιάjΧ