/**
 * BATTLE ARENA - Express + Socket.IO Entry Server
 */

const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const database = require('./database/database');
const RoomManager = require('./server/roomManager');
const GameManager = require('./server/gameManager');
const registerSocketHandlers = require('./server/socketHandler');
const {
  AVATARS,
  OBSTACLES,
  ARENA_WIDTH,
  ARENA_HEIGHT,
  MAX_ROOM_PLAYERS,
  ALLOWED_MATCH_DURATIONS,
} = require('./server/gameConfig');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

function createBattleArenaServer() {
  database.initDatabase();

  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: {
      origin: '*',
      methods: ['GET', 'POST'],
    },
    pingInterval: 10000,
    pingTimeout: 8000,
  });

  // Basic security headers without breaking Canvas/WebSocket/Google Fonts
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json());
  app.use(express.static(path.join(__dirname, 'public')));

  const roomManager = new RoomManager();
  const gameManager = new GameManager(io, roomManager);
  const stopCleanup = registerSocketHandlers(io, roomManager, gameManager);

  // API Endpoints
  app.get('/api/health', (req, res) => {
    res.json({
      ok: true,
      uptime: Math.floor(process.uptime()),
      onlinePlayers: io.engine.clientsCount,
      activeRooms: roomManager.rooms.size,
    });
  });

  app.get('/api/config', (req, res) => {
    res.json({
      avatars: AVATARS,
      maxPlayers: MAX_ROOM_PLAYERS,
      allowedDurations: ALLOWED_MATCH_DURATIONS,
      arena: {
        width: ARENA_WIDTH,
        height: ARENA_HEIGHT,
        obstacles: OBSTACLES,
      },
    });
  });

  app.get('/api/leaderboard', (req, res) => {
    const limit = Number(req.query.limit) || 20;
    const leaderboard = database.getLeaderboard(limit);
    res.json({ leaderboard });
  });

  function shutdown() {
    stopCleanup();
    for (const code of Array.from(gameManager.activeGames.keys())) {
      gameManager.stopMatch(code);
    }
    database.closeDatabase();
    server.close(() => process.exit(0));
  }

  return { app, server, io, roomManager, gameManager, shutdown };
}

if (require.main === module) {
  const { server, shutdown } = createBattleArenaServer();
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  server.listen(PORT, HOST, () => {
    console.log(`[BATTLE ARENA] Server listening on http://localhost:${PORT}`);
  });
}

module.exports = { createBattleArenaServer };
