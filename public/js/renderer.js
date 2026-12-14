/**
 * HTML5 Canvas 2D Arena & Minimap Renderer
 * Renders cyber floor grid, tactical obstacles, power-ups,
 * character hulls, weapons, shields, projectiles, particles, and floating numbers.
 */

(function (global) {
  class ArenaRenderer {
    constructor(canvas, minimapCanvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.minimapCanvas = minimapCanvas;
      this.mctx = minimapCanvas ? minimapCanvas.getContext('2d') : null;

      this.highQuality = localStorage.getItem('ba_hq') !== '0';
      this.screenShakeEnabled = localStorage.getItem('ba_shake') !== '0';
      this.shakeMag = 0;

      this.particles = [];
      this.floatingTexts = [];
      this.shockwaves = [];

      this.camera = { x: 800, y: 500 };
      this.viewScale = 1;
    }

    resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth;
      const h = window.innerHeight;
      this.canvas.width = Math.floor(w * dpr);
      this.canvas.height = Math.floor(h * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.viewW = w;
      this.viewH = h;
      // Scale comfortably for 1080p, 720p, and mobile viewports
      this.viewScale = Math.max(0.62, Math.min(1.15, Math.min(w / 1150, h / 720)));
    }

    addShake(amount) {
      if (!this.screenShakeEnabled) return;
      this.shakeMag = Math.min(18, this.shakeMag + amount);
    }

    spawnBurst(x, y, color, count = 10, speed = 180) {
      const n = this.highQuality ? count : Math.ceil(count / 2);
      for (let i = 0; i < n; i++) {
        const angle = Math.random() * Math.PI * 2;
        const spd = speed * (0.35 + Math.random() * 0.75);
        this.particles.push({
          x,
          y,
          vx: Math.cos(angle) * spd,
          vy: Math.sin(angle) * spd,
          r: 2 + Math.random() * 3,
          color,
          life: 0.35 + Math.random() * 0.25,
          maxLife: 0.6,
        });
      }
    }

    spawnFloatingText(x, y, text, color = '#ffffff') {
      this.floatingTexts.push({
        x,
        y,
        text,
        color,
        life: 0.85,
        maxLife: 0.85,
      });
    }

    spawnShockwave(x, y, maxRadius, color) {
      this.shockwaves.push({
        x,
        y,
        radius: 14,
        maxRadius,
        color,
        life: 0.35,
        maxLife: 0.35,
      });
    }

    worldToScreen(wx, wy) {
      const cx = this.viewW / 2;
      const cy = this.viewH / 2;
      return {
        x: (wx - this.camera.x) * this.viewScale + cx,
        y: (wy - this.camera.y) * this.viewScale + cy,
      };
    }

    screenToWorld(sx, sy) {
      const cx = this.viewW / 2;
      const cy = this.viewH / 2;
      return {
        x: (sx - cx) / this.viewScale + this.camera.x,
        y: (sy - cy) / this.viewScale + this.camera.y,
      };
    }

    updateEffects(dt) {
      this.shakeMag = Math.max(0, this.shakeMag - dt * 36);

      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.94;
        p.vy *= 0.94;
        p.life -= dt;
        if (p.life <= 0) this.particles.splice(i, 1);
      }

      for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
        const ft = this.floatingTexts[i];
        ft.y -= 36 * dt;
        ft.life -= dt;
        if (ft.life <= 0) this.floatingTexts.splice(i, 1);
      }

      for (let i = this.shockwaves.length - 1; i >= 0; i--) {
        const sw = this.shockwaves[i];
        sw.life -= dt;
        const progress = 1 - sw.life / sw.maxLife;
        sw.radius = 18 + (sw.maxRadius - 18) * progress;
        if (sw.life <= 0) this.shockwaves.splice(i, 1);
      }
    }

    render({ arena, state, localPlayerId, avatars, nowMs }) {
      if (!arena || !state) return;

      const ctx = this.ctx;
      const localPlayer = state.players.find((p) => p.id === localPlayerId);

      // Smooth camera tracking toward local player
      if (localPlayer) {
        this.camera.x += (localPlayer.x - this.camera.x) * 0.16;
        this.camera.y += (localPlayer.y - this.camera.y) * 0.16;
      }

      ctx.fillStyle = '#04060e';
      ctx.fillRect(0, 0, this.viewW, this.viewH);

      ctx.save();
      const shakeX = this.shakeMag > 0 ? (Math.random() - 0.5) * this.shakeMag : 0;
      const shakeY = this.shakeMag > 0 ? (Math.random() - 0.5) * this.shakeMag : 0;

      ctx.translate(this.viewW / 2 + shakeX, this.viewH / 2 + shakeY);
      ctx.scale(this.viewScale, this.viewScale);
      ctx.translate(-this.camera.x, -this.camera.y);

      // Arena floor background
      ctx.fillStyle = '#080d1c';
      ctx.fillRect(0, 0, arena.width, arena.height);

      // Tactical cyber grid
      ctx.strokeStyle = 'rgba(0, 240, 255, 0.065)';
      ctx.lineWidth = 1;
      const gridStep = 80;
      ctx.beginPath();
      for (let x = 0; x <= arena.width; x += gridStep) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, arena.height);
      }
      for (let y = 0; y <= arena.height; y += gridStep) {
        ctx.moveTo(0, y);
        ctx.lineTo(arena.width, y);
      }
      ctx.stroke();

      // Arena outer neon boundary
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 4;
      if (this.highQuality) {
        ctx.shadowColor = '#00f0ff';
        ctx.shadowBlur = 16;
      }
      ctx.strokeRect(0, 0, arena.width, arena.height);
      ctx.shadowBlur = 0;

      // Obstacles
      for (const obs of arena.obstacles) {
        ctx.fillStyle = '#111936';
        ctx.fillRect(obs.x, obs.y, obs.w, obs.h);
        ctx.strokeStyle = 'rgba(168, 85, 247, 0.65)';
        ctx.lineWidth = 2;
        ctx.strokeRect(obs.x, obs.y, obs.w, obs.h);

        // Inner bevel detail
        ctx.strokeStyle = 'rgba(0, 240, 255, 0.18)';
        ctx.lineWidth = 1;
        ctx.strokeRect(obs.x + 6, obs.y + 6, obs.w - 12, obs.h - 12);
      }

      // Power-ups
      const bob = Math.sin(nowMs * 0.005) * 4;
      for (const pu of state.powerups) {
        const py = pu.y + bob;
        const puColor =
          pu.type === 'health' ? '#00ff9d' : pu.type === 'speed' ? '#00f0ff' : '#ffb800';
        const puLabel = pu.type === 'health' ? '+' : pu.type === 'speed' ? '⚡' : '🛡';

        ctx.save();
        if (this.highQuality) {
          ctx.shadowColor = puColor;
          ctx.shadowBlur = 14;
        }
        ctx.fillStyle = 'rgba(10, 15, 32, 0.9)';
        ctx.strokeStyle = puColor;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(pu.x, py, 17, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.shadowBlur = 0;
        ctx.fillStyle = puColor;
        ctx.font = 'bold 16px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(puLabel, pu.x, py + 1);
        ctx.restore();
      }

      // Shockwaves
      for (const sw of this.shockwaves) {
        ctx.save();
        ctx.globalAlpha = Math.max(0, sw.life / sw.maxLife);
        ctx.strokeStyle = sw.color;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(sw.x, sw.y, sw.radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Projectiles
      for (const pr of state.projectiles) {
        ctx.save();
        if (this.highQuality) {
          ctx.shadowColor = pr.color;
          ctx.shadowBlur = 10;
        }
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(pr.x, pr.y, 5, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = pr.color;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(pr.x, pr.y);
        ctx.lineTo(pr.x - pr.vx * 0.022, pr.y - pr.vy * 0.022);
        ctx.stroke();
        ctx.restore();
      }

      // Players
      for (const p of state.players) {
        if (!p.alive) continue;
        const av = (avatars && avatars[p.avatar]) || { color: '#00f0ff', secondary: '#0066ff' };
        const isMe = p.id === localPlayerId;

        ctx.save();
        if (p.invuln) {
          ctx.globalAlpha = 0.5 + 0.35 * Math.sin(nowMs * 0.02);
        }

        // Speed boost aura
        if (p.speedBoost) {
          ctx.strokeStyle = 'rgba(0, 240, 255, 0.55)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(p.x, p.y, arena.playerRadius + 8, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Active shield ring
        if (p.shield > 0) {
          ctx.strokeStyle = '#ffb800';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(p.x, p.y, arena.playerRadius + 5, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Weapon barrel rotated by player.angle
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle);
        ctx.fillStyle = '#d8e6ff';
        ctx.fillRect(10, -4, 20, 8);
        ctx.fillStyle = av.color;
        ctx.fillRect(24, -3, 8, 6);
        ctx.restore();

        // Player body
        if (this.highQuality) {
          ctx.shadowColor = av.color;
          ctx.shadowBlur = isMe ? 18 : 11;
        }
        const grad = ctx.createRadialGradient(p.x - 6, p.y - 6, 4, p.x, p.y, arena.playerRadius);
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.45, av.color);
        grad.addColorStop(1, av.secondary || '#091229');

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(p.x, p.y, arena.playerRadius, 0, Math.PI * 2);
        ctx.fill();

        ctx.shadowBlur = 0;
        ctx.strokeStyle = isMe ? '#ffffff' : 'rgba(255,255,255,0.4)';
        ctx.lineWidth = isMe ? 2.5 : 1.5;
        ctx.stroke();

        // Overhead nickname + HP bar
        ctx.globalAlpha = 1;
        ctx.font = '600 13px Rajdhani, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = isMe ? '#00f0ff' : '#eef4ff';
        ctx.fillText(p.nickname, p.x, p.y - arena.playerRadius - 18);

        const barW = 46;
        const barH = 5;
        const bx = p.x - barW / 2;
        const by = p.y - arena.playerRadius - 12;
        ctx.fillStyle = 'rgba(0,0,0,0.65)';
        ctx.fillRect(bx, by, barW, barH);
        const hpRatio = Math.max(0, Math.min(1, p.hp / p.maxHp));
        ctx.fillStyle = hpRatio > 0.35 ? '#00ff9d' : '#ff4466';
        ctx.fillRect(bx, by, barW * hpRatio, barH);

        ctx.restore();
      }

      // Particles
      for (const pt of this.particles) {
        ctx.save();
        ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Floating damage/pickup texts
      for (const ft of this.floatingTexts) {
        ctx.save();
        ctx.globalAlpha = Math.max(0, ft.life / ft.maxLife);
        ctx.font = 'bold 14px Orbitron, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = ft.color;
        ctx.fillText(ft.text, ft.x, ft.y);
        ctx.restore();
      }

      ctx.restore();

      // Render Mini-Map
      this._renderMinimap(arena, state, localPlayerId, avatars);
    }

    _renderMinimap(arena, state, localPlayerId, avatars) {
      if (!this.mctx || !this.minimapCanvas) return;
      const mc = this.minimapCanvas;
      const mctx = this.mctx;
      const sx = mc.width / arena.width;
      const sy = mc.height / arena.height;

      mctx.clearRect(0, 0, mc.width, mc.height);
      mctx.fillStyle = '#060a17';
      mctx.fillRect(0, 0, mc.width, mc.height);

      // Obstacles
      mctx.fillStyle = 'rgba(168, 85, 247, 0.45)';
      for (const obs of arena.obstacles) {
        mctx.fillRect(obs.x * sx, obs.y * sy, obs.w * sx, obs.h * sy);
      }

      // Powerups
      for (const pu of state.powerups) {
        mctx.fillStyle = pu.type === 'health' ? '#00ff9d' : pu.type === 'speed' ? '#00f0ff' : '#ffb800';
        mctx.beginPath();
        mctx.arc(pu.x * sx, pu.y * sy, 2.5, 0, Math.PI * 2);
        mctx.fill();
      }

      // Players
      for (const p of state.players) {
        if (!p.alive) continue;
        const isMe = p.id === localPlayerId;
        const av = avatars && avatars[p.avatar];
        mctx.fillStyle = isMe ? '#ffffff' : (av ? av.color : '#ff2a85');
        mctx.beginPath();
        mctx.arc(p.x * sx, p.y * sy, isMe ? 4.2 : 3.2, 0, Math.PI * 2);
        mctx.fill();
      }
    }
  }

  global.ArenaRenderer = ArenaRenderer;
})(window);
