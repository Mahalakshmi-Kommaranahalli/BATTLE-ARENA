/**
 * Lobby Page Controller
 */

(function () {
  const {
    getSession,
    saveSession,
    clearRoomSession,
    createSocketClient,
    showToast,
    escapeHtml,
  } = window.BattleClient;

  const session = getSession();
  const params = new URLSearchParams(window.location.search);
  const roomCode = (params.get('room') || session.roomCode || '').toUpperCase().trim();

  if (!roomCode) {
    window.location.href = '/';
    return;
  }

  // If user opened an invite link directly without setting a nickname yet, redirect to home with room pre-filled
  if (!session.nickname) {
    window.location.href = `/?room=${encodeURIComponent(roomCode)}`;
    return;
  }

  const { socket, emitAck } = createSocketClient();

  const roomCodeText = document.getElementById('room-code-text');
  const playerCountPill = document.getElementById('player-count-pill');
  const lobbyConnDot = document.getElementById('lobby-conn-dot');
  const slotsGrid = document.getElementById('slots-grid');
  const avatarBar = document.getElementById('lobby-avatar-bar');
  const durationPills = document.getElementById('duration-pills');
  const hostOnlyNote = document.getElementById('host-only-note');
  const readyBtn = document.getElementById('ready-btn');
  const startGameBtn = document.getElementById('start-game-btn');
  const startHint = document.getElementById('start-hint');
  const leaveRoomBtn = document.getElementById('leave-room-btn');
  const copyCodeBtn = document.getElementById('copy-code-btn');
  const copyLinkBtn = document.getElementById('copy-link-btn');
  const chatMessages = document.getElementById('chat-messages');
  const chatForm = document.getElementById('chat-form');
  const chatInput = document.getElementById('chat-input');

  roomCodeText.textContent = roomCode;

  let currentRoom = null;
  let avatarMap = {
    striker: { id: 'striker', name: 'Striker', color: '#00f0ff', specialName: 'Dash Surge' },
    nova: { id: 'nova', name: 'Nova', color: '#c04dff', specialName: 'Shockwave' },
    titan: { id: 'titan', name: 'Titan', color: '#ffb800', specialName: 'Aegis Shield' },
    phantom: { id: 'phantom', name: 'Phantom', color: '#00ff9d', specialName: 'Phase Blink' },
  };

  function appendSystemLog(text) {
    const div = document.createElement('div');
    div.className = 'chat-line system';
    div.textContent = text;
    chatMessages.appendChild(div);
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  function appendChatLine(msg) {
    const div = document.createElement('div');
    div.className = 'chat-line';
    const avColor = (avatarMap[msg.avatar] && avatarMap[msg.avatar].color) || '#00f0ff';
    div.innerHTML = `<strong style="color: ${escapeHtml(avColor)}">${escapeHtml(msg.nickname)}:</strong> ${escapeHtml(msg.message)}`;
    chatMessages.appendChild(div);
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  async function loadAvatars() {
    try {
      const res = await fetch('/api/config');
      const data = await res.json();
      if (data.avatars) avatarMap = data.avatars;
    } catch {
      // use defaults
    }
    renderAvatarSwitcher();
    if (currentRoom) renderRoom(currentRoom);
  }

  function renderAvatarSwitcher() {
    const me = currentRoom?.players.find((p) => p.playerId === session.playerId);
    const activeAvatar = me ? me.avatar : session.avatar;

    avatarBar.innerHTML = '';
    Object.values(avatarMap).forEach((av) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `duration-btn${av.id === activeAvatar ? ' active' : ''}`;
      btn.style.borderColor = av.id === activeAvatar ? av.color : '';
      btn.style.color = av.id === activeAvatar ? av.color : '';
      btn.textContent = av.name;
      btn.addEventListener('click', async () => {
        const res = await emitAck('changeAvatar', { avatar: av.id });
        if (!res.ok) showToast(res.error || 'Could not switch avatar', 'error');
        else saveSession({ avatar: av.id });
      });
      avatarBar.appendChild(btn);
    });
  }

  function renderRoom(room) {
    currentRoom = room;
    roomCodeText.textContent = room.code;
    playerCountPill.textContent = `${room.players.length} / ${room.maxPlayers} Players`;

    const me = room.players.find((p) => p.playerId === session.playerId);
    const isHost = room.hostId === session.playerId;

    // Render 4 slots
    slotsGrid.innerHTML = '';
    for (let i = 0; i < room.maxPlayers; i++) {
      const p = room.players[i];
      const slot = document.createElement('div');
      if (!p) {
        slot.className = 'player-slot empty';
        slot.innerHTML = `<span>Slot ${i + 1} — Open</span>`;
      } else {
        const av = avatarMap[p.avatar] || avatarMap.striker;
        slot.className = `player-slot occupied${p.ready ? ' ready' : ''}`;
        slot.innerHTML = `
          <div class="slot-top">
            <div class="avatar-orb" style="--avatar-color: ${escapeHtml(av.color)}">
              ${escapeHtml(av.name[0])}
            </div>
            <div>
              <div style="font-weight: 700; font-size: 1.05rem; color: #fff;">
                ${escapeHtml(p.nickname)} ${p.playerId === session.playerId ? '<span style="color: var(--neon-blue); font-size: 0.78rem;">(You)</span>' : ''}
              </div>
              <div style="font-size: 0.82rem; color: ${escapeHtml(av.color)};">
                ${escapeHtml(av.name)} — ${escapeHtml(av.specialName || '')}
              </div>
            </div>
          </div>
          <div class="slot-meta">
            <div>${p.isHost ? '<span class="badge badge-host">Host</span>' : ''}</div>
            <span class="badge ${p.ready ? 'badge-ready' : 'badge-waiting'}">
              ${p.ready ? 'Ready' : 'Not Ready'}
            </span>
          </div>
        `;
      }
      slotsGrid.appendChild(slot);
    }

    renderAvatarSwitcher();

    // Match duration buttons
    durationPills.querySelectorAll('.duration-btn').forEach((btn) => {
      const sec = Number(btn.dataset.sec);
      btn.classList.toggle('active', sec === room.matchDurationSec);
      btn.disabled = !isHost;
    });
    hostOnlyNote.textContent = isHost ? '(Host)' : '(Host controlled)';

    // Ready button
    if (me) {
      readyBtn.textContent = me.ready ? 'Cancel Ready' : 'Ready Up';
      readyBtn.className = me.ready ? 'btn btn-success' : 'btn btn-outline';
    }

    // Start button logic
    const allReady = room.players.length >= 2 && room.players.every((p) => p.ready);
    startGameBtn.style.display = isHost ? 'inline-flex' : 'none';
    startGameBtn.disabled = !(isHost && allReady);

    if (room.players.length < 2) {
      startHint.textContent = 'Need at least 2 players in the room to start.';
    } else if (!allReady) {
      const waiting = room.players.filter((p) => !p.ready).map((p) => p.nickname);
      startHint.textContent = `Waiting for ready: ${waiting.join(', ')}`;
    } else if (isHost) {
      startHint.textContent = 'All pilots ready! Click Start Match to launch.';
    } else {
      startHint.textContent = 'All pilots ready! Waiting for host to start...';
    }
  }

  // Socket lifecycle
  socket.on('connect', async () => {
    lobbyConnDot.classList.remove('offline');
    const res = await emitAck('joinRoom', {
      roomCode,
      playerId: session.playerId,
      nickname: session.nickname,
      avatar: session.avatar,
    });

    if (!res.ok) {
      showToast(res.error || 'Unable to connect to lobby.', 'error', 4000);
      clearRoomSession();
      setTimeout(() => {
        window.location.href = '/';
      }, 1500);
      return;
    }

    saveSession({ roomCode: res.room.code });
    renderRoom(res.room);

    // If match already started, jump right into game.html
    if (res.room.status === 'playing') {
      socket.emit('transitionToGame');
      window.location.href = `/game.html?room=${encodeURIComponent(res.room.code)}`;
    }
  });

  socket.on('disconnect', () => {
    lobbyConnDot.classList.add('offline');
  });

  socket.on('roomUpdate', (room) => {
    if (room) renderRoom(room);
  });

  socket.on('playerJoined', ({ player }) => {
    if (player) {
      appendSystemLog(`${player.nickname} joined the arena.`);
      showToast(`${player.nickname} joined!`, 'success', 2500);
    }
  });

  socket.on('playerDisconnected', ({ player, reason }) => {
    if (player) {
      const verb = reason === 'left' ? 'left the room' : 'disconnected';
      appendSystemLog(`${player.nickname} ${verb}.`);
      showToast(`${player.nickname} ${verb}.`, 'info', 2800);
    }
  });

  socket.on('lobbyChat', (msg) => {
    appendChatLine(msg);
  });

  socket.on('startGame', (initPayload) => {
    socket.emit('transitionToGame');
    window.location.href = `/game.html?room=${encodeURIComponent(initPayload.roomCode || roomCode)}`;
  });

  // UI Events
  readyBtn.addEventListener('click', async () => {
    if (!currentRoom) return;
    const me = currentRoom.players.find((p) => p.playerId === session.playerId);
    const nextReady = me ? !me.ready : true;
    const res = await emitAck('playerReady', { ready: nextReady });
    if (!res.ok) showToast(res.error || 'Failed to update ready state', 'error');
  });

  startGameBtn.addEventListener('click', async () => {
    startGameBtn.disabled = true;
    const res = await emitAck('startGame');
    if (!res.ok) {
      showToast(res.error || 'Cannot start match yet.', 'error');
      if (currentRoom) renderRoom(currentRoom);
    }
  });

  durationPills.querySelectorAll('.duration-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const sec = Number(btn.dataset.sec);
      const res = await emitAck('updateRoomSettings', { matchDurationSec: sec });
      if (!res.ok) showToast(res.error || 'Only host can change duration.', 'error');
    });
  });

  leaveRoomBtn.addEventListener('click', async () => {
    await emitAck('leaveRoom');
    clearRoomSession();
    window.location.href = '/';
  });

  copyCodeBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(roomCode);
      showToast(`Room code "${roomCode}" copied!`, 'success', 2200);
    } catch {
      showToast(`Room code: ${roomCode}`, 'info', 3000);
    }
  });

  copyLinkBtn.addEventListener('click', async () => {
    const url = `${window.location.origin}/?room=${encodeURIComponent(roomCode)}`;
    try {
      await navigator.clipboard.writeText(url);
      showToast('Invite link copied to clipboard!', 'success', 2200);
    } catch {
      showToast(url, 'info', 4000);
    }
  });

  chatForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const message = chatInput.value.trim();
    if (!message) return;
    chatInput.value = '';
    const res = await emitAck('lobbyChat', { message });
    if (!res.ok) showToast(res.error || 'Could not send message', 'error');
  });

  loadAvatars();
})();
