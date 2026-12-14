# BATTLE ARENA — Real-Time Multiplayer Browser Game

**BATTLE ARENA** is a fast-paced 2D top-down multiplayer arena combat game built with **Node.js**, **Express**, **Socket.IO**, **HTML5 Canvas**, **CSS3**, **JavaScript**, and **SQLite**.

Up to **4 players per room** can join across different browser windows or devices over the network, select unique Cyber Gladiator avatars with signature abilities, battle around tactical arena cover, grab power-ups, and compete for top spots on the persistent global leaderboard.

---

## Features

- **Real-Time Authoritative Multiplayer (60 Hz Simulation / 30 Hz Network Sync)**
  - Server-authoritative movement, obstacle collision, projectile physics, shield absorption, cooldowns, and scoring (clients cannot spoof kills, HP, or scores).
  - Seamless room transitions across Landing → Lobby → Live Arena with automatic reconnection handling.
- **Multiplayer Room & Matchmaking System**
  - **Play Now**: Automatic public matchmaking.
  - **Create Room**: Generates a unique 6-character invite code + shareable invite link.
  - **Join Room**: Validated room-code entry with up to 4 players per room, ready-up system, host controls, match timer options (`90s`, `120s`, `180s`), and real-time lobby chat.
- **4 Cyber Gladiator Classes & Special Abilities (`Spacebar`)**
  - **Striker** *(Cyber Vanguard)* — **Dash Surge**: High-speed burst dash + 2.5s speed boost.
  - **Nova** *(Arcane Weaver)* — **Shockwave Pulse**: 360° plasma AoE dealing 30 damage + knockback.
  - **Titan** *(Heavy Enforcer)* — **Aegis Barrier**: Grants +45 energy shield for 6 seconds.
  - **Phantom** *(Shadow Assassin)* — **Phase Blink**: Instant directional warp + brief haste.
- **Arena Power-Ups**
  - **Med-Core (`+35 HP`)**, **Hyper Boost (`+45% Speed`)**, and **Aegis Orb (`+50 Shield`)**.
- **Professional Game HUD & Audio**
  - Full-screen HiDPI HTML5 Canvas with smooth snapshot interpolation, particles, floating damage text, and screen shake.
  - Live Health, Shield, Special Cooldown, Countdown Timer, Ping (`ms`), Kill Feed, Live Scoreboard, and toggleable Mini-Map.
  - Procedural Web Audio API sound effects with Volume & Mute (`M`) controls and a Tactical Settings menu (`Esc`).
  - Mobile virtual joystick & action buttons for touch devices.
- **Persistent Global Leaderboard (SQLite)**
  - Tracks total wins, matches, kills, win percentage, and highest score using Node's built-in `node:sqlite` (with automatic JSON fallback if running on an older Node version).

---

## Project Structure

```text
BATTLE ARENA/
  database/
    database.js          # SQLite persistence & leaderboard queries
  public/
    css/
      style.css          # Futuristic neon theme (landing & lobby)
      game.css           # Fullscreen canvas HUD & modal styles
    js/
      socket.js          # Shared Socket.IO client & session manager
      main.js            # Landing page, matchmaking, leaderboard UI
      lobby.js           # Waiting lobby, ready state, squad chat
      audio.js           # Procedural Web Audio API SFX engine
      renderer.js        # 2D Canvas & Mini-map renderer
      game.js            # Client game loop, interpolation & controls
    index.html           # Landing page
    lobby.html           # Waiting lobby
    game.html            # Live arena gameplay page
  server/
    gameConfig.js        # Shared arena geometry, avatars & constants
    roomManager.js       # Room lifecycle, capacity & session grace
    gameManager.js       # Authoritative 60Hz game physics & combat
    socketHandler.js     # Rate-limited Socket.IO event handlers
  tests/
    multiplayer.test.js  # Automated multi-client integration suite
  server.js              # Express + Socket.IO server entry point
  package.json
  .node-version
  .gitignore
  README.md
```

---

## Controls

| Action | Control |
| --- | --- |
| Move | `W` `A` `S` `D` or Arrow Keys |
| Aim | Mouse Cursor |
| Fire Primary Weapon | Left Mouse Click (hold supported) |
| Special Ability | `Spacebar` |
| Mute / Unmute Audio | `M` |
| Pause / Settings Menu | `Esc` |

---

## Local Setup (Windows PowerShell)

### Prerequisites
- **Node.js v22.5+** (recommended **v24.x** for built-in `node:sqlite`) and **npm**.

### 1. Install Dependencies
Open Windows PowerShell in the project folder and run:

```powershell
npm install
```

### 2. Start the Server
```powershell
npm start
```

Or run in development watch mode:
```powershell
npm run dev
```

Open your browser to:
- **Player 1:** `http://localhost:3000`
- **Player 2 (another browser window or tab):** `http://localhost:3000`
- **Other devices on the same Wi-Fi/LAN:** Find your machine's local IPv4 address using `ipconfig` in PowerShell, then open `http://<YOUR_LOCAL_IP>:3000` on phones or other laptops.

### 3. Run Automated Multiplayer Integration Tests
```powershell
npm test
```

---

## Deployment Guide (Render)

You can deploy **BATTLE ARENA** for free on **Render** so players across different networks and devices can play together online:

1. Push this project to a GitHub repository.
2. Sign in to [Render](https://render.com) and click **New + → Web Service**.
3. Connect your GitHub repository.
4. Configure the Web Service:
   - **Environment:** `Node`
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Node Version:** `.node-version` (`24`) and `package.json` `"engines": { "node": ">=22.0.0" }` are already included.
5. *(Optional for persistent SQLite across restarts on Render)*: Attach a **Render Disk** mounted at `/opt/render/project/src/database` (free tier without a disk still runs SQLite in-instance, though ephemeral restarts reset local files).
6. Click **Create Web Service**. Once live, share the generated `https://<your-app>.onrender.com` URL with friends!

---

## Security & Reliability Highlights

- **Authoritative Server:** Movement speed, obstacle collisions, fire rates, damage, shields, power-ups, and scores are all computed strictly server-side.
- **Input Sanitization & Validation:** Nicknames are stripped of HTML/control characters; room codes are validated against `/^[A-Z2-9]{6}$/`.
- **Rate Limiting:** Per-socket sliding-window rate limits protect movement, attack, chat, and room creation events.
- **Graceful Disconnections:** Grace periods preserve sessions across page transitions (`lobby.html` → `game.html`), transfer host automatically if the host leaves, clean up empty rooms, and award forfeit victories if all opponents disconnect mid-match.
