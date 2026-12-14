/**
 * Landing Page Controller
 */

(function () {
  const {
    getSession,
    saveSession,
    createSocketClient,
    showToast,
    escapeHtml,
  } = window.BattleClient;

  const session = getSession();
  const { socket, emitAck } = createSocketClient();

  const connDot = document.getElementById('conn-dot');
  const connText = document.getElementById('conn-text');
  const onlineCountEl = document.getElementById('online-count');
  const nicknameInput = document.getElementById('nickname-input');
  const avatarGrid = document.getElementById('avatar-grid');
  const roomCodeInput = document.getElementById('room-code-input');
  const playNowBtn = document.getElementById('play-now-btn');
  const createRoomBtn = document.getElementById('create-room-btn');
  const joinRoomBtn = document.getElementById('join-room-btn');
  const refreshLbBtn = document.getElementById('refresh-lb-btn');
  const lbBody = document.getElementById('leaderboard-body');

  let selectedAvatar = session.avatar || 'striker';
  let busy = false;

  // Pre-fill nickname and invite code from URL (?room=XXXXXX)
  if (session.nickname) {
    nicknameInput.value = session.nickname;
  }
  const params = new URLSearchParams(window.location.search);
  const urlRoom = params.get('room');
  if (urlRoom) {
    roomCodeInput.value = urlRoom.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    showToast(`Invite code "${roomCodeInput.value}" loaded! Enter your callsign and click Join Room.`, 'info', 4500);
  }

  // Connection status & genuine online player count
  socket.on('connect', () => {
    connDot.classList.remove('offline');
    connText.textContent = 'Server Online';
    socket.emit('getOnlineCount', (res) => {
      if (res && typeof res.count === 'number') {
        onlineCountEl.textContent = String(res.count);
      }
    });
  });

  socket.on('disconnect', () => {
    connDot.classList.add('offline');
    connText.textContent = 'Reconnecting...';
  });

  socket.on('connect_error', () => {
    connDot.classList.add('offline');
    connText.textContent = 'Connection Error';
  });

  socket.on('onlineCount', (data) => {
    if (data && typeof data.count === 'number') {
      onlineCountEl.textContent = String(data.count);
    }
  });

  // Load avatars from server config
  async function loadConfig() {
    try {
      const res = await fetch('/api/config');
      const data = await res.json();
      renderAvatars(data.avatars || {});
    } catch {
      renderAvatars({
        striker: { id: 'striker', name: 'Striker', title: 'Cyber Vanguard', color: '#00f0ff', specialName: 'Dash Surge' },
        nova: { id: 'nova', name: 'Nova', title: 'Arcane Weaver', color: '#c04dff', specialName: 'Shockwave Pulse' },
        titan: { id: 'titan', name: 'Titan', title: 'Heavy Enforcer', color: '#ffb800', specialName: 'Aegis Barrier' },
        phantom: { id: 'phantom', name: 'Phantom', title: 'Shadow Assassin', color: '#00ff9d', specialName: 'Phase Blink' },
      });
    }
  }

  function renderAvatars(avatars) {
    avatarGrid.innerHTML = '';
    Object.values(avatars).forEach((av) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `avatar-card${av.id === selectedAvatar ? ' selected' : ''}`;
      btn.style.setProperty('--avatar-color', av.color);
      btn.dataset.avatar = av.id;

      btn.innerHTML = `
        <div class="avatar-orb">${escapeHtml(av.name[0])}</div>
        <div class="avatar-info">
          <h4 style="color: ${escapeHtml(av.color)}">${escapeHtml(av.name)}</h4>
          <p>${escapeHtml(av.specialName || av.title)}</p>
        </div>
      `;

      btn.addEventListener('click', () => {
        selectedAvatar = av.id;
        saveSession({ avatar: selectedAvatar });
        document.querySelectorAll('.avatar-card').forEach((c) => {
          c.classList.toggle('selected', c.dataset.avatar === selectedAvatar);
        });
      });

      avatarGrid.appendChild(btn);
    });
  }

  async function loadLeaderboard() {
    try {
      const res = await fetch('/api/leaderboard?limit=15');
      const data = await res.json();
      const rows = data.leaderboard || [];

      if (rows.length === 0) {
        lbBody.innerHTML = `
          <tr>
            <td colspan="7" style="text-align: center; color: var(--text-muted); padding: 24px;">
              No matches recorded yet. Be the first arena champion!
            </td>
          </tr>
        `;
        return;
      }

      lbBody.innerHTML = rows
        .map((row) => {
          const rankClass = row.rank <= 3 ? `rank-${row.rank}` : '';
          return `
            <tr>
              <td><span class="rank-badge ${rankClass}">${row.rank}</span></td>
              <td style="font-weight: 600; color: #fff;">${escapeHtml(row.nickname)}</td>
              <td style="color: var(--neon-green); font-weight: 600;">${row.totalWins}</td>
              <td>${row.totalMatches}</td>
              <td>${row.totalKills}</td>
              <td>${row.winPercentage}%</td>
              <td style="color: var(--neon-blue); font-weight: 600;">${row.highestScore}</td>
            </tr>
          `;
        })
        .join('');
    } catch {
      lbBody.innerHTML = `
        <tr>
          <td colspan="7" style="text-align: center; color: var(--danger); padding: 20px;">
            Failed to load leaderboard.
          </td>
        </tr>
      `;
    }
  }

  function validateNickname() {
    const nick = nicknameInput.value.trim();
    if (nick.length < 2 || nick.length > 16) {
      showToast('Please enter a callsign between 2 and 16 characters.', 'error');
      nicknameInput.focus();
      return null;
    }
    return nick;
  }

  function setBusy(state) {
    busy = state;
    playNowBtn.disabled = state;
    createRoomBtn.disabled = state;
    joinRoomBtn.disabled = state;
  }

  async function enterLobbyWithEvent(eventName, extraPayload = {}) {
    if (busy) return;
    const nickname = validateNickname();
    if (!nickname) return;

    setBusy(true);
    saveSession({ nickname, avatar: selectedAvatar });

    const res = await emitAck(eventName, {
      playerId: session.playerId,
      nickname,
      avatar: selectedAvatar,
      ...extraPayload,
    });

    setBusy(false);

    if (!res.ok) {
      showToast(res.error || 'Unable to enter room.', 'error');
      return;
    }

    saveSession({ nickname, avatar: selectedAvatar, roomCode: res.room.code });
    window.location.href = `/lobby.html?room=${encodeURIComponent(res.room.code)}`;
  }

  playNowBtn.addEventListener('click', () => enterLobbyWithEvent('quickMatch'));
  createRoomBtn.addEventListener('click', () => enterLobbyWithEvent('createRoom', { isPublic: false }));
  joinRoomBtn.addEventListener('click', () => {
    const code = roomCodeInput.value.trim().toUpperCase();
    if (!/^[A-Z2-9]{6}$/.test(code)) {
      showToast('Enter a valid 6-character room code.', 'error');
      roomCodeInput.focus();
      return;
    }
    enterLobbyWithEvent('joinRoom', { roomCode: code });
  });

  roomCodeInput.addEventListener('input', () => {
    roomCodeInput.value = roomCodeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  });

  roomCodeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') joinRoomBtn.click();
  });

  nicknameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      if (roomCodeInput.value.trim().length === 6) joinRoomBtn.click();
      else playNowBtn.click();
    }
  });

  refreshLbBtn.addEventListener('click', loadLeaderboard);

  // Subtle ambient background particles
  function startParticles() {
    const canvas = document.getElementById('bg-particles');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let w = (canvas.width = window.innerWidth);
    let h = (canvas.height = window.innerHeight);
    window.addEventListener('resize', () => {
      w = canvas.width = window.innerWidth;
      h = canvas.height = window.innerHeight;
    });

    const dots = Array.from({ length: 36 }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      vx: (Math.random() - 0.5) * 0.35,
      vy: (Math.random() - 0.5) * 0.35,
      r: 1.2 + Math.random() * 2,
      c: Math.random() > 0.5 ? 'rgba(0, 240, 255, 0.35)' : 'rgba(168, 85, 247, 0.35)',
    }));

    function frame() {
      ctx.clearRect(0, 0, w, h);
      for (const d of dots) {
        d.x += d.vx;
        d.y += d.vy;
        if (d.x < 0) d.x = w;
        if (d.x > w) d.x = 0;
        if (d.y < 0) d.y = h;
        if (d.y > h) d.y = 0;
        ctx.fillStyle = d.c;
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
        ctx.fill();
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  loadConfig();
  loadLeaderboard();
  startParticles();
})();
