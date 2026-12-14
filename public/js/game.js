/**
 * BATTLE ARENA - Client Game Controller
 * Handles Socket.IO match synchronization, smooth snapshot interpolation,
 * keyboard/mouse/touch input, HUD updates, settings, and rematch flow.
 */

(function () {
  const {
    getSession,
    clearRoomSession,
    createSocketClient,
    showToast,
    escapeHtml,
  } = window.BattleClient;

  const session = getSession();
  const params = new URLSearchParams(window.location.search);
  const roomCode = (params.get('room') || session.roomCode || '').toUpperCase().trim();

  if (!roomCode || !session.nickname) {
    window.location.href = '/';
    return;
  }

  const canvas = document.getElementById('game-canvas');
  const minimapCanvas = document.getElementById('minimap-canvas');
  const renderer = new window.ArenaRenderer(canvas, minimapCanvas);
  const sound = new window.SoundEngine();
  const { socket, emitAck } = createSocketClient();

  // HUD Elements
  const hudPilotName = document.getElementById('hud-pilot-name');
  const hudScoreBadge = document.getElementById('hud-score-badge');
  const hudHpText = document.getElementById('hud-hp-text');
  const hudHpBar = document.getElementById('hud-hp-bar');
  const hudShieldText = document.getElementById('hud-shield-text');
  const hudShieldBar = document.getElementById('hud-shield-bar');
  const hudSpecialLabel = document.getElementById('hud-special-label');
  const hudSpecialText = document.getElementById('hud-special-text');
  const hudSpecialBar = document.getElementById('hud-special-bar');
  const hudBuffs = document.getElementById('hud-buffs');
  const hudTimer = document.getElementById('hud-timer');
  const hudRoomCode = document.getElementById('hud-room-code');
  const hudPing = document.getElementById('hud-ping');
  const hudScoreboard = document.getElementById('hud-scoreboard');
  const killFeedEl = document.getElementById('kill-feed');
  const respawnBanner = document.getElementById('respawn-banner');
  const respawnTimerText = document.getElementById('respawn-timer-text');

  // Modals & Settings
  const muteBtn = document.getElementById('mute-btn');
  const pauseBtn = document.getElementById('pause-btn');
  const pauseModal = document.getElementById('pause-modal');
  const resumeBtn = document.getElementById('resume-btn');
  const leaveMatchBtn = document.getElementById('leave-match-btn');
  const settingSound = document.getElementById('setting-sound');
  const settingVolume = document.getElementById('setting-volume');
  const settingHq = document.getElementById('setting-hq');
  const settingShake = document.getElementById('setting-shake');
  const settingMinimap = document.getElementById('setting-minimap');
  const minimapWrap = document.getElementById('minimap-wrap');

  const gameOverModal = document.getElementById('gameover-modal');
  const winnerTitle = document.getElementById('winner-title');
  const winnerSubtitle = document.getElementById('winner-subtitle');
  const gameOverStandings = document.getElementById('gameover-standings');
  const rematchBtn = document.getElementById('rematch-btn');
  const backLobbyBtn = document.getElementById('back-lobby-btn');
  const homeBtn = document.getElementById('home-btn');

  // Touch elements
  const touchControls = document.getElementById('touch-controls');
  const touchStick = document.getElementById('touch-stick');
  const touchKnob = document.getElementById('touch-knob');
  const touchFireBtn = document.getElementById('touch-fire-btn');
  const touchSpecialBtn = document.getElementById('touch-special-btn');

  hudRoomCode.textContent = roomCode;
  hudPilotName.textContent = session.nickname;

  // Game State
  let arena = null;
  let avatars = {};
  let prevState = null;
  let currState = null;
  let lastStateAt = 0;
  let matchEnded = false;
  let menuOpen = false;

  // Input State
  const keys = { up: false, down: false, left: false, right: false };
  const mouse = { x: window.innerWidth / 2, y: window.innerHeight / 2, down: false };
  let touchMove = { up: false, down: false, left: false, right: false };
  let lastAimAngle = 0;
  let lastMoveSent = '';
  let lastAttackEmitAt = 0;

  // Initialize settings UI
  function syncSettingsUI() {
    muteBtn.textContent = sound.muted ? 'Sound: OFF' : 'Sound: ON';
    settingSound.checked = !sound.muted;
    settingVolume.value = Math.round(sound.volume * 100);
    settingHq.checked = renderer.highQuality;
    settingShake.checked = renderer.screenShakeEnabled;
    const showMm = localStorage.getItem('ba_minimap') !== '0';
    settingMinimap.checked = showMm;
    minimapWrap.style.display = showMm ? 'block' : 'none';
  }
  syncSettingsUI();

  renderer.resize();
  window.addEventListener('resize', () => renderer.resize());

  // Touch device detection
  if ('ontouchstart' in window || navigator.maxTouchPoints > 0) {
    touchControls.classList.add('active');
  }

  // Socket Connection & Events
  socket.on('connect', async () => {
    const res = await emitAck('joinGameSession', {
      roomCode,
      playerId: session.playerId,
      nickname: session.nickname,
      avatar: session.avatar,
    });

    if (!res.ok) {
      showToast(res.error || 'Match session unavailable.', 'error', 3500);
      setTimeout(() => {
        window.location.href = `/lobby.html?room=${encodeURIComponent(roomCode)}`;
      }, 1400);
      return;
    }

    arena = res.arena;
    avatars = res.avatars || {};
    if (res.state) {
      currState = res.state;
      prevState = res.state;
      lastStateAt = performance.now();
    }

    const myAv = avatars[session.avatar];
    if (myAv) {
      hudSpecialLabel.textContent = `${myAv.specialName.toUpperCase()} [SPACE]`;
    }
  });

  socket.on('disconnect', () => {
    showToast('Connection lost. Attempting to reconnect...', 'error', 3000);
  });

  socket.on('gameState', (state) => {
    prevState = currState || state;
    currState = state;
    lastStateAt = performance.now();
    updateHudFromState(state);
  });

  socket.on('playerAttack', (ev) => {
    if (!ev.blocked) {
      renderer.spawnBurst(ev.x, ev.y, ev.color || '#00f0ff', 4, 110);
    } else {
      renderer.spawnBurst(ev.x, ev.y, '#ffb800', 5, 90);
    }
    if (ev.playerId === session.playerId) {
      sound.playShoot();
    }
  });

  socket.on('playerHit', (ev) => {
    renderer.spawnBurst(ev.x, ev.y, '#ff2a85', 10, 170);
    renderer.spawnFloatingText(ev.x, ev.y - 24, `-${ev.damage}`, ev.absorbed > 0 ? '#ffb800' : '#ff4466');

    if (ev.targetId === session.playerId) {
      renderer.addShake(8);
      sound.playHit();
    } else if (ev.attackerId === session.playerId) {
      renderer.addShake(3);
      sound.playHit();
    }
  });

  socket.on('specialUsed', (ev) => {
    renderer.spawnShockwave(ev.toX, ev.toY, ev.avatar === 'nova' ? 190 : 85, ev.color || '#00f0ff');
    renderer.spawnBurst(ev.fromX, ev.fromY, ev.color || '#00f0ff', 14, 210);
    if (ev.toX !== ev.fromX || ev.toY !== ev.fromY) {
      renderer.spawnBurst(ev.toX, ev.toY, ev.color || '#00f0ff', 14, 210);
    }
    if (ev.playerId === session.playerId) {
      sound.playSpecial();
    }
  });

  socket.on('powerupCollected', (ev) => {
    const label = ev.type === 'health' ? '+35 HP' : ev.type === 'speed' ? 'SPEED UP' : '+50 SHIELD';
    const color = ev.type === 'health' ? '#00ff9d' : ev.type === 'speed' ? '#00f0ff' : '#ffb800';
    renderer.spawnBurst(ev.x, ev.y, color, 12, 160);
    renderer.spawnFloatingText(ev.x, ev.y - 16, label, color);
    if (ev.playerId === session.playerId) {
      sound.playPowerup();
    }
  });

  socket.on('killFeed', (ev) => {
    const line = document.createElement('div');
    line.className = 'kill-item';
    const streakNote = ev.streak >= 2 ? ` (${ev.streak}x Streak!)` : '';
    line.innerHTML = `<strong style="color: var(--neon-blue)">${escapeHtml(ev.killerName)}</strong> eliminated <strong style="color: #ff6b86">${escapeHtml(ev.victimName)}</strong>${escapeHtml(streakNote)}`;
    killFeedEl.appendChild(line);
    while (killFeedEl.children.length > 5) {
      killFeedEl.removeChild(killFeedEl.firstChild);
    }
    setTimeout(() => {
      if (line.parentNode) line.remove();
    }, 5200);

    if (ev.killerId === session.playerId) {
      sound.playKill();
    }
  });

  socket.on('playerDisconnected', (ev) => {
    if (ev && ev.player) {
      showToast(`${ev.player.nickname} ${ev.reason === 'left' ? 'left the match' : 'disconnected'}.`, 'info', 3000);
    }
  });

  socket.on('gameOver', (data) => {
    matchEnded = true;
    menuOpen = false;
    pauseModal.classList.remove('open');
    mouse.down = false;
    sound.playVictory();

    const winner = data.winner;
    winnerTitle.textContent = winner ? `Champion: ${winner.nickname}` : 'Match Complete';
    winnerSubtitle.textContent =
      data.reason === 'opponents_left'
        ? 'Victory by forfeit — all opponents left the arena.'
        : 'Final arena standings saved to the global leaderboard.';

    gameOverStandings.innerHTML = (data.standings || [])
      .map((s, idx) => {
        const rankClass = idx < 3 ? `rank-${idx + 1}` : '';
        const isMe = s.playerId === session.playerId;
        return `
          <tr style="${isMe ? 'background: rgba(0, 240, 255, 0.08);' : ''}">
            <td><span class="rank-badge ${rankClass}">${idx + 1}</span></td>
            <td style="font-weight: 700; color: ${isMe ? 'var(--neon-blue)' : '#fff'};">${escapeHtml(s.nickname)}</td>
            <td>${s.kills}</td>
            <td>${s.deaths}</td>
            <td style="color: var(--neon-green); font-weight: 700;">${s.score}</td>
          </tr>
        `;
      })
      .join('');

    rematchBtn.disabled = false;
    rematchBtn.textContent = 'Rematch';
    gameOverModal.classList.add('open');
  });

  socket.on('rematchUpdate', ({ votes, total }) => {
    const voted = votes.includes(session.playerId);
    rematchBtn.textContent = voted ? `Waiting (${votes.length}/${total})` : `Rematch (${votes.length}/${total})`;
  });

  socket.on('gameRestarted', (initPayload) => {
    matchEnded = false;
    gameOverModal.classList.remove('open');
    arena = initPayload.arena;
    avatars = initPayload.avatars || avatars;
    currState = initPayload.state;
    prevState = initPayload.state;
    lastStateAt = performance.now();
    killFeedEl.innerHTML = '';
    showToast('Rematch started! Fight!', 'success', 2400);
  });

  socket.on('returnedToLobby', () => {
    window.location.href = `/lobby.html?room=${encodeURIComponent(roomCode)}`;
  });

  // Ping check every 2.5s
  setInterval(() => {
    if (!socket.connected) return;
    const sentAt = performance.now();
    socket.emit('pingCheck', sentAt, (echo) => {
      const rtt = Math.max(1, Math.round(performance.now() - echo));
      hudPing.textContent = `${rtt} ms`;
    });
  }, 2500);

  // HUD Updates
  function updateHudFromState(state) {
    // Timer
    const mins = Math.floor(state.timeLeftSec / 60);
    const secs = state.timeLeftSec % 60;
    hudTimer.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    hudTimer.classList.toggle('urgent', state.timeLeftSec <= 15);

    // Local Player Vitals
    const me = state.players.find((p) => p.id === session.playerId);
    if (me) {
      hudScoreBadge.textContent = `${me.score} PTS`;
      hudHpText.textContent = `${me.hp} / ${me.maxHp}`;
      const hpPct = Math.max(0, Math.min(100, (me.hp / me.maxHp) * 100));
      hudHpBar.style.width = `${hpPct}%`;
      hudHpBar.classList.toggle('low', hpPct <= 30);

      hudShieldText.textContent = `${me.shield}`;
      hudShieldBar.style.width = `${Math.min(100, (me.shield / 60) * 100)}%`;

      if (me.specialCdMs <= 0) {
        hudSpecialText.textContent = 'READY';
        hudSpecialText.style.color = 'var(--neon-green)';
        hudSpecialBar.style.width = '100%';
      } else {
        hudSpecialText.textContent = `${(me.specialCdMs / 1000).toFixed(1)}s`;
        hudSpecialText.style.color = 'var(--neon-amber)';
        const pct = 100 - (me.specialCdMs / me.specialMaxCdMs) * 100;
        hudSpecialBar.style.width = `${Math.max(0, Math.min(100, pct))}%`;
      }

      // Buff tags
      const buffs = [];
      if (me.speedBoost) buffs.push('<span class="buff-tag">SPEED +45%</span>');
      if (me.shield > 0) buffs.push('<span class="buff-tag" style="border-color: var(--neon-amber); color: var(--neon-amber);">SHIELD ACTIVE</span>');
      if (me.invuln) buffs.push('<span class="buff-tag" style="border-color: var(--neon-green); color: var(--neon-green);">SPAWN GUARD</span>');
      hudBuffs.innerHTML = buffs.join('');

      // Respawn banner
      if (!me.alive && !matchEnded) {
        respawnBanner.classList.add('visible');
        respawnTimerText.textContent = `Respawning in ${(me.respawnMs / 1000).toFixed(1)}s...`;
      } else {
        respawnBanner.classList.remove('visible');
      }
    }

    // Live Scoreboard
    const sorted = [...state.players].sort((a, b) => b.score - a.score || b.kills - a.kills);
    hudScoreboard.innerHTML = sorted
      .map(
        (p) => `
        <div class="sb-row ${p.id === session.playerId ? 'me' : ''}">
          <span>${escapeHtml(p.nickname)}</span>
          <span>${p.kills}K / ${p.score}</span>
        </div>
      `
      )
      .join('');
  }

  // Input Listeners
  function setKeyState(code, pressed) {
    if (code === 'KeyW' || code === 'ArrowUp') keys.up = pressed;
    else if (code === 'KeyS' || code === 'ArrowDown') keys.down = pressed;
    else if (code === 'KeyA' || code === 'ArrowLeft') keys.left = pressed;
    else if (code === 'KeyD' || code === 'ArrowRight') keys.right = pressed;
  }

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape' && !matchEnded) {
      togglePauseMenu();
      return;
    }
    if (e.code === 'KeyM' && !matchEnded) {
      toggleMute();
      return;
    }
    if (e.code === 'Space') {
      e.preventDefault();
      if (!menuOpen && !matchEnded) {
        socket.emit('playerSpecial', { aimAngle: lastAimAngle });
      }
      return;
    }
    setKeyState(e.code, true);
  });

  window.addEventListener('keyup', (e) => {
    setKeyState(e.code, false);
  });

  window.addEventListener('blur', () => {
    keys.up = keys.down = keys.left = keys.right = false;
    mouse.down = false;
  });

  canvas.addEventListener('mousemove', (e) => {
    mouse.x = e.clientX;
    mouse.y = e.clientY;
  });

  canvas.addEventListener('mousedown', (e) => {
    if (e.button === 0 && !menuOpen && !matchEnded) {
      mouse.down = true;
      mouse.x = e.clientX;
      mouse.y = e.clientY;
    }
  });

  window.addEventListener('mouseup', (e) => {
    if (e.button === 0) mouse.down = false;
  });

  // Touch Virtual Joystick & Action Buttons
  let stickOrigin = null;
  touchStick.addEventListener('touchstart', (e) => {
    e.preventDefault();
    const rect = touchStick.getBoundingClientRect();
    stickOrigin = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });

  touchStick.addEventListener('touchmove', (e) => {
    e.preventDefault();
    if (!stickOrigin || !e.touches[0]) return;
    const t = e.touches[0];
    const dx = t.clientX - stickOrigin.x;
    const dy = t.clientY - stickOrigin.y;
    const maxR = 42;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, maxR);
    const ang = Math.atan2(dy, dx);
    touchKnob.style.transform = `translate(${Math.cos(ang) * clamped}px, ${Math.sin(ang) * clamped}px)`;

    touchMove.left = dx < -14;
    touchMove.right = dx > 14;
    touchMove.up = dy < -14;
    touchMove.down = dy > 14;
    if (dist > 10) lastAimAngle = ang;
  });

  touchStick.addEventListener('touchend', () => {
    touchKnob.style.transform = 'translate(0, 0)';
    touchMove = { up: false, down: false, left: false, right: false };
  });

  touchFireBtn.addEventListener('touchstart', (e) => {
    e.preventDefault();
    mouse.down = true;
  });
  touchFireBtn.addEventListener('touchend', () => {
    mouse.down = false;
  });
  touchSpecialBtn.addEventListener('touchstart', (e) => {
    e.preventDefault();
    socket.emit('playerSpecial', { aimAngle: lastAimAngle });
  });

  // Settings & Modal Actions
  function toggleMute() {
    sound.setMuted(!sound.muted);
    syncSettingsUI();
  }

  function togglePauseMenu() {
    menuOpen = !menuOpen;
    pauseModal.classList.toggle('open', menuOpen);
    if (menuOpen) mouse.down = false;
  }

  muteBtn.addEventListener('click', toggleMute);
  pauseBtn.addEventListener('click', togglePauseMenu);
  resumeBtn.addEventListener('click', togglePauseMenu);

  settingSound.addEventListener('change', () => {
    sound.setMuted(!settingSound.checked);
    syncSettingsUI();
  });

  settingVolume.addEventListener('input', () => {
    sound.setVolume(Number(settingVolume.value) / 100);
  });

  settingHq.addEventListener('change', () => {
    renderer.highQuality = settingHq.checked;
    localStorage.setItem('ba_hq', settingHq.checked ? '1' : '0');
  });

  settingShake.addEventListener('change', () => {
    renderer.screenShakeEnabled = settingShake.checked;
    localStorage.setItem('ba_shake', settingShake.checked ? '1' : '0');
  });

  settingMinimap.addEventListener('change', () => {
    const show = settingMinimap.checked;
    localStorage.setItem('ba_minimap', show ? '1' : '0');
    minimapWrap.style.display = show ? 'block' : 'none';
  });

  leaveMatchBtn.addEventListener('click', async () => {
    await emitAck('leaveRoom');
    clearRoomSession();
    window.location.href = '/';
  });

  rematchBtn.addEventListener('click', async () => {
    rematchBtn.disabled = true;
    const res = await emitAck('restartGame');
    if (!res.ok) {
      showToast(res.error || 'Could not start rematch.', 'error');
      rematchBtn.disabled = false;
    }
  });

  backLobbyBtn.addEventListener('click', async () => {
    const res = await emitAck('returnToLobby');
    if (!res.ok) {
      showToast(res.error || 'Could not return to lobby.', 'error');
    }
  });

  homeBtn.addEventListener('click', async () => {
    await emitAck('leaveRoom');
    clearRoomSession();
    window.location.href = '/';
  });

  // Build interpolated snapshot for smooth 60+ FPS visuals between 30Hz server ticks
  function buildInterpolatedState(nowMs) {
    if (!currState) return null;
    if (!prevState || prevState === currState) return currState;

    const tickIntervalMs = 33.33;
    const elapsed = Math.max(0, nowMs - lastStateAt);
    const alpha = Math.min(1, elapsed / tickIntervalMs);
    const extraDt = Math.max(0, (elapsed - tickIntervalMs) / 1000);
    const cappedExtra = Math.min(0.05, extraDt);

    const prevMap = new Map(prevState.players.map((p) => [p.id, p]));
    const players = currState.players.map((cp) => {
      const pp = prevMap.get(cp.id);
      if (!pp || !cp.alive) return cp;
      // Avoid interpolating across teleports/respawns
      if (Math.hypot(cp.x - pp.x, cp.y - pp.y) > 140) return cp;
      return {
        ...cp,
        x: pp.x + (cp.x - pp.x) * alpha + cp.vx * cappedExtra,
        y: pp.y + (cp.y - pp.y) * alpha + cp.vy * cappedExtra,
      };
    });

    const projDt = Math.min(0.05, elapsed / 1000);
    const projectiles = currState.projectiles.map((pr) => ({
      ...pr,
      x: pr.x + pr.vx * projDt,
      y: pr.y + pr.vy * projDt,
    }));

    return {
      ...currState,
      players,
      projectiles,
    };
  }

  // Main Animation & Input Loop
  let lastFrameMs = performance.now();
  function gameLoop(nowMs) {
    const dt = Math.min(0.05, (nowMs - lastFrameMs) / 1000);
    lastFrameMs = nowMs;

    const renderState = buildInterpolatedState(nowMs);

    if (arena && renderState) {
      // Compute aim angle from local player screen coordinates to mouse cursor
      const me = renderState.players.find((p) => p.id === session.playerId);
      if (me && !touchControls.classList.contains('active')) {
        const myScreen = renderer.worldToScreen(me.x, me.y);
        lastAimAngle = Math.atan2(mouse.y - myScreen.y, mouse.x - myScreen.x);
        if (me.id === session.playerId) {
          me.angle = lastAimAngle;
        }
      }

      if (!menuOpen && !matchEnded && socket.connected) {
        const moveInput = {
          up: keys.up || touchMove.up,
          down: keys.down || touchMove.down,
          left: keys.left || touchMove.left,
          right: keys.right || touchMove.right,
          aimAngle: Math.round(lastAimAngle * 1000) / 1000,
        };
        const signature = `${moveInput.up}|${moveInput.down}|${moveInput.left}|${moveInput.right}|${moveInput.aimAngle.toFixed(2)}`;
        if (signature !== lastMoveSent) {
          socket.emit('playerMove', moveInput);
          lastMoveSent = signature;
        }

        if (mouse.down && nowMs - lastAttackEmitAt >= 90) {
          lastAttackEmitAt = nowMs;
          socket.emit('playerAttack', { aimAngle: lastAimAngle });
        }
      }

      renderer.updateEffects(dt);
      renderer.render({
        arena,
        state: renderState,
        localPlayerId: session.playerId,
        avatars,
        nowMs,
      });
    }

    requestAnimationFrame(gameLoop);
  }

  requestAnimationFrame(gameLoop);
})();
