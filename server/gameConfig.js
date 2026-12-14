/**
 * Shared authoritative game configuration and arena geometry.
 * Used by both server simulation and exported to clients via API / match init
 * so obstacles, avatars, and constants always stay in sync.
 */

const ARENA_WIDTH = 1600;
const ARENA_HEIGHT = 1000;

const PLAYER_RADIUS = 22;
const MAX_HP = 100;
const MAX_SHIELD = 60;
const BASE_SPEED = 260; // world pixels per second
const RESPAWN_TIME_MS = 3000;
const SPAWN_INVULN_MS = 1600;

const PROJECTILE_RADIUS = 6;
const PROJECTILE_LIFETIME_MS = 1500;

const SPECIAL_COOLDOWN_MS = 6500;

const MAX_POWERUPS = 5;
const POWERUP_SPAWN_INTERVAL_MS = 6000;
const POWERUP_RADIUS = 18;

const MAX_ROOM_PLAYERS = 4;
const DEFAULT_MATCH_DURATION_SEC = 120;
const ALLOWED_MATCH_DURATIONS = [90, 120, 180];

const AVATARS = {
  striker: {
    id: 'striker',
    name: 'Striker',
    title: 'Cyber Vanguard',
    color: '#00f0ff',
    secondary: '#0066ff',
    specialName: 'Dash Surge',
    specialDesc: 'Burst dash forward + 2.5s speed boost',
    speedMult: 1.0,
    damage: 20,
    fireCooldownMs: 250,
    projSpeed: 720,
  },
  nova: {
    id: 'nova',
    name: 'Nova',
    title: 'Arcane Weaver',
    color: '#c04dff',
    secondary: '#ff2a85',
    specialName: 'Shockwave Pulse',
    specialDesc: '360° plasma nova dealing 30 AoE dmg + knockback',
    speedMult: 1.0,
    damage: 20,
    fireCooldownMs: 270,
    projSpeed: 690,
  },
  titan: {
    id: 'titan',
    name: 'Titan',
    title: 'Heavy Enforcer',
    color: '#ffb800',
    secondary: '#ff4d00',
    specialName: 'Aegis Barrier',
    specialDesc: 'Activates +45 energy shield for 6 seconds',
    speedMult: 0.96,
    damage: 24,
    fireCooldownMs: 310,
    projSpeed: 660,
  },
  phantom: {
    id: 'phantom',
    name: 'Phantom',
    title: 'Shadow Assassin',
    color: '#00ff9d',
    secondary: '#00c3ff',
    specialName: 'Phase Blink',
    specialDesc: 'Instant warp ahead + brief stealth haste',
    speedMult: 1.05,
    damage: 18,
    fireCooldownMs: 220,
    projSpeed: 780,
  },
};

const OBSTACLES = [
  // Center cyber monolith
  { x: 740, y: 440, w: 120, h: 120, label: 'CORE' },
  // Four tactical corner pillars
  { x: 450, y: 230, w: 95, h: 95 },
  { x: 1055, y: 230, w: 95, h: 95 },
  { x: 450, y: 675, w: 95, h: 95 },
  { x: 1055, y: 675, w: 95, h: 95 },
  // Left & Right shield walls
  { x: 210, y: 420, w: 48, h: 160 },
  { x: 1342, y: 420, w: 48, h: 160 },
  // Top & Bottom bunker bars
  { x: 720, y: 135, w: 160, h: 44 },
  { x: 720, y: 821, w: 160, h: 44 },
];

const SPAWN_POINTS = [
  { x: 110, y: 110 },
  { x: 1490, y: 110 },
  { x: 110, y: 890 },
  { x: 1490, y: 890 },
  { x: 800, y: 75 },
  { x: 800, y: 925 },
];

const POWERUP_SPAWN_POINTS = [
  { x: 340, y: 170 },
  { x: 1260, y: 170 },
  { x: 340, y: 830 },
  { x: 1260, y: 830 },
  { x: 580, y: 500 },
  { x: 1020, y: 500 },
  { x: 800, y: 290 },
  { x: 800, y: 710 },
];

const POWERUP_TYPES = ['health', 'speed', 'shield'];

function sanitizeNickname(raw) {
  if (typeof raw !== 'string') return '';
  // Strip control chars, angle brackets, and collapse spaces
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f<>`"'\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16);
  return cleaned;
}

function isValidRoomCode(code) {
  return typeof code === 'string' && /^[A-Z2-9]{6}$/.test(code.trim().toUpperCase());
}

module.exports = {
  ARENA_WIDTH,
  ARENA_HEIGHT,
  PLAYER_RADIUS,
  MAX_HP,
  MAX_SHIELD,
  BASE_SPEED,
  RESPAWN_TIME_MS,
  SPAWN_INVULN_MS,
  PROJECTILE_RADIUS,
  PROJECTILE_LIFETIME_MS,
  SPECIAL_COOLDOWN_MS,
  MAX_POWERUPS,
  POWERUP_SPAWN_INTERVAL_MS,
  POWERUP_RADIUS,
  MAX_ROOM_PLAYERS,
  DEFAULT_MATCH_DURATION_SEC,
  ALLOWED_MATCH_DURATIONS,
  AVATARS,
  OBSTACLES,
  SPAWN_POINTS,
  POWERUP_SPAWN_POINTS,
  POWERUP_TYPES,
  sanitizeNickname,
  isValidRoomCode,
};
