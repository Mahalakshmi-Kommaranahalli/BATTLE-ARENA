/**
 * Room Manager: Handles room creation, matchmaking, validation,
 * player sessions across page transitions, host migration, and cleanup.
 */

const {
  AVATARS,
  MAX_ROOM_PLAYERS,
  DEFAULT_MATCH_DURATION_SEC,
  ALLOWED_MATCH_DURATIONS,
  sanitizeNickname,
  isValidRoomCode,
} = require('./gameConfig');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_IDLE_TTL_MS = 1000 * 60 * 30; // 30 minutes
const LOBBY_DISCONNECT_GRACE_MS = 3500;
const GAME_DISCONNECT_GRACE_MS = 5000;

class RoomManager {
  constructor() {
    /** @type {Map<string, object>} */
    this.rooms = new Map();
    /** @type {Map<string, { roomCode: string, playerId: string }>} */
    this.socketIndex = new Map();
  }

  generateRoomCode() {
    let code = '';
    for (let attempt = 0; attempt < 50; attempt++) {
      code = '';
      for (let i = 0; i < 6; i++) {
        code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    throw new Error('Failed to generate unique room code');
  }

  validateAvatar(avatarId) {
    if (typeof avatarId === 'string' && AVATARS[avatarId]) {
      return avatarId;
    }
    return 'striker';
  }

  createRoom({ playerId, socketId, nickname, avatar, isPublic = false }) {
    const cleanNick = sanitizeNickname(nickname);
    if (!cleanNick || cleanNick.length < 2) {
      return { error: 'Nickname must be between 2 and 16 characters.' };
    }
    if (!playerId || typeof playerId !== 'string') {
      return { error: 'Invalid player session ID.' };
    }

    // Remove socket from any previous room mapping first
    this.detachSocketOnly(socketId);

    const code = this.generateRoomCode();
    const now = Date.now();
    const room = {
      code,
      isPublic: Boolean(isPublic),
      status: 'waiting', // 'waiting' | 'playing' | 'finished'
      hostId: playerId,
      matchDurationSec: DEFAULT_MATCH_DURATION_SEC,
      players: new Map(),
      rematchVotes: new Set(),
      game: null,
      createdAt: now,
      lastActivityAt: now,
    };

    const player = {
      playerId,
      socketId,
      nickname: cleanNick,
      avatar: this.validateAvatar(avatar),
      ready: false,
      connected: true,
      transitioning: false,
      disconnectTimer: null,
      joinedAt: now,
    };

    room.players.set(playerId, player);
    this.rooms.set(code, room);
    this.socketIndex.set(socketId, { roomCode: code, playerId });

    return { room, player, reconnected: false };
  }

  joinRoom({ roomCode, playerId, socketId, nickname, avatar }) {
    if (!isValidRoomCode(roomCode)) {
      return { error: 'Invalid room code. Must be 6 letters/numbers.' };
    }
    if (!playerId || typeof playerId !== 'string') {
      return { error: 'Invalid player session ID.' };
    }

    const code = roomCode.trim().toUpperCase();
    const room = this.rooms.get(code);
    if (!room) {
      return { error: `Room "${code}" not found or has expired.` };
    }

    // Check if this playerId is already part of this room (page navigation or reconnect)
    const existing = room.players.get(playerId);
    if (existing) {
      // Prevent hijacking an actively connected different socket unless transitioning
      if (existing.disconnectTimer) {
        clearTimeout(existing.disconnectTimer);
        existing.disconnectTimer = null;
      }
      if (existing.socketId && existing.socketId !== socketId) {
        this.socketIndex.delete(existing.socketId);
      }
      existing.socketId = socketId;
      existing.connected = true;
      existing.transitioning = false;

      if (room.status === 'waiting') {
        const cleanNick = sanitizeNickname(nickname);
        if (cleanNick && cleanNick.length >= 2) {
          existing.nickname = cleanNick;
        }
        if (avatar) {
          existing.avatar = this.validateAvatar(avatar);
        }
      }

      room.lastActivityAt = Date.now();
      this.socketIndex.set(socketId, { roomCode: code, playerId });
      return { room, player: existing, reconnected: true };
    }

    // New player joining
    const cleanNick = sanitizeNickname(nickname);
    if (!cleanNick || cleanNick.length < 2) {
      return { error: 'Nickname must be between 2 and 16 characters.' };
    }
    if (room.status !== 'waiting') {
      return { error: 'This match is already in progress.' };
    }
    if (room.players.size >= MAX_ROOM_PLAYERS) {
      return { error: `Room "${code}" is full (${MAX_ROOM_PLAYERS}/${MAX_ROOM_PLAYERS} players).` };
    }

    // Ensure unique display nickname in room if duplicate
    let finalNick = cleanNick;
    const existingNicks = new Set(
      Array.from(room.players.values()).map((p) => p.nickname.toLowerCase())
    );
    if (existingNicks.has(finalNick.toLowerCase())) {
      let suffix = 2;
      while (existingNicks.has(`${cleanNick.slice(0, 14)}#${suffix}`.toLowerCase())) {
        suffix++;
      }
      finalNick = `${cleanNick.slice(0, 14)}#${suffix}`;
    }

    this.detachSocketOnly(socketId);

    const player = {
      playerId,
      socketId,
      nickname: finalNick,
      avatar: this.validateAvatar(avatar),
      ready: false,
      connected: true,
      transitioning: false,
      disconnectTimer: null,
      joinedAt: Date.now(),
    };

    room.players.set(playerId, player);
    room.lastActivityAt = Date.now();
    this.socketIndex.set(socketId, { roomCode: code, playerId });

    return { room, player, reconnected: false };
  }

  findOrCreateQuickMatch({ playerId, socketId, nickname, avatar }) {
    const cleanNick = sanitizeNickname(nickname);
    if (!cleanNick || cleanNick.length < 2) {
      return { error: 'Nickname must be between 2 and 16 characters.' };
    }

    // Find an open public waiting room with space
    for (const room of this.rooms.values()) {
      if (
        room.isPublic &&
        room.status === 'waiting' &&
        room.players.size < MAX_ROOM_PLAYERS &&
        !room.players.has(playerId)
      ) {
        return this.joinRoom({
          roomCode: room.code,
          playerId,
          socketId,
          nickname: cleanNick,
          avatar,
        });
      }
    }

    // Otherwise create a new public room
    return this.createRoom({
      playerId,
      socketId,
      nickname: cleanNick,
      avatar,
      isPublic: true,
    });
  }

  getRoomBySocket(socketId) {
    const link = this.socketIndex.get(socketId);
    if (!link) return null;
    const room = this.rooms.get(link.roomCode);
    if (!room) {
      this.socketIndex.delete(socketId);
      return null;
    }
    const player = room.players.get(link.playerId);
    if (!player) {
      this.socketIndex.delete(socketId);
      return null;
    }
    return { room, player, playerId: link.playerId };
  }

  getRoom(roomCode) {
    if (!roomCode) return null;
    return this.rooms.get(String(roomCode).trim().toUpperCase()) || null;
  }

  setPlayerReady(roomCode, playerId, ready) {
    const room = this.getRoom(roomCode);
    if (!room || room.status !== 'waiting') return null;
    const player = room.players.get(playerId);
    if (!player) return null;
    player.ready = Boolean(ready);
    room.lastActivityAt = Date.now();
    return { room, player };
  }

  setPlayerAvatar(roomCode, playerId, avatar) {
    const room = this.getRoom(roomCode);
    if (!room || room.status !== 'waiting') return null;
    const player = room.players.get(playerId);
    if (!player) return null;
    player.avatar = this.validateAvatar(avatar);
    room.lastActivityAt = Date.now();
    return { room, player };
  }

  setMatchDuration(roomCode, playerId, durationSec) {
    const room = this.getRoom(roomCode);
    if (!room || room.status !== 'waiting') return { error: 'Cannot change settings right now.' };
    if (room.hostId !== playerId) return { error: 'Only the room host can change match settings.' };
    const parsed = Number(durationSec);
    if (!ALLOWED_MATCH_DURATIONS.includes(parsed)) {
      return { error: 'Invalid match duration.' };
    }
    room.matchDurationSec = parsed;
    room.lastActivityAt = Date.now();
    return { room };
  }

  canStartGame(room) {
    if (!room) return { ok: false, reason: 'Room not found.' };
    if (room.status !== 'waiting') return { ok: false, reason: 'Match already started.' };
    const players = Array.from(room.players.values());
    if (players.length < 2) {
      return { ok: false, reason: 'At least 2 players are required to start a match.' };
    }
    const notReady = players.filter((p) => !p.ready);
    if (notReady.length > 0) {
      return {
        ok: false,
        reason: `Waiting for ${notReady.map((p) => p.nickname).join(', ')} to be ready.`,
      };
    }
    return { ok: true };
  }

  markTransitioning(socketId) {
    const info = this.getRoomBySocket(socketId);
    if (!info) return;
    info.player.transitioning = true;
  }

  detachSocketOnly(socketId) {
    const existing = this.socketIndex.get(socketId);
    if (existing) {
      this.socketIndex.delete(socketId);
    }
  }

  /**
   * Immediately removes a player from their room (explicit leave).
   */
  removePlayerImmediately(socketId) {
    const info = this.getRoomBySocket(socketId);
    if (!info) return null;
    return this._removePlayerFromRoom(info.room, info.player);
  }

  /**
   * Handles unexpected socket disconnect with a short grace period so
   * page navigation (`lobby.html` -> `game.html`) or brief hiccups seamlessly reconnect.
   */
  scheduleDisconnect(socketId, onTimeout) {
    const info = this.getRoomBySocket(socketId);
    if (!info) return null;

    const { room, player } = info;
    this.socketIndex.delete(socketId);

    // If socket was already replaced by a newer connection, ignore
    if (player.socketId !== socketId) return null;

    player.connected = false;
    if (player.disconnectTimer) {
      clearTimeout(player.disconnectTimer);
    }

    const graceMs =
      room.status === 'playing' || player.transitioning
        ? GAME_DISCONNECT_GRACE_MS
        : LOBBY_DISCONNECT_GRACE_MS;

    player.disconnectTimer = setTimeout(() => {
      player.disconnectTimer = null;
      // Re-check if they reconnected in the meantime
      if (player.connected) return;
      const result = this._removePlayerFromRoom(room, player);
      if (typeof onTimeout === 'function' && result) {
        onTimeout(result);
      }
    }, graceMs);

    return { room, player };
  }

  _removePlayerFromRoom(room, player) {
    if (player.disconnectTimer) {
      clearTimeout(player.disconnectTimer);
      player.disconnectTimer = null;
    }
    if (player.socketId) {
      const linked = this.socketIndex.get(player.socketId);
      if (linked && linked.playerId === player.playerId) {
        this.socketIndex.delete(player.socketId);
      }
    }

    const removedPlayer = {
      playerId: player.playerId,
      nickname: player.nickname,
      avatar: player.avatar,
    };

    room.players.delete(player.playerId);
    room.rematchVotes.delete(player.playerId);
    room.lastActivityAt = Date.now();

    let newHostId = null;
    if (room.players.size === 0) {
      this.rooms.delete(room.code);
      return { room, removedPlayer, roomDeleted: true, newHostId: null };
    }

    if (room.hostId === player.playerId) {
      const nextHost = room.players.values().next().value;
      room.hostId = nextHost.playerId;
      newHostId = nextHost.playerId;
    }

    return { room, removedPlayer, roomDeleted: false, newHostId };
  }

  serializeRoom(room) {
    if (!room) return null;
    return {
      code: room.code,
      isPublic: room.isPublic,
      status: room.status,
      hostId: room.hostId,
      matchDurationSec: room.matchDurationSec,
      maxPlayers: MAX_ROOM_PLAYERS,
      rematchVotes: Array.from(room.rematchVotes),
      players: Array.from(room.players.values()).map((p) => ({
        playerId: p.playerId,
        nickname: p.nickname,
        avatar: p.avatar,
        ready: p.ready,
        connected: p.connected,
        isHost: p.playerId === room.hostId,
      })),
    };
  }

  cleanupExpiredRooms(onRoomExpired) {
    const now = Date.now();
    for (const [code, room] of this.rooms.entries()) {
      if (room.players.size === 0 || now - room.lastActivityAt > ROOM_IDLE_TTL_MS) {
        for (const p of room.players.values()) {
          if (p.disconnectTimer) clearTimeout(p.disconnectTimer);
          if (p.socketId) this.socketIndex.delete(p.socketId);
        }
        if (typeof onRoomExpired === 'function') {
          onRoomExpired(room);
        }
        this.rooms.delete(code);
      }
    }
  }
}

module.exports = RoomManager;
