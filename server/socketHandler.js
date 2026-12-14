/**
 * Socket.IO Event Handler:
 * Validates all incoming events, enforces per-socket rate limiting,
 * manages room transitions, lobby chat, authoritative game inputs,
 * latency pings, rematches, and graceful disconnections.
 */

const { sanitizeNickname } = require('./gameConfig');

function createRateLimiter() {
  const buckets = new Map();
  return function allow(key, maxCount, windowMs) {
    const now = Date.now();
    let b = buckets.get(key);
    if (!b || now >= b.resetAt) {
      b = { count: 0, resetAt: now + windowMs };
      buckets.set(key, b);
    }
    b.count += 1;
    return b.count <= maxCount;
  };
}

function registerSocketHandlers(io, roomManager, gameManager) {
  function broadcastOnlineCount() {
    io.emit('onlineCount', { count: io.engine.clientsCount });
  }

  // Periodically clean up idle/empty rooms every 60 seconds
  const cleanupTimer = setInterval(() => {
    roomManager.cleanupExpiredRooms((room) => {
      gameManager.stopMatch(room.code);
    });
  }, 60 * 1000);

  io.on('connection', (socket) => {
    const allow = createRateLimiter();
    broadcastOnlineCount();

    function sendError(ack, message) {
      if (typeof ack === 'function') {
        ack({ ok: false, error: message });
      } else {
        socket.emit('errorMessage', { message });
      }
    }

    function sendSuccess(ack, payload = {}) {
      if (typeof ack === 'function') {
        ack({ ok: true, ...payload });
      }
    }

    function resolveAck(arg1, arg2) {
      if (typeof arg1 === 'function') return arg1;
      if (typeof arg2 === 'function') return arg2;
      return null;
    }

    socket.on('getOnlineCount', (arg1, arg2) => {
      sendSuccess(resolveAck(arg1, arg2), { count: io.engine.clientsCount });
    });

    socket.on('createRoom', (payload = {}, ack) => {
      if (!allow('roomAction', 10, 10000)) {
        return sendError(ack, 'Too many requests. Please wait a moment.');
      }
      const res = roomManager.createRoom({
        playerId: payload.playerId,
        socketId: socket.id,
        nickname: payload.nickname,
        avatar: payload.avatar,
        isPublic: Boolean(payload.isPublic),
      });
      if (res.error) return sendError(ack, res.error);

      socket.join(res.room.code);
      const serialized = roomManager.serializeRoom(res.room);
      sendSuccess(ack, { room: serialized, playerId: res.player.playerId });
    });

    socket.on('quickMatch', (payload = {}, ack) => {
      if (!allow('roomAction', 10, 10000)) {
        return sendError(ack, 'Too many requests. Please wait a moment.');
      }
      const res = roomManager.findOrCreateQuickMatch({
        playerId: payload.playerId,
        socketId: socket.id,
        nickname: payload.nickname,
        avatar: payload.avatar,
      });
      if (res.error) return sendError(ack, res.error);

      socket.join(res.room.code);
      const serialized = roomManager.serializeRoom(res.room);
      if (!res.reconnected) {
        socket.to(res.room.code).emit('playerJoined', {
          player: {
            playerId: res.player.playerId,
            nickname: res.player.nickname,
            avatar: res.player.avatar,
          },
          room: serialized,
        });
      }
      io.to(res.room.code).emit('roomUpdate', serialized);
      sendSuccess(ack, { room: serialized, playerId: res.player.playerId });
    });

    socket.on('joinRoom', (payload = {}, ack) => {
      if (!allow('roomAction', 15, 10000)) {
        return sendError(ack, 'Too many requests. Please wait a moment.');
      }
      const res = roomManager.joinRoom({
        roomCode: payload.roomCode,
        playerId: payload.playerId,
        socketId: socket.id,
        nickname: payload.nickname,
        avatar: payload.avatar,
      });
      if (res.error) return sendError(ack, res.error);

      socket.join(res.room.code);
      const serialized = roomManager.serializeRoom(res.room);

      if (!res.reconnected) {
        socket.to(res.room.code).emit('playerJoined', {
          player: {
            playerId: res.player.playerId,
            nickname: res.player.nickname,
            avatar: res.player.avatar,
          },
          room: serialized,
        });
      }
      io.to(res.room.code).emit('roomUpdate', serialized);
      sendSuccess(ack, {
        room: serialized,
        playerId: res.player.playerId,
        reconnected: res.reconnected,
      });
    });

    socket.on('playerReady', (payload = {}, ack) => {
      if (!allow('lobbyAction', 20, 5000)) {
        return sendError(ack, 'Slow down a little.');
      }
      const info = roomManager.getRoomBySocket(socket.id);
      if (!info) return sendError(ack, 'You are not in a room.');

      const res = roomManager.setPlayerReady(info.room.code, info.playerId, payload.ready);
      if (!res) return sendError(ack, 'Could not update ready state.');

      const serialized = roomManager.serializeRoom(res.room);
      io.to(res.room.code).emit('roomUpdate', serialized);
      sendSuccess(ack, { room: serialized });
    });

    socket.on('changeAvatar', (payload = {}, ack) => {
      if (!allow('lobbyAction', 20, 5000)) {
        return sendError(ack, 'Slow down a little.');
      }
      const info = roomManager.getRoomBySocket(socket.id);
      if (!info) return sendError(ack, 'You are not in a room.');

      const res = roomManager.setPlayerAvatar(info.room.code, info.playerId, payload.avatar);
      if (!res) return sendError(ack, 'Cannot change avatar during a match.');

      const serialized = roomManager.serializeRoom(res.room);
      io.to(res.room.code).emit('roomUpdate', serialized);
      sendSuccess(ack, { room: serialized });
    });

    socket.on('updateRoomSettings', (payload = {}, ack) => {
      if (!allow('lobbyAction', 15, 5000)) {
        return sendError(ack, 'Slow down a little.');
      }
      const info = roomManager.getRoomBySocket(socket.id);
      if (!info) return sendError(ack, 'You are not in a room.');

      const res = roomManager.setMatchDuration(
        info.room.code,
        info.playerId,
        payload.matchDurationSec
      );
      if (res.error) return sendError(ack, res.error);

      const serialized = roomManager.serializeRoom(res.room);
      io.to(res.room.code).emit('roomUpdate', serialized);
      sendSuccess(ack, { room: serialized });
    });

    socket.on('lobbyChat', (payload = {}, ack) => {
      if (!allow('chat', 6, 4000)) {
        return sendError(ack, 'You are sending messages too quickly.');
      }
      const info = roomManager.getRoomBySocket(socket.id);
      if (!info) return sendError(ack, 'You are not in a room.');

      const text = sanitizeNickname(String(payload.message || '')).slice(0, 120);
      if (!text) return sendError(ack, 'Empty message.');

      io.to(info.room.code).emit('lobbyChat', {
        playerId: info.playerId,
        nickname: info.player.nickname,
        avatar: info.player.avatar,
        message: text,
        timestamp: Date.now(),
      });
      sendSuccess(ack);
    });

    socket.on('startGame', (_, ack) => {
      if (!allow('startGame', 5, 5000)) {
        return sendError(ack, 'Please wait...');
      }
      const info = roomManager.getRoomBySocket(socket.id);
      if (!info) return sendError(ack, 'You are not in a room.');

      const { room, playerId } = info;
      if (room.hostId !== playerId) {
        return sendError(ack, 'Only the room host can start the match.');
      }

      const check = roomManager.canStartGame(room);
      if (!check.ok) {
        return sendError(ack, check.reason);
      }

      // Mark all connected lobby players as transitioning to game.html
      for (const p of room.players.values()) {
        p.transitioning = true;
      }

      gameManager.startMatch(room);
      const initPayload = gameManager.getArenaInitPayload(room);
      io.to(room.code).emit('startGame', initPayload);
      sendSuccess(ack, { roomCode: room.code });
    });

    socket.on('joinGameSession', (payload = {}, ack) => {
      const res = roomManager.joinRoom({
        roomCode: payload.roomCode,
        playerId: payload.playerId,
        socketId: socket.id,
        nickname: payload.nickname,
        avatar: payload.avatar,
      });

      if (res.error) return sendError(ack, res.error);
      socket.join(res.room.code);

      if (res.room.status !== 'playing' && res.room.status !== 'finished') {
        return sendError(ack, 'Match has not started yet.');
      }

      const initPayload = gameManager.getArenaInitPayload(res.room);
      const serialized = roomManager.serializeRoom(res.room);
      io.to(res.room.code).emit('roomUpdate', serialized);
      sendSuccess(ack, {
        ...initPayload,
        room: serialized,
        playerId: res.player.playerId,
      });
    });

    socket.on('playerMove', (payload = {}) => {
      if (!allow('move', 80, 1000)) return;
      const info = roomManager.getRoomBySocket(socket.id);
      if (!info || info.room.status !== 'playing') return;
      gameManager.updatePlayerInput(info.room.code, info.playerId, payload);
    });

    socket.on('playerAttack', (payload = {}) => {
      if (!allow('attack', 14, 1000)) return;
      const info = roomManager.getRoomBySocket(socket.id);
      if (!info || info.room.status !== 'playing') return;
      gameManager.handleAttack(info.room.code, info.playerId, payload.aimAngle);
    });

    socket.on('playerSpecial', (payload = {}) => {
      if (!allow('special', 4, 1000)) return;
      const info = roomManager.getRoomBySocket(socket.id);
      if (!info || info.room.status !== 'playing') return;
      gameManager.handleSpecial(info.room.code, info.playerId, payload.aimAngle);
    });

    socket.on('pingCheck', (clientTs, ack) => {
      if (typeof ack === 'function') {
        ack(clientTs);
      }
    });

    socket.on('restartGame', (_, ack) => {
      if (!allow('restart', 6, 5000)) {
        return sendError(ack, 'Please wait...');
      }
      const info = roomManager.getRoomBySocket(socket.id);
      if (!info) return sendError(ack, 'Room not found.');

      const { room, playerId } = info;
      if (room.status !== 'finished') {
        return sendError(ack, 'Match is still running.');
      }

      if (room.players.size < 2) {
        return sendError(ack, 'Need at least 2 players for a rematch.');
      }

      room.rematchVotes.add(playerId);
      const votes = Array.from(room.rematchVotes);
      const total = room.players.size;

      io.to(room.code).emit('rematchUpdate', {
        votes,
        total,
      });

      // Start rematch when all players vote OR host forces restart when >= 2 players exist
      if (room.rematchVotes.size >= total) {
        gameManager.startMatch(room);
        const initPayload = gameManager.getArenaInitPayload(room);
        io.to(room.code).emit('gameRestarted', initPayload);
      }

      sendSuccess(ack, { votes, total });
    });

    socket.on('returnToLobby', (_, ack) => {
      const info = roomManager.getRoomBySocket(socket.id);
      if (!info) return sendError(ack, 'Room not found.');

      const { room } = info;
      gameManager.stopMatch(room.code);
      room.status = 'waiting';
      room.game = null;
      room.rematchVotes.clear();
      for (const p of room.players.values()) {
        p.ready = false;
        p.transitioning = true;
      }

      const serialized = roomManager.serializeRoom(room);
      io.to(room.code).emit('returnedToLobby', serialized);
      sendSuccess(ack, { room: serialized });
    });

    socket.on('transitionToGame', () => {
      roomManager.markTransitioning(socket.id);
    });

    socket.on('leaveRoom', (_, ack) => {
      const info = roomManager.getRoomBySocket(socket.id);
      if (!info) return sendSuccess(ack);

      const roomCode = info.room.code;
      socket.leave(roomCode);
      const result = roomManager.removePlayerImmediately(socket.id);
      if (result) {
        _notifyRemoval(result, 'left');
      }
      sendSuccess(ack);
    });

    socket.on('disconnect', () => {
      broadcastOnlineCount();
      roomManager.scheduleDisconnect(socket.id, (result) => {
        _notifyRemoval(result, 'disconnected');
      });
    });

    function _notifyRemoval(result, reason) {
      const { room, removedPlayer, roomDeleted, newHostId } = result;
      if (roomDeleted) {
        gameManager.stopMatch(room.code);
        return;
      }

      if (room.status === 'playing') {
        gameManager.handlePlayerLeftMatch(room, removedPlayer.playerId);
      }

      const serialized = roomManager.serializeRoom(room);
      io.to(room.code).emit('playerDisconnected', {
        player: removedPlayer,
        reason,
        newHostId,
        room: serialized,
      });
      io.to(room.code).emit('roomUpdate', serialized);
    }
  });

  return () => clearInterval(cleanupTimer);
}

module.exports = registerSocketHandlers;
