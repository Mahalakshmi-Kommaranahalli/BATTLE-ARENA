/**
 * Automated End-to-End Multiplayer Integration Tests for BATTLE ARENA.
 * Tests real Socket.IO communication across multiple concurrent clients,
 * authoritative physics/combat, SQLite leaderboard persistence,
 * disconnections, room cleanup, and rematches.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');

const testDbPath = path.join(os.tmpdir(), `battle_arena_test_${Date.now()}.db`);
process.env.BATTLE_ARENA_DB_PATH = testDbPath;

const { io: Client } = require('socket.io-client');
const { createBattleArenaServer } = require('../server');

function emitAck(socket, event, payload = {}) {
  return new Promise((resolve) => {
    socket.emit(event, payload, (res) => resolve(res));
  });
}

function waitForEvent(socket, event, timeoutMs = 6000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for event "${event}"`));
    }, timeoutMs);
    socket.once(event, (data) => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

function connectClient(baseUrl) {
  return new Promise((resolve, reject) => {
    const client = Client(baseUrl, {
      transports: ['websocket'],
      forceNew: true,
    });
    client.once('connect', () => resolve(client));
    client.once('connect_error', reject);
  });
}

async function runTests() {
  const { server, roomManager, gameManager, shutdown } = createBattleArenaServer();

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  console.log(`[TEST] Ephemeral test server running on ${baseUrl}`);

  const clients = [];
  async function newClient() {
    const c = await connectClient(baseUrl);
    clients.push(c);
    return c;
  }

  try {
    // 1. Live online count & validation
    const p1 = await newClient();
    const p2 = await newClient();

    const countRes = await emitAck(p1, 'getOnlineCount');
    assert.strictEqual(countRes.ok, true);
    assert.strictEqual(countRes.count, 2, 'Online count must reflect real connected sockets');
    console.log('✓ Test 1: Real-time online player count verified');

    // 2. Nickname sanitization & invalid room code rejection
    const badNick = await emitAck(p1, 'createRoom', {
      playerId: 'id-p1',
      nickname: 'A',
      avatar: 'striker',
    });
    assert.strictEqual(badNick.ok, false, 'Short nickname should be rejected');

    const badJoin = await emitAck(p2, 'joinRoom', {
      roomCode: 'BAD!',
      playerId: 'id-p2',
      nickname: 'PlayerTwo',
      avatar: 'nova',
    });
    assert.strictEqual(badJoin.ok, false, 'Invalid room code should be rejected');
    console.log('✓ Test 2: Nickname and room code validation verified');

    // 3. Create Room & Join Room + 4-player capacity limit
    const createRes = await emitAck(p1, 'createRoom', {
      playerId: 'id-p1',
      nickname: 'Alpha<script>',
      avatar: 'striker',
      isPublic: false,
    });
    assert.strictEqual(createRes.ok, true);
    assert.match(createRes.room.code, /^[A-Z2-9]{6}$/);
    const roomCode = createRes.room.code;
    assert.strictEqual(createRes.room.players[0].nickname, 'Alphascript', 'Nickname must be sanitized');

    const joinedEvtPromise = waitForEvent(p1, 'playerJoined');
    const join2Res = await emitAck(p2, 'joinRoom', {
      roomCode,
      playerId: 'id-p2',
      nickname: 'Bravo',
      avatar: 'titan',
    });
    assert.strictEqual(join2Res.ok, true);
    const joinedEvt = await joinedEvtPromise;
    assert.strictEqual(joinedEvt.player.nickname, 'Bravo');

    const p3 = await newClient();
    const p4 = await newClient();
    const p5 = await newClient();

    const join3Res = await emitAck(p3, 'joinRoom', {
      roomCode,
      playerId: 'id-p3',
      nickname: 'Charlie',
      avatar: 'nova',
    });
    const join4Res = await emitAck(p4, 'joinRoom', {
      roomCode,
      playerId: 'id-p4',
      nickname: 'Delta',
      avatar: 'phantom',
    });
    const join5Res = await emitAck(p5, 'joinRoom', {
      roomCode,
      playerId: 'id-p5',
      nickname: 'Extra',
      avatar: 'striker',
    });
    assert.strictEqual(join3Res.ok, true);
    assert.strictEqual(join4Res.ok, true);
    assert.strictEqual(join5Res.ok, false, '5th player must be rejected when room is full (4/4)');

    // Leave p3 and p4 so we test clean 2-player combat & rematch
    await emitAck(p3, 'leaveRoom');
    await emitAck(p4, 'leaveRoom');
    p3.disconnect();
    p4.disconnect();
    p5.disconnect();
    console.log('✓ Test 3: Room creation, joining, sanitization, and 4-player cap verified');

    // 4. Ready system & Host startGame enforcement
    const earlyStart = await emitAck(p1, 'startGame');
    assert.strictEqual(earlyStart.ok, false, 'Cannot start before all players ready');

    await emitAck(p1, 'playerReady', { ready: true });
    await emitAck(p2, 'playerReady', { ready: true });

    const nonHostStart = await emitAck(p2, 'startGame');
    assert.strictEqual(nonHostStart.ok, false, 'Non-host cannot start match');

    const startEvtP1 = waitForEvent(p1, 'startGame');
    const startEvtP2 = waitForEvent(p2, 'startGame');
    const hostStart = await emitAck(p1, 'startGame');
    assert.strictEqual(hostStart.ok, true);

    const init1 = await startEvtP1;
    const init2 = await startEvtP2;
    assert.strictEqual(init1.roomCode, roomCode);
    assert.strictEqual(init2.state.players.length, 2);
    console.log('✓ Test 4: Ready check & authoritative host startGame verified');

    // 5. Simulate page navigation reconnect (`transitionToGame` + `joinGameSession`)
    p1.emit('transitionToGame');
    p2.emit('transitionToGame');

    const gameSession1 = await emitAck(p1, 'joinGameSession', {
      roomCode,
      playerId: 'id-p1',
      nickname: 'Alpha',
      avatar: 'striker',
    });
    const gameSession2 = await emitAck(p2, 'joinGameSession', {
      roomCode,
      playerId: 'id-p2',
      nickname: 'Bravo',
      avatar: 'titan',
    });
    assert.strictEqual(gameSession1.ok, true);
    assert.strictEqual(gameSession2.ok, true);
    console.log('✓ Test 5: Game session join & transition verified');

    // 6. Real-time movement synchronization
    const initialP1 = gameSession1.state.players.find((pl) => pl.id === 'id-p1');
    p1.emit('playerMove', { up: false, down: true, left: false, right: true, aimAngle: 0 });

    await new Promise((r) => setTimeout(r, 250));
    const movedState = await waitForEvent(p2, 'gameState');
    const updatedP1 = movedState.players.find((pl) => pl.id === 'id-p1');
    assert.ok(updatedP1.x > initialP1.x && updatedP1.y > initialP1.y, 'Player 1 movement must sync to Player 2');
    p1.emit('playerMove', { up: false, down: false, left: false, right: false, aimAngle: 0 });
    console.log('✓ Test 6: Real-time movement synchronization verified');

    // 7. Shooting, collision, damage, and kill scoring
    // Place p2 directly east of p1 in clear line of sight on server to test combat deterministically
    const game = gameManager.getGame(roomCode);
    const gp1 = game.players.get('id-p1');
    const gp2 = game.players.get('id-p2');
    gp1.x = 200;
    gp1.y = 200;
    gp1.invulnUntil = 0;
    gp2.x = 320;
    gp2.y = 200;
    gp2.invulnUntil = 0;

    const hitPromise = waitForEvent(p2, 'playerHit');
    p1.emit('playerAttack', { aimAngle: 0 });
    const hitEvt = await hitPromise;
    assert.strictEqual(hitEvt.targetId, 'id-p2');
    assert.strictEqual(hitEvt.attackerId, 'id-p1');
    assert.strictEqual(hitEvt.remainingHp, 80);

    // Special ability test (Titan Aegis Shield)
    const specialPromise = waitForEvent(p1, 'specialUsed');
    p2.emit('playerSpecial', { aimAngle: Math.PI });
    const specialEvt = await specialPromise;
    assert.strictEqual(specialEvt.playerId, 'id-p2');
    assert.strictEqual(gp2.shield, 45, 'Titan special must grant 45 shield');
    console.log('✓ Test 7: Authoritative shooting, hit detection, and special abilities verified');

    // 8. Match end, SQLite leaderboard persistence, and Rematch
    gp1.kills = 3;
    gp1.score = 300;
    game.endAt = Date.now() + 120; // End match in 120ms

    const overP1 = waitForEvent(p1, 'gameOver');
    const overP2 = waitForEvent(p2, 'gameOver');
    const [gameOver1, gameOver2] = await Promise.all([overP1, overP2]);

    assert.strictEqual(gameOver1.winner.playerId, 'id-p1');
    assert.strictEqual(gameOver2.standings.length, 2);

    // Check REST /api/leaderboard persistence
    const lbRes = await fetch(`${baseUrl}/api/leaderboard`);
    const lbJson = await lbRes.json();
    assert.ok(lbJson.leaderboard.some((row) => row.nickname === 'Alphascript' && row.totalWins >= 1));
    console.log('✓ Test 8: Match completion & SQLite leaderboard persistence verified');

    // 9. Rematch flow
    const rematchVote1 = await emitAck(p1, 'restartGame');
    assert.strictEqual(rematchVote1.ok, true);
    assert.strictEqual(rematchVote1.votes.length, 1);

    const restartedP1 = waitForEvent(p1, 'gameRestarted');
    const restartedP2 = waitForEvent(p2, 'gameRestarted');
    const rematchVote2 = await emitAck(p2, 'restartGame');
    assert.strictEqual(rematchVote2.ok, true);

    const [r1, r2] = await Promise.all([restartedP1, restartedP2]);
    assert.strictEqual(r1.state.players.find((x) => x.id === 'id-p1').score, 0, 'Scores must reset on rematch');
    assert.strictEqual(r2.roomCode, roomCode);
    console.log('✓ Test 9: Two-player rematch flow verified');

    // 10. Disconnection handling & Room cleanup
    const discPromise = waitForEvent(p1, 'playerDisconnected');
    await emitAck(p2, 'leaveRoom');
    const discEvt = await discPromise;
    assert.strictEqual(discEvt.player.playerId, 'id-p2');

    // Leaving the last player should clean up the room completely
    await emitAck(p1, 'leaveRoom');
    assert.strictEqual(roomManager.rooms.size, 0, 'Empty room must be cleaned up');
    console.log('✓ Test 10: Disconnection notification & empty room cleanup verified');

    console.log('\nALL 10 MULTIPLAYER INTEGRATION TESTS PASSED!');
  } finally {
    for (const c of clients) {
      if (c && c.connected) c.disconnect();
    }
    shutdown();
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        if (fs.existsSync(testDbPath + suffix)) fs.unlinkSync(testDbPath + suffix);
      } catch {
        // ignore cleanup error
      }
    }
  }
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
