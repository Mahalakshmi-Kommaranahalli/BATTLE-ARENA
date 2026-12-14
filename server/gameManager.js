/**
 * Authoritative Game Manager:
 * Runs 60Hz simulation loop and 30Hz state broadcasts per active room.
 * Handles movement, obstacle collision, projectiles, power-ups, specials,
 * damage, respawns, scoring, and match termination.
 */

const {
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
  AVATARS,
  OBSTACLES,
  SPAWN_POINTS,
  POWERUP_SPAWN_POINTS,
  POWERUP_TYPES,
} = require('./gameConfig');
const database = require('../database/database');

const SIM_HZ = 60;
const SIM_DT = 1 / SIM_HZ;
const SIM_INTERVAL_MS = 1000 / SIM_HZ;
const BROADCAST_EVERY_N_TICKS = 2; // 30Hz network state updates

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function pointInRect(px, py, rect, pad = 0) {
  return (
    px >= rect.x - pad &&
    px <= rect.x + rect.w + pad &&
    py >= rect.y - pad &&
    py <= rect.y + rect.h + pad
  );
}

function resolveCircleObstacle(entity, radius, rect) {
  const closestX = clamp(entity.x, rect.x, rect.x + rect.w);
  const closestY = clamp(entity.y, rect.y, rect.y + rect.h);
  let dx = entity.x - closestX;
  let dy = entity.y - closestY;
  const distSq = dx * dx + dy * dy;

  if (distSq >= radius * radius) return;

  if (distSq > 0.0001) {
    const dist = Math.sqrt(distSq);
    const overlap = radius - dist;
    entity.x += (dx / dist) * overlap;
    entity.y += (dy / dist) * overlap;
  } else {
    // Center is inside the obstacle; push out along shortest axis
    const leftPen = entity.x - rect.x;
    const rightPen = rect.x + rect.w - entity.x;
    const topPen = entity.y - rect.y;
    const bottomPen = rect.y + rect.h - entity.y;
    const minPen = Math.min(leftPen, rightPen, topPen, bottomPen);
    if (minPen === leftPen) entity.x = rect.x - radius;
    else if (minPen === rightPen) entity.x = rect.x + rect.w + radius;
    else if (minPen === topPen) entity.y = rect.y - radius;
    else entity.y = rect.y + rect.h + radius;
  }
}

function resolveEntityCollisions(entity, radius) {
  for (const obs of OBSTACLES) {
    resolveCircleObstacle(entity, radius, obs);
  }
  entity.x = clamp(entity.x, radius, ARENA_WIDTH - radius);
  entity.y = clamp(entity.y, radius, ARENA_HEIGHT - radius);
}

class GameManager {
  constructor(io, roomManager) {
    this.io = io;
    this.roomManager = roomManager;
    /** @type {Map<string, object>} */
    this.activeGames = new Map();
  }

  startMatch(room) {
    if (!room) return null;
    this.stopMatch(room.code);

    const now = Date.now();
    const durationMs = (room.matchDurationSec || 120) * 1000;

    const players = new Map();
    const roomPlayers = Array.from(room.players.values());

    roomPlayers.forEach((rp, index) => {
      const spawn = SPAWN_POINTS[index % SPAWN_POINTS.length];
      const avatarCfg = AVATARS[rp.avatar] || AVATARS.striker;
      players.set(rp.playerId, {
        playerId: rp.playerId,
        nickname: rp.nickname,
        avatar: avatarCfg.id,
        x: spawn.x,
        y: spawn.y,
        vx: 0,
        vy: 0,
        angle: Math.atan2(ARENA_HEIGHT / 2 - spawn.y, ARENA_WIDTH / 2 - spawn.x),
        hp: MAX_HP,
        maxHp: MAX_HP,
        shield: 0,
        shieldUntil: 0,
        speedBoostUntil: 0,
        invulnUntil: now + SPAWN_INVULN_MS,
        alive: true,
        respawnAt: 0,
        kills: 0,
        deaths: 0,
        score: 0,
        streak: 0,
        lastFireAt: 0,
        lastSpecialAt: 0,
        input: {
          up: false,
          down: false,
          left: false,
          right: false,
          aimAngle: 0,
        },
      });
    });

    const game = {
      roomCode: room.code,
      startedAt: now,
      endAt: now + durationMs,
      durationSec: room.matchDurationSec || 120,
      tickCount: 0,
      nextProjId: 1,
      nextPowerupId: 1,
      lastPowerupSpawnAt: now - 3000, // Spawn first powerup shortly after start
      players,
      projectiles: [],
      powerups: [],
      intervalId: null,
      ended: false,
    };

    room.status = 'playing';
    room.rematchVotes.clear();
    room.game = game;

    game.intervalId = setInterval(() => {
      this._tick(game, room);
    }, SIM_INTERVAL_MS);

    this.activeGames.set(room.code, game);
    return game;
  }

  stopMatch(roomCode) {
    const game = this.activeGames.get(roomCode);
    if (game) {
      if (game.intervalId) {
        clearInterval(game.intervalId);
        game.intervalId = null;
      }
      this.activeGames.delete(roomCode);
    }
  }

  getGame(roomCode) {
    return this.activeGames.get(roomCode) || null;
  }

  getArenaInitPayload(room) {
    const game = this.getGame(room.code);
    return {
      roomCode: room.code,
      arena: {
        width: ARENA_WIDTH,
        height: ARENA_HEIGHT,
        obstacles: OBSTACLES,
        playerRadius: PLAYER_RADIUS,
      },
      avatars: AVATARS,
      durationSec: room.matchDurationSec,
      state: game ? this.serializeGameState(game) : null,
    };
  }

  updatePlayerInput(roomCode, playerId, input) {
    const game = this.activeGames.get(roomCode);
    if (!game || game.ended) return;
    const player = game.players.get(playerId);
    if (!player) return;

    player.input.up = Boolean(input.up);
    player.input.down = Boolean(input.down);
    player.input.left = Boolean(input.left);
    player.input.right = Boolean(input.right);

    if (typeof input.aimAngle === 'number' && Number.isFinite(input.aimAngle)) {
      player.input.aimAngle = input.aimAngle;
      if (player.alive) {
        player.angle = input.aimAngle;
      }
    }
  }

  handleAttack(roomCode, playerId, aimAngle) {
    const game = this.activeGames.get(roomCode);
    if (!game || game.ended) return null;
    const player = game.players.get(playerId);
    if (!player || !player.alive) return null;

    const now = Date.now();
    const avatar = AVATARS[player.avatar] || AVATARS.striker;
    if (now - player.lastFireAt < avatar.fireCooldownMs) {
      return null;
    }

    const angle =
      typeof aimAngle === 'number' && Number.isFinite(aimAngle) ? aimAngle : player.angle;
    player.angle = angle;
    player.lastFireAt = now;

    // Spawn bullet at weapon muzzle
    const muzzleDist = PLAYER_RADIUS + 8;
    const spawnX = player.x + Math.cos(angle) * muzzleDist;
    const spawnY = player.y + Math.sin(angle) * muzzleDist;

    // If muzzle is already inside an obstacle, trigger immediate spark without passing through wall
    const blockedAtMuzzle =
      spawnX <= 0 ||
      spawnX >= ARENA_WIDTH ||
      spawnY <= 0 ||
      spawnY >= ARENA_HEIGHT ||
      OBSTACLES.some((obs) => pointInRect(spawnX, spawnY, obs, PROJECTILE_RADIUS));

    if (blockedAtMuzzle) {
      this.io.to(roomCode).emit('playerAttack', {
        playerId,
        x: player.x,
        y: player.y,
        angle,
        color: avatar.color,
        blocked: true,
      });
      return null;
    }

    const proj = {
      id: game.nextProjId++,
      ownerId: playerId,
      x: spawnX,
      y: spawnY,
      vx: Math.cos(angle) * avatar.projSpeed,
      vy: Math.sin(angle) * avatar.projSpeed,
      damage: avatar.damage,
      color: avatar.color,
      expiresAt: now + PROJECTILE_LIFETIME_MS,
    };

    game.projectiles.push(proj);
    this.io.to(roomCode).emit('playerAttack', {
      playerId,
      x: spawnX,
      y: spawnY,
      angle,
      color: avatar.color,
      blocked: false,
    });
    return proj;
  }

  handleSpecial(roomCode, playerId, aimAngle) {
    const game = this.activeGames.get(roomCode);
    if (!game || game.ended) return null;
    const player = game.players.get(playerId);
    if (!player || !player.alive) return null;

    const now = Date.now();
    if (now - player.lastSpecialAt < SPECIAL_COOLDOWN_MS) {
      return null;
    }

    const angle =
      typeof aimAngle === 'number' && Number.isFinite(aimAngle) ? aimAngle : player.angle;
    player.angle = angle;
    player.lastSpecialAt = now;

    const avatar = AVATARS[player.avatar] || AVATARS.striker;
    const originX = player.x;
    const originY = player.y;

    if (player.avatar === 'striker') {
      // Dash Surge: stepped movement along aim/move vector + speed boost
      const dashDist = 175;
      const steps = 10;
      for (let i = 0; i < steps; i++) {
        player.x += (Math.cos(angle) * dashDist) / steps;
        player.y += (Math.sin(angle) * dashDist) / steps;
        resolveEntityCollisions(player, PLAYER_RADIUS);
      }
      player.speedBoostUntil = Math.max(player.speedBoostUntil, now + 2500);
    } else if (player.avatar === 'nova') {
      // Shockwave Pulse: 360 AoE damage + knockback
      const radius = 190;
      for (const other of game.players.values()) {
        if (other.playerId === player.playerId || !other.alive) continue;
        const dx = other.x - player.x;
        const dy = other.y - player.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= radius) {
          const nx = dist > 0.01 ? dx / dist : 1;
          const ny = dist > 0.01 ? dy / dist : 0;
          other.x += nx * 65;
          other.y += ny * 65;
          resolveEntityCollisions(other, PLAYER_RADIUS);
          this._applyDamage(game, other, player, 30, 'Shockwave Pulse', now);
        }
      }
    } else if (player.avatar === 'titan') {
      // Aegis Barrier: temporary shield
      player.shield = Math.min(MAX_SHIELD, player.shield + 45);
      player.shieldUntil = Math.max(player.shieldUntil, now + 6000);
    } else if (player.avatar === 'phantom') {
      // Phase Blink: warp forward safely out of obstacles + brief haste
      const blinkDist = 230;
      const steps = 12;
      let lastSafeX = player.x;
      let lastSafeY = player.y;
      for (let i = 1; i <= steps; i++) {
        const tx = originX + (Math.cos(angle) * blinkDist * i) / steps;
        const ty = originY + (Math.sin(angle) * blinkDist * i) / steps;
        const probe = { x: tx, y: ty };
        resolveEntityCollisions(probe, PLAYER_RADIUS);
        // Accept probe if it stays inside bounds
        lastSafeX = probe.x;
        lastSafeY = probe.y;
      }
      player.x = lastSafeX;
      player.y = lastSafeY;
      player.speedBoostUntil = Math.max(player.speedBoostUntil, now + 1800);
    }

    this.io.to(roomCode).emit('specialUsed', {
      playerId,
      avatar: player.avatar,
      specialName: avatar.specialName,
      fromX: originX,
      fromY: originY,
      toX: player.x,
      toY: player.y,
      color: avatar.color,
    });

    return true;
  }

  handlePlayerLeftMatch(room, removedPlayerId) {
    const game = this.activeGames.get(room.code);
    if (!game || game.ended) return;

    const gp = game.players.get(removedPlayerId);
    if (gp) {
      gp.alive = false;
      gp.hp = 0;
    }

    // If only 1 player remains in the room, finish the match cleanly
    if (room.players.size <= 1) {
      this._finishMatch(game, room, 'opponents_left');
    }
  }

  _tick(game, room) {
    if (game.ended) return;
    const now = Date.now();
    game.tickCount += 1;

    // 1. Check match timer expiry
    if (now >= game.endAt) {
      this._finishMatch(game, room, 'time_up');
      return;
    }

    // 2. Update players (movement, buffs, respawns)
    for (const p of game.players.values()) {
      // Expire shield if duration elapsed
      if (p.shield > 0 && p.shieldUntil > 0 && now >= p.shieldUntil) {
        p.shield = 0;
        p.shieldUntil = 0;
      }

      if (!p.alive) {
        p.vx = 0;
        p.vy = 0;
        if (now >= p.respawnAt) {
          this._respawnPlayer(game, p, now);
        }
        continue;
      }

      let mx = (p.input.right ? 1 : 0) - (p.input.left ? 1 : 0);
      let my = (p.input.down ? 1 : 0) - (p.input.up ? 1 : 0);
      const len = Math.hypot(mx, my);
      if (len > 0) {
        mx /= len;
        my /= len;
      }

      const avatar = AVATARS[p.avatar] || AVATARS.striker;
      const speedBoostMult = now < p.speedBoostUntil ? 1.45 : 1.0;
      const speed = BASE_SPEED * avatar.speedMult * speedBoostMult;

      p.vx = mx * speed;
      p.vy = my * speed;
      p.x += p.vx * SIM_DT;
      p.y += p.vy * SIM_DT;

      resolveEntityCollisions(p, PLAYER_RADIUS);

      // Power-up pickups
      for (let i = game.powerups.length - 1; i >= 0; i--) {
        const pu = game.powerups[i];
        const dist = Math.hypot(p.x - pu.x, p.y - pu.y);
        if (dist <= PLAYER_RADIUS + POWERUP_RADIUS) {
          this._applyPowerup(game, p, pu, now);
          game.powerups.splice(i, 1);
        }
      }
    }

    // 3. Update projectiles & check collisions
    for (let i = game.projectiles.length - 1; i >= 0; i--) {
      const proj = game.projectiles[i];
      if (now >= proj.expiresAt) {
        game.projectiles.splice(i, 1);
        continue;
      }

      proj.x += proj.vx * SIM_DT;
      proj.y += proj.vy * SIM_DT;

      // Arena boundary check
      if (
        proj.x < PROJECTILE_RADIUS ||
        proj.x > ARENA_WIDTH - PROJECTILE_RADIUS ||
        proj.y < PROJECTILE_RADIUS ||
        proj.y > ARENA_HEIGHT - PROJECTILE_RADIUS
      ) {
        game.projectiles.splice(i, 1);
        continue;
      }

      // Obstacle hit check
      let hitWall = false;
      for (const obs of OBSTACLES) {
        if (pointInRect(proj.x, proj.y, obs, PROJECTILE_RADIUS)) {
          hitWall = true;
          break;
        }
      }
      if (hitWall) {
        game.projectiles.splice(i, 1);
        continue;
      }

      // Player hit check
      let hitPlayer = false;
      for (const target of game.players.values()) {
        if (target.playerId === proj.ownerId || !target.alive) continue;
        const dist = Math.hypot(target.x - proj.x, target.y - proj.y);
        if (dist <= PLAYER_RADIUS + PROJECTILE_RADIUS) {
          const attacker = game.players.get(proj.ownerId) || null;
          this._applyDamage(game, target, attacker, proj.damage, 'Plasma Bolt', now);
          hitPlayer = true;
          break;
        }
      }
      if (hitPlayer) {
        game.projectiles.splice(i, 1);
      }
    }

    // 4. Spawn power-ups periodically
    if (
      game.powerups.length < MAX_POWERUPS &&
      now - game.lastPowerupSpawnAt >= POWERUP_SPAWN_INTERVAL_MS
    ) {
      this._spawnPowerup(game, now);
    }

    // 5. Broadcast authoritative state at 30Hz
    if (game.tickCount % BROADCAST_EVERY_N_TICKS === 0) {
      this.io.to(room.code).emit('gameState', this.serializeGameState(game));
    }
  }

  _respawnPlayer(game, player, now) {
    // Choose spawn point farthest from alive opponents
    let bestSpawn = SPAWN_POINTS[0];
    let bestMinDist = -1;

    for (const sp of SPAWN_POINTS) {
      let minDist = Infinity;
      for (const other of game.players.values()) {
        if (other.playerId === player.playerId || !other.alive) continue;
        const d = Math.hypot(other.x - sp.x, other.y - sp.y);
        if (d < minDist) minDist = d;
      }
      if (minDist > bestMinDist) {
        bestMinDist = minDist;
        bestSpawn = sp;
      }
    }

    player.x = bestSpawn.x;
    player.y = bestSpawn.y;
    player.hp = MAX_HP;
    player.shield = 0;
    player.shieldUntil = 0;
    player.speedBoostUntil = 0;
    player.invulnUntil = now + SPAWN_INVULN_MS;
    player.alive = true;
    player.respawnAt = 0;
  }

  _spawnPowerup(game, now) {
    const occupied = new Set(game.powerups.map((p) => `${p.x},${p.y}`));
    const available = POWERUP_SPAWN_POINTS.filter((pt) => !occupied.has(`${pt.x},${pt.y}`));
    if (available.length === 0) return;

    const spot = available[Math.floor(Math.random() * available.length)];
    const type = POWERUP_TYPES[Math.floor(Math.random() * POWERUP_TYPES.length)];
    game.powerups.push({
      id: game.nextPowerupId++,
      type,
      x: spot.x,
      y: spot.y,
    });
    game.lastPowerupSpawnAt = now;
  }

  _applyPowerup(game, player, pu, now) {
    if (pu.type === 'health') {
      player.hp = Math.min(MAX_HP, player.hp + 35);
    } else if (pu.type === 'speed') {
      player.speedBoostUntil = Math.max(player.speedBoostUntil, now + 6000);
    } else if (pu.type === 'shield') {
      player.shield = Math.min(MAX_SHIELD, player.shield + 50);
      player.shieldUntil = Math.max(player.shieldUntil, now + 7500);
    }
    player.score += 15;

    this.io.to(game.roomCode).emit('powerupCollected', {
      playerId: player.playerId,
      nickname: player.nickname,
      type: pu.type,
      x: pu.x,
      y: pu.y,
    });
  }

  _applyDamage(game, target, attacker, rawDamage, weaponName, now) {
    if (!target.alive || now < target.invulnUntil) return;

    const absorbed = Math.min(target.shield, rawDamage);
    target.shield -= absorbed;
    const hpDamage = rawDamage - absorbed;
    target.hp = Math.max(0, target.hp - hpDamage);

    this.io.to(game.roomCode).emit('playerHit', {
      targetId: target.playerId,
      attackerId: attacker ? attacker.playerId : null,
      damage: rawDamage,
      absorbed,
      hpDamage,
      remainingHp: target.hp,
      remainingShield: target.shield,
      x: target.x,
      y: target.y,
    });

    if (target.hp <= 0) {
      target.alive = false;
      target.hp = 0;
      target.shield = 0;
      target.shieldUntil = 0;
      target.deaths += 1;
      target.streak = 0;
      target.respawnAt = now + RESPAWN_TIME_MS;

      if (attacker && attacker.playerId !== target.playerId) {
        attacker.kills += 1;
        attacker.streak += 1;
        const streakBonus = attacker.streak >= 2 ? 25 : 0;
        attacker.score += 100 + streakBonus;
      }

      this.io.to(game.roomCode).emit('killFeed', {
        killerId: attacker ? attacker.playerId : null,
        killerName: attacker ? attacker.nickname : 'Arena',
        victimId: target.playerId,
        victimName: target.nickname,
        weapon: weaponName,
        streak: attacker ? attacker.streak : 0,
      });
    }
  }

  _finishMatch(game, room, reason) {
    if (game.ended) return;
    game.ended = true;
    this.stopMatch(room.code);

    room.status = 'finished';
    room.lastActivityAt = Date.now();

    const standings = Array.from(game.players.values())
      .map((p) => ({
        playerId: p.playerId,
        nickname: p.nickname,
        avatar: p.avatar,
        kills: p.kills,
        deaths: p.deaths,
        score: p.score,
      }))
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        if (b.kills !== a.kills) return b.kills - a.kills;
        return a.deaths - b.deaths;
      });

    const winner = standings[0] || null;

    // Persist results in SQLite leaderboard
    const dbEntries = standings.map((s, idx) => ({
      nickname: s.nickname,
      kills: s.kills,
      score: s.score,
      isWinner: idx === 0 && s.score >= 0,
    }));
    database.recordMatchResults(dbEntries);

    const leaderboard = database.getLeaderboard(15);

    this.io.to(room.code).emit('gameOver', {
      roomCode: room.code,
      reason,
      winner,
      standings,
      leaderboard,
    });
  }

  serializeGameState(game) {
    const now = Date.now();
    const timeLeftMs = Math.max(0, game.endAt - now);

    return {
      t: now,
      timeLeftSec: Math.ceil(timeLeftMs / 1000),
      players: Array.from(game.players.values()).map((p) => ({
        id: p.playerId,
        nickname: p.nickname,
        avatar: p.avatar,
        x: Math.round(p.x * 10) / 10,
        y: Math.round(p.y * 10) / 10,
        vx: Math.round(p.vx),
        vy: Math.round(p.vy),
        angle: Math.round(p.angle * 1000) / 1000,
        hp: p.hp,
        maxHp: p.maxHp,
        shield: p.shield,
        alive: p.alive,
        invuln: now < p.invulnUntil,
        speedBoost: now < p.speedBoostUntil,
        kills: p.kills,
        deaths: p.deaths,
        score: p.score,
        specialCdMs: Math.max(0, SPECIAL_COOLDOWN_MS - (now - p.lastSpecialAt)),
        specialMaxCdMs: SPECIAL_COOLDOWN_MS,
        respawnMs: p.alive ? 0 : Math.max(0, p.respawnAt - now),
      })),
      projectiles: game.projectiles.map((pr) => ({
        id: pr.id,
        ownerId: pr.ownerId,
        x: Math.round(pr.x * 10) / 10,
        y: Math.round(pr.y * 10) / 10,
        vx: Math.round(pr.vx),
        vy: Math.round(pr.vy),
        color: pr.color,
      })),
      powerups: game.powerups.map((pu) => ({
        id: pu.id,
        type: pu.type,
        x: pu.x,
        y: pu.y,
      })),
    };
  }
}

module.exports = GameManager;
