/**
 * Shared Socket.IO Client & Session Helper
 * Manages per-tab player identity (safe across HTTP LAN & HTTPS),
 * promise-based socket acknowledgements, and toast notifications.
 */

(function (global) {
  function generateSafeId() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return global.crypto.randomUUID();
    }
    if (global.crypto && typeof global.crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      global.crypto.getRandomValues(bytes);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    }
    return 'p_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
  }

  function getSession() {
    let playerId = sessionStorage.getItem('ba_player_id');
    if (!playerId) {
      playerId = generateSafeId();
      sessionStorage.setItem('ba_player_id', playerId);
    }

    const nickname =
      sessionStorage.getItem('ba_nickname') || localStorage.getItem('ba_last_nickname') || '';
    const avatar =
      sessionStorage.getItem('ba_avatar') || localStorage.getItem('ba_last_avatar') || 'striker';
    const roomCode = sessionStorage.getItem('ba_room_code') || '';

    return { playerId, nickname, avatar, roomCode };
  }

  function saveSession({ nickname, avatar, roomCode }) {
    if (typeof nickname === 'string') {
      sessionStorage.setItem('ba_nickname', nickname);
      localStorage.setItem('ba_last_nickname', nickname);
    }
    if (typeof avatar === 'string') {
      sessionStorage.setItem('ba_avatar', avatar);
      localStorage.setItem('ba_last_avatar', avatar);
    }
    if (typeof roomCode === 'string') {
      if (roomCode) sessionStorage.setItem('ba_room_code', roomCode);
      else sessionStorage.removeItem('ba_room_code');
    }
  }

  function clearRoomSession() {
    sessionStorage.removeItem('ba_room_code');
  }

  function createSocketClient() {
    const socket = global.io({
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 8,
      reconnectionDelay: 600,
    });

    function emitAck(event, payload = {}, timeoutMs = 6000) {
      return new Promise((resolve) => {
        if (!socket.connected) {
          resolve({ ok: false, error: 'Not connected to game server. Reconnecting...' });
          return;
        }
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve({ ok: false, error: 'Server timed out. Please try again.' });
          }
        }, timeoutMs);

        socket.emit(event, payload, (response) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(response || { ok: true });
        });
      });
    }

    return { socket, emitAck };
  }

  function showToast(message, type = 'info', durationMs = 3600) {
    let container = document.getElementById('toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toast-container';
      container.className = 'toast-container';
      document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    container.appendChild(toast);

    requestAnimationFrame(() => toast.classList.add('show'));

    setTimeout(() => {
      toast.classList.remove('show');
      setTimeout(() => toast.remove(), 260);
    }, durationMs);
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = String(str ?? '');
    return div.innerHTML;
  }

  global.BattleClient = {
    getSession,
    saveSession,
    clearRoomSession,
    createSocketClient,
    showToast,
    escapeHtml,
  };
})(window);
