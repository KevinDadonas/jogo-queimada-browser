(() => {
  'use strict';

  /* ==================== CONSTANTS ==================== */
  const COURT_W = 1280;
  const COURT_H = 720;
  const MARGIN_X = 76;
  const MARGIN_Y = 66;
  const PLAY_LEFT = MARGIN_X;
  const PLAY_RIGHT = COURT_W - MARGIN_X;
  const PLAY_TOP = MARGIN_Y;
  const PLAY_BOTTOM = COURT_H - MARGIN_Y;
  const CENTER_X = COURT_W / 2;
  const CENTER_Y = COURT_H / 2;

  const DIFFICULTY = {
    easy:   { reaction: 0.45, accuracy: 0.45, dodgeChance: 0.22, catchChance: 0.14, speedMult: 0.84, throwCooldown: 1.65 },
    normal: { reaction: 0.25, accuracy: 0.72, dodgeChance: 0.46, catchChance: 0.28, speedMult: 0.96, throwCooldown: 1.15 },
    hard:   { reaction: 0.12, accuracy: 0.90, dodgeChance: 0.68, catchChance: 0.42, speedMult: 1.06, throwCooldown: 0.82 }
  };

  /* ==================== UTILS ==================== */
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const dist = (x1, y1, x2, y2) => Math.hypot(x2 - x1, y2 - y1);
  const angleLerp = (a, b, t) => {
    let diff = ((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    return a + diff * t;
  };
  const easeOutCubic = t => 1 - Math.pow(1 - t, 3);

  /* ==================== AUDIO MANAGER ==================== */
  class AudioManager {
    constructor() {
      this.ctx = null;
      this.enabled = true;
    }

    init() {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) this.ctx = new AC();
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    }

    toggle() {
      this.enabled = !this.enabled;
      return this.enabled;
    }

    _tone(freq, endFreq, dur, type = 'sine', vol = 0.16, delay = 0) {
      if (!this.enabled || !this.ctx) return;
      const now = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq !== null) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + dur);
      }
      gain.gain.setValueAtTime(vol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    }

    _noise(dur, vol = 0.14, freq = 900) {
      if (!this.enabled || !this.ctx) return;
      const bufSize = Math.floor(this.ctx.sampleRate * dur);
      const buf = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = freq;
      const gain = this.ctx.createGain();
      const now = this.ctx.currentTime;
      gain.gain.setValueAtTime(vol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      src.start(now);
    }

    playThrow() {
      this._noise(0.14, 0.15, 700);
      this._tone(280, 110, 0.15, 'triangle', 0.12);
    }

    playBounce() {
      this._tone(160, 70, 0.09, 'sine', 0.12);
    }

    playHit() {
      this._noise(0.16, 0.22, 320);
      this._tone(190, 48, 0.18, 'sawtooth', 0.18);
    }

    playCatch() {
      this._tone(420, 680, 0.12, 'triangle', 0.16);
      this._tone(680, 920, 0.1, 'sine', 0.1, 0.05);
    }

    playEliminate() {
      this._noise(0.28, 0.24, 240);
      this._tone(240, 52, 0.35, 'sawtooth', 0.2);
      this._tone(180, 40, 0.4, 'square', 0.09, 0.04);
    }

    playDodge() {
      this._noise(0.16, 0.1, 1400);
      this._tone(320, 560, 0.14, 'sine', 0.09);
    }

    playVictory() {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((n, i) => this._tone(n, n, 0.28, 'triangle', 0.14, i * 0.11));
    }

    playDefeat() {
      const notes = [392, 349.23, 311.13, 261.63];
      notes.forEach((n, i) => this._tone(n, n * 0.96, 0.32, 'sawtooth', 0.1, i * 0.14));
    }
  }

  /* ==================== INPUT MANAGER ==================== */
  class InputManager {
    constructor(canvas) {
      this.canvas = canvas;
      this.keys = new Set();
      this.mouseX = CENTER_X;
      this.mouseY = CENTER_Y;
      this.mouseDownLeft = false;
      this.justPressedThrow = false;
      this.justReleasedThrow = false;
      this.justPressedCancelThrow = false;
      this.justPressedCatch = false;
      this.justPressedDodge = false;
      this.justPressedPause = false;
      this.scale = 1;
      this.offsetX = 0;
      this.offsetY = 0;

      window.addEventListener('keydown', e => {
        const code = e.code;
        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
          e.preventDefault();
        }
        if (!this.keys.has(code)) {
          if (code === 'Space') this.justPressedDodge = true;
          if (code === 'KeyE') this.justPressedCatch = true;
          if (code === 'Escape') this.justPressedPause = true;
        }
        this.keys.add(code);
      });

      window.addEventListener('keyup', e => {
        this.keys.delete(e.code);
      });

      canvas.addEventListener('mousemove', e => {
        const rect = canvas.getBoundingClientRect();
        this.mouseX = (e.clientX - rect.left - this.offsetX) / this.scale;
        this.mouseY = (e.clientY - rect.top - this.offsetY) / this.scale;
      });

      canvas.addEventListener('mousedown', e => {
        if (e.button === 0) {
          this.mouseDownLeft = true;
          this.justPressedThrow = true;
        } else if (e.button === 2) {
          if (this.mouseDownLeft) {
            this.justPressedCancelThrow = true;
            this.mouseDownLeft = false;
            this.justReleasedThrow = false;
          } else {
            this.justPressedCatch = true;
          }
        }
      });

      window.addEventListener('mouseup', e => {
        if (e.button === 0) {
          if (this.mouseDownLeft && !this.justPressedCancelThrow) this.justReleasedThrow = true;
          this.mouseDownLeft = false;
        }
      });

      canvas.addEventListener('contextmenu', e => e.preventDefault());
    }

    getMoveVector() {
      let x = 0, y = 0;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) y -= 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) y += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;
      const len = Math.hypot(x, y);
      if (len > 0) { x /= len; y /= len; }
      return { x, y };
    }

    consumeActions() {
      const res = {
        throw: this.justPressedThrow,
        releaseThrow: this.justReleasedThrow,
        cancelThrow: this.justPressedCancelThrow,
        holdThrow: this.mouseDownLeft,
        catch: this.justPressedCatch,
        dodge: this.justPressedDodge,
        pause: this.justPressedPause
      };
      this.justPressedThrow = false;
      this.justReleasedThrow = false;
      this.justPressedCancelThrow = false;
      this.justPressedCatch = false;
      this.justPressedDodge = false;
      this.justPressedPause = false;
      return res;
    }
  }

  /* ==================== PARTICLE SYSTEM ==================== */
  class ParticleSystem {
    constructor() {
      this.particles = [];
      this.rings = [];
      this.texts = [];
    }

    clear() {
      this.particles.length = 0;
      this.rings.length = 0;
      this.texts.length = 0;
    }

    spawnDust(x, y, vx = 0, vy = 0) {
      if (this.particles.length > 260) return;
      this.particles.push({
        x, y,
        vx: vx * 0.25 + (Math.random() - 0.5) * 32,
        vy: vy * 0.25 + (Math.random() - 0.5) * 32,
        size: 3 + Math.random() * 4,
        life: 0.28 + Math.random() * 0.2,
        maxLife: 0.48,
        color: 'rgba(220, 232, 248, 0.35)',
        drag: 0.92
      });
    }

    spawnBurst(x, y, color, count = 14, speed = 220, size = 5) {
      for (let i = 0; i < count; i++) {
        const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
        const spd = speed * (0.45 + Math.random() * 0.65);
        this.particles.push({
          x, y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          size: size * (0.6 + Math.random() * 0.7),
          life: 0.35 + Math.random() * 0.28,
          maxLife: 0.63,
          color,
          drag: 0.91
        });
      }
    }

    spawnRing(x, y, color, maxRadius = 64, life = 0.35) {
      this.rings.push({ x, y, color, radius: 10, maxRadius, life, maxLife: life });
    }

    spawnText(x, y, text, color = '#ffd54f') {
      this.texts.push({ x, y, vy: -52, text, color, life: 0.95, maxLife: 0.95 });
    }

    update(dt) {
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= Math.pow(p.drag, dt * 60);
        p.vy *= Math.pow(p.drag, dt * 60);
        p.life -= dt;
        if (p.life <= 0) this.particles.splice(i, 1);
      }

      for (let i = this.rings.length - 1; i >= 0; i--) {
        const r = this.rings[i];
        r.life -= dt;
        const prog = 1 - Math.max(0, r.life / r.maxLife);
        r.radius = lerp(10, r.maxRadius, easeOutCubic(prog));
        if (r.life <= 0) this.rings.splice(i, 1);
      }

      for (let i = this.texts.length - 1; i >= 0; i--) {
        const t = this.texts[i];
        t.y += t.vy * dt;
        t.vy *= 0.95;
        t.life -= dt;
        if (t.life <= 0) this.texts.splice(i, 1);
      }
    }

    draw(ctx) {
      for (const r of this.rings) {
        const a = clamp(r.life / r.maxLife, 0, 1);
        ctx.save();
        ctx.globalAlpha = a * 0.85;
        ctx.strokeStyle = r.color;
        ctx.lineWidth = 3 * a + 1;
        ctx.beginPath();
        ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      for (const p of this.particles) {
        const a = clamp(p.life / p.maxLife, 0, 1);
        ctx.save();
        ctx.globalAlpha = a;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(1, p.size * a), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      for (const t of this.texts) {
        const a = clamp(t.life / t.maxLife, 0, 1);
        ctx.save();
        ctx.globalAlpha = a;
        ctx.font = '900 18px "Segoe UI", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillText(t.text, t.x + 2, t.y + 2);
        ctx.fillStyle = t.color;
        ctx.fillText(t.text, t.x, t.y);
        ctx.restore();
      }
    }
  }

  /* ==================== PHYSICS ==================== */
  const Physics = {
    clampPlayerToCourt(p) {
      const r = p.radius;
      if (p.team === 'blue') {
        p.x = clamp(p.x, PLAY_LEFT + r, CENTER_X - r - 4);
      } else {
        p.x = clamp(p.x, CENTER_X + r + 4, PLAY_RIGHT - r);
      }
      p.y = clamp(p.y, PLAY_TOP + r, PLAY_BOTTOM - r);
    },

    circleHit(a, b) {
      return dist(a.x, a.y, b.x, b.y) < (a.radius + b.radius);
    }
  };

  /* ==================== BALL ==================== */
  class Ball {
    constructor(x, y) {
      this.x = x;
      this.y = y;
      this.z = 0;
      this.vx = 0;
      this.vy = 0;
      this.vz = 0;
      this.radius = 13;
      this.rotation = 0;
      this.state = 'FREE'; // FREE | HELD | THROWN
      this.owner = null;
      this.lastThrowerTeam = null;
      this.trail = [];
      this.canHit = false;
    }

    reset() {
      this.x = CENTER_X;
      this.y = CENTER_Y;
      this.z = 24;
      this.vx = 0;
      this.vy = 0;
      this.vz = 0;
      this.rotation = 0;
      this.state = 'FREE';
      this.owner = null;
      this.lastThrowerTeam = null;
      this.trail.length = 0;
      this.canHit = false;
    }

    attachTo(player) {
      this.owner = player;
      this.state = 'HELD';
      this.vx = 0;
      this.vy = 0;
      this.vz = 0;
      this.z = 18;
      this.canHit = false;
      this.trail.length = 0;
      player.hasBall = true;
    }

    release(player, dirX, dirY, speed) {
      const len = Math.hypot(dirX, dirY) || 1;
      const nx = dirX / len;
      const ny = dirY / len;
      player.hasBall = false;
      this.owner = null;
      this.state = 'THROWN';
      this.lastThrowerTeam = player.team;
      this.x = player.x + nx * (player.radius + this.radius + 4);
      this.y = player.y + ny * (player.radius + this.radius + 4);
      this.z = 22;
      this.vx = nx * speed;
      this.vy = ny * speed;
      this.vz = 85;
      this.canHit = true;
    }

    deflect(dirX, dirY, speed = 260) {
      const len = Math.hypot(dirX, dirY) || 1;
      this.vx = (dirX / len) * speed;
      this.vy = (dirY / len) * speed;
      this.vz = 150;
      this.state = 'FREE';
      this.canHit = false;
      this.lastThrowerTeam = null;
    }

    update(dt, audio, particles) {
      if (this.state === 'HELD' && this.owner) {
        const hand = this.owner.getHandWorldPos();
        this.x = hand.x;
        this.y = hand.y;
        this.z = 20;
        this.rotation += dt * 1.4;
        return;
      }

      // Gravity simulation
      const gravity = 520;
      this.vz -= gravity * dt;
      this.z += this.vz * dt;

      if (this.z <= 0) {
        this.z = 0;
        if (Math.abs(this.vz) > 45) {
          this.vz = -this.vz * 0.58;
          audio.playBounce();
          particles.spawnRing(this.x, this.y, 'rgba(255,213,79,0.45)', 28, 0.22);
        } else {
          this.vz = 0;
        }
        // Friction when touching ground
        this.vx *= Math.pow(0.86, dt * 60);
        this.vy *= Math.pow(0.86, dt * 60);
        if (this.state === 'THROWN' && Math.hypot(this.vx, this.vy) < 260) {
          this.state = 'FREE';
          this.canHit = false;
        }
      } else {
        // Air drag
        this.vx *= Math.pow(0.992, dt * 60);
        this.vy *= Math.pow(0.992, dt * 60);
      }

      this.x += this.vx * dt;
      this.y += this.vy * dt;

      const spd = Math.hypot(this.vx, this.vy);
      this.rotation += spd * dt * 0.03;

      // Court wall bounces
      if (this.x - this.radius < PLAY_LEFT) {
        this.x = PLAY_LEFT + this.radius;
        this.vx = Math.abs(this.vx) * 0.72;
        audio.playBounce();
        particles.spawnBurst(this.x, this.y, '#ffd54f', 6, 120, 3);
      } else if (this.x + this.radius > PLAY_RIGHT) {
        this.x = PLAY_RIGHT - this.radius;
        this.vx = -Math.abs(this.vx) * 0.72;
        audio.playBounce();
        particles.spawnBurst(this.x, this.y, '#ffd54f', 6, 120, 3);
      }

      if (this.y - this.radius < PLAY_TOP) {
        this.y = PLAY_TOP + this.radius;
        this.vy = Math.abs(this.vy) * 0.72;
        audio.playBounce();
        particles.spawnBurst(this.x, this.y, '#ffd54f', 6, 120, 3);
      } else if (this.y + this.radius > PLAY_BOTTOM) {
        this.y = PLAY_BOTTOM - this.radius;
        this.vy = -Math.abs(this.vy) * 0.72;
        audio.playBounce();
        particles.spawnBurst(this.x, this.y, '#ffd54f', 6, 120, 3);
      }

      // Stop completely if very slow
      if (spd < 12 && this.z === 0) {
        this.vx = 0;
        this.vy = 0;
        this.state = 'FREE';
        this.canHit = false;
      }

      // Trail
      if (spd > 260) {
        this.trail.push({ x: this.x, y: this.y, z: this.z });
        if (this.trail.length > 14) this.trail.shift();
      } else if (this.trail.length > 0) {
        this.trail.shift();
      }
    }

    draw(ctx) {
      // Trail
      if (this.trail.length > 1) {
        for (let i = 0; i < this.trail.length - 1; i++) {
          const t = this.trail[i];
          const frac = (i + 1) / this.trail.length;
          ctx.save();
          ctx.globalAlpha = frac * 0.38;
          ctx.fillStyle = this.state === 'THROWN' ? '#ffd54f' : '#fff59d';
          ctx.beginPath();
          ctx.arc(t.x, t.y - t.z * 0.45, this.radius * frac * 0.9, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      // Shadow
      const shadowScale = clamp(1 - this.z / 220, 0.45, 1);
      ctx.save();
      ctx.fillStyle = `rgba(0, 0, 0, ${0.38 * shadowScale})`;
      ctx.beginPath();
      ctx.ellipse(this.x + 3, this.y + 6, this.radius * shadowScale * 1.15, this.radius * shadowScale * 0.72, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Ball body (3D radial gradient)
      const visualY = this.y - this.z * 0.55;
      const scale = 1 + clamp(this.z / 260, 0, 0.32);
      const r = this.radius * scale;

      ctx.save();
      ctx.translate(this.x, visualY);

      if (this.state === 'THROWN') {
        ctx.shadowColor = 'rgba(255, 213, 79, 0.65)';
        ctx.shadowBlur = 16;
      }

      const grad = ctx.createRadialGradient(-r * 0.32, -r * 0.35, r * 0.1, 0, 0, r);
      grad.addColorStop(0, '#fffde7');
      grad.addColorStop(0.32, '#ffd54f');
      grad.addColorStop(0.75, '#f59e0b');
      grad.addColorStop(1, '#92400e');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();

      // Rotating seam lines
      ctx.shadowBlur = 0;
      ctx.rotate(this.rotation);
      ctx.strokeStyle = 'rgba(120, 53, 15, 0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.68, -0.7, 0.7);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.68, Math.PI - 0.7, Math.PI + 0.7);
      ctx.stroke();

      // Crisp specular highlight
      ctx.rotate(-this.rotation);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
      ctx.beginPath();
      ctx.ellipse(-r * 0.32, -r * 0.35, r * 0.28, r * 0.18, -0.6, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }
  }

  /* ==================== PLAYER (ARTICULATED PROCEDURAL) ==================== */
  class Player {
    constructor({ id, team, isHuman, x, y, number, aiRole = 0 }) {
      this.id = id;
      this.team = team; // 'blue' | 'red'
      this.isHuman = isHuman;
      this.x = x;
      this.y = y;
      this.vx = 0;
      this.vy = 0;
      this.radius = 20;
      this.number = number;
      this.aiRole = aiRole;
      this.facing = team === 'blue' ? 0 : Math.PI;
      this.alive = true;
      this.hasBall = false;

      // Energy & Dodge
      this.energy = 100;
      this.dodgeTimer = 0;
      this.dodgeCooldown = 0;
      this.dodgeDirX = 0;
      this.dodgeDirY = 0;
      this.dodgeTrail = [];

      // Catch
      this.catchTimer = 0;
      this.catchCooldown = 0;

      // Charge & 6-phase Throw Animation
      this.isCharging = false;
      this.chargePower = 0; // 0..1
      this.cancelFlash = 0;
      this.throwTimer = 0;
      this.throwDuration = 0.30;
      this.throwDirX = 1;
      this.throwDirY = 0;
      this.throwSpeed = 1050;
      this.throwReleased = false;

      // Elimination animation
      this.elimTimer = 0;
      this.elimAlpha = 1;

      // Procedural animation state
      this.walkCycle = Math.random() * Math.PI * 2;
      this.breathPhase = Math.random() * Math.PI * 2;
      this.dustTimer = 0;
      this.celebratePhase = 0;
      this.hitFlash = 0;

      // AI memory
      this.aiTimer = 0;
      this.aiThrowDelay = 0.5 + Math.random() * 0.6;
      this.homeX = x;
      this.homeY = y;
      this.targetX = x;
      this.targetY = y;
    }

    getStateLabel() {
      if (!this.alive) return 'ELIMINADO';
      if (this.dodgeTimer > 0) return 'ESQUIVANDO';
      if (this.catchTimer > 0) return 'CAPTURANDO';
      if (this.throwTimer > 0) return 'ARREMESSANDO';
      if (this.isCharging) return `MIRANDO ${Math.round(this.chargePower * 100)}%`;
      if (this.hasBall) return 'COM A BOLA';
      return 'PRONTO';
    }

    startDodge(dx, dy, audio, particles) {
      if (!this.alive || this.dodgeTimer > 0 || this.dodgeCooldown > 0 || this.energy < 28) return false;
      const len = Math.hypot(dx, dy);
      if (len > 0.1) {
        this.dodgeDirX = dx / len;
        this.dodgeDirY = dy / len;
      } else {
        this.dodgeDirX = Math.cos(this.facing);
        this.dodgeDirY = Math.sin(this.facing);
      }
      this.dodgeTimer = 0.22;
      this.dodgeCooldown = 0.42;
      this.energy = Math.max(0, this.energy - 30);
      audio.playDodge();
      particles.spawnRing(this.x, this.y, this.team === 'blue' ? '#00e5ff' : '#ff3b5c', 42, 0.25);
      return true;
    }

    startCatch() {
      if (!this.alive || this.hasBall || this.catchTimer > 0 || this.catchCooldown > 0) return false;
      this.catchTimer = 0.24;
      this.catchCooldown = 0.45;
      return true;
    }

    startThrow(dirX, dirY, speed = 780) {
      if (!this.alive || !this.hasBall || this.throwTimer > 0) return false;
      const len = Math.hypot(dirX, dirY) || 1;
      this.throwDirX = dirX / len;
      this.throwDirY = dirY / len;
      this.throwSpeed = speed;
      this.throwTimer = this.throwDuration;
      this.throwReleased = false;
      this.facing = Math.atan2(this.throwDirY, this.throwDirX);
      return true;
    }

    eliminate(dirX, dirY, audio, particles) {
      if (!this.alive) return;
      this.alive = false;
      this.elimTimer = 0.9;
      this.vx = dirX * 260;
      this.vy = dirY * 260;
      this.hitFlash = 0.3;
      audio.playEliminate();
      particles.spawnBurst(this.x, this.y, this.team === 'blue' ? '#00e5ff' : '#ff3b5c', 22, 280, 6);
      particles.spawnRing(this.x, this.y, '#ffd54f', 70, 0.4);
      particles.spawnText(this.x, this.y - 26, 'ELIMINADO!', this.team === 'blue' ? '#ff3b5c' : '#00e5ff');
    }

    getHandWorldPos() {
      // Throw animation hand offset
      let handAngle = this.facing + 0.55;
      let reach = 24;
      if (this.throwTimer > 0) {
        const p = 1 - (this.throwTimer / this.throwDuration);
        if (p < 0.45) {
          handAngle = this.facing - 1.35 * (p / 0.45);
          reach = 22;
        } else {
          handAngle = this.facing + 0.35;
          reach = 30;
        }
      }
      return {
        x: this.x + Math.cos(handAngle) * reach,
        y: this.y + Math.sin(handAngle) * reach
      };
    }

    update(dt, ball, audio, particles, isCelebrating = false) {
      this.breathPhase += dt * 3.2;
      if (this.hitFlash > 0) this.hitFlash -= dt;
      if (this.cancelFlash > 0) this.cancelFlash -= dt;

      if (!this.alive) {
        if (this.elimTimer > 0) {
          this.elimTimer -= dt;
          this.x += this.vx * dt;
          this.y += this.vy * dt;
          this.vx *= 0.88;
          this.vy *= 0.88;
          this.facing += dt * 7;
          this.elimAlpha = clamp(this.elimTimer / 0.9, 0, 1);
          Physics.clampPlayerToCourt(this);
        }
        return;
      }

      if (isCelebrating) {
        this.celebratePhase += dt * 9;
      }

      // Regenerate energy (slower while charging throw)
      if (this.dodgeTimer <= 0) {
        const regenRate = this.isCharging ? 5 : 22;
        this.energy = Math.min(100, this.energy + dt * regenRate);
      }

      if (this.dodgeCooldown > 0) this.dodgeCooldown -= dt;
      if (this.catchCooldown > 0) this.catchCooldown -= dt;
      if (this.catchTimer > 0) this.catchTimer -= dt;

      // Dodge state
      if (this.dodgeTimer > 0) {
        this.dodgeTimer -= dt;
        const dodgeSpeed = 590;
        this.vx = this.dodgeDirX * dodgeSpeed;
        this.vy = this.dodgeDirY * dodgeSpeed;
        this.dodgeTrail.push({ x: this.x, y: this.y, facing: this.facing });
        if (this.dodgeTrail.length > 7) this.dodgeTrail.shift();
      } else if (this.dodgeTrail.length > 0) {
        this.dodgeTrail.shift();
      }

      // Throw animation phases (release ball around 48% through)
      if (this.throwTimer > 0) {
        this.throwTimer -= dt;
        const p = 1 - Math.max(0, this.throwTimer / this.throwDuration);
        if (!this.throwReleased && p >= 0.48 && this.hasBall) {
          this.throwReleased = true;
          ball.release(this, this.throwDirX, this.throwDirY, this.throwSpeed);
          audio.playThrow();
          particles.spawnBurst(ball.x, ball.y, '#ffd54f', 7, 130, 3);
        }
      }

      this.x += this.vx * dt;
      this.y += this.vy * dt;
      Physics.clampPlayerToCourt(this);

      const spd = Math.hypot(this.vx, this.vy);
      if (spd > 20) {
        this.walkCycle += dt * (spd * 0.045);
        this.dustTimer -= dt;
        if (this.dustTimer <= 0) {
          this.dustTimer = 0.09;
          particles.spawnDust(this.x, this.y + 10, -this.vx, -this.vy);
        }
      }
    }

    draw(ctx, isCelebrating = false) {
      if (!this.alive && this.elimTimer <= 0) return;

      const isBlue = this.team === 'blue';
      const primary = isBlue ? '#00e5ff' : '#ff3b5c';
      const dark = isBlue ? '#00697a' : '#8a1428';
      const skin = '#f1c29b';
      const spd = Math.hypot(this.vx, this.vy);
      const runAmt = clamp(spd / 280, 0, 1);

      // Dodge afterimages
      for (let i = 0; i < this.dodgeTrail.length; i++) {
        const tr = this.dodgeTrail[i];
        const a = ((i + 1) / this.dodgeTrail.length) * 0.25;
        ctx.save();
        ctx.translate(tr.x, tr.y);
        ctx.rotate(tr.facing);
        ctx.globalAlpha = a;
        ctx.fillStyle = primary;
        ctx.beginPath();
        ctx.ellipse(0, 0, 14, 18, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Compute procedural pose offsets
      const legSwing = Math.sin(this.walkCycle) * 10 * runAmt;
      const armSwing = -Math.sin(this.walkCycle) * 11 * runAmt;
      const breath = Math.sin(this.breathPhase) * 1.1;
      const jumpY = isCelebrating ? -Math.abs(Math.sin(this.celebratePhase)) * 12 : 0;

      // Throw phase twist
      let torsoTwist = 0;
      let rightArmAngle = 0.2 + armSwing * 0.04;
      let leftArmAngle = -0.2 - armSwing * 0.04;

      if (this.throwTimer > 0) {
        const p = 1 - (this.throwTimer / this.throwDuration);
        if (p < 0.45) {
          const t = p / 0.45;
          torsoTwist = -0.55 * t;
          rightArmAngle = lerp(0.2, -1.65, t);
        } else if (p < 0.7) {
          const t = (p - 0.45) / 0.25;
          torsoTwist = lerp(-0.55, 0.52, easeOutCubic(t));
          rightArmAngle = lerp(-1.65, 0.45, easeOutCubic(t));
        } else {
          const t = (p - 0.7) / 0.3;
          torsoTwist = lerp(0.52, 0, t);
          rightArmAngle = lerp(0.45, 0.2, t);
        }
      } else if (this.catchTimer > 0) {
        rightArmAngle = 0.55;
        leftArmAngle = -0.55;
      } else if (isCelebrating) {
        rightArmAngle = -1.2;
        leftArmAngle = 1.2;
      }

      ctx.save();
      ctx.globalAlpha = this.alive ? 1 : this.elimAlpha;

      // Ground shadow
      ctx.fillStyle = 'rgba(0,0,0,0.34)';
      ctx.beginPath();
      ctx.ellipse(this.x + 4, this.y + 8, 19, 13, 0, 0, Math.PI * 2);
      ctx.fill();

      // Catch ring indicator
      if (this.catchTimer > 0) {
        ctx.strokeStyle = 'rgba(255, 213, 79, 0.85)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(this.x, this.y, this.radius + 14, this.facing - 1.1, this.facing + 1.1);
        ctx.stroke();
      }

      ctx.translate(this.x, this.y + jumpY);

      // Human player subtle halo
      if (this.isHuman && this.alive) {
        ctx.strokeStyle = 'rgba(0, 229, 255, 0.42)';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.arc(0, 0, this.radius + 8, this.breathPhase * 0.4, this.breathPhase * 0.4 + Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.rotate(this.facing + torsoTwist * 0.5);

      // Squash & stretch on dodge
      if (this.dodgeTimer > 0) {
        ctx.scale(1.18, 0.86);
      }

      // Legs & Feet (under torso)
      const drawFoot = (lx, ly) => {
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.ellipse(lx, ly, 6, 4.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = primary;
        ctx.fillRect(lx - 2, ly - 1.5, 4, 3);
      };
      drawFoot(legSwing, -8);
      drawFoot(-legSwing, 8);

      // Arms (Left & Right)
      const drawArm = (side, angleOffset) => {
        ctx.save();
        ctx.translate(0, side * 14);
        ctx.rotate(angleOffset);
        // Upper arm / sleeve
        ctx.fillStyle = dark;
        ctx.beginPath();
        ctx.roundRect(-2, -4, 14, 8, 4);
        ctx.fill();
        // Forearm
        ctx.fillStyle = skin;
        ctx.beginPath();
        ctx.roundRect(10, -3.2, 11, 6.4, 3);
        ctx.fill();
        // Hand
        ctx.fillStyle = '#e5a980';
        ctx.beginPath();
        ctx.arc(21, 0, 3.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      };
      drawArm(-1, leftArmAngle);
      drawArm(1, rightArmAngle);

      // Charging energy aura
      if (this.isCharging && this.alive) {
        const auraR = this.radius + 8 + this.chargePower * 12;
        const auraGrad = ctx.createRadialGradient(0, 0, this.radius * 0.4, 0, 0, auraR);
        auraGrad.addColorStop(0, 'rgba(0,0,0,0)');
        auraGrad.addColorStop(1, this.chargePower > 0.72 ? 'rgba(255,59,92,0.34)' : 'rgba(255,213,79,0.28)');
        ctx.fillStyle = auraGrad;
        ctx.beginPath();
        ctx.arc(0, 0, auraR, 0, Math.PI * 2);
        ctx.fill();
      }

      // Cancel flash ring
      if (this.cancelFlash > 0) {
        ctx.strokeStyle = `rgba(148, 163, 184, ${clamp(this.cancelFlash * 4, 0, 1)})`;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(0, 0, this.radius + 10, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Torso (Jersey with gradient shading)
      const torsoGrad = ctx.createLinearGradient(-13, -17, 13, 17);
      torsoGrad.addColorStop(0, this.hitFlash > 0 ? '#ffffff' : primary);
      torsoGrad.addColorStop(1, this.hitFlash > 0 ? '#e2e8f0' : dark);
      ctx.fillStyle = torsoGrad;
      ctx.strokeStyle = '#090d16';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.ellipse(0, 0, 13.5 + breath * 0.3, 17.5 + breath * 0.4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Jersey shoulder trim & center sash
      ctx.fillStyle = 'rgba(255,255,255,0.24)';
      ctx.fillRect(-4.5, -15, 9, 30);
      ctx.strokeStyle = isBlue ? 'rgba(224,242,254,0.65)' : 'rgba(255,228,230,0.65)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(0, 0, 11, 14.5, 0, -0.9, 0.9);
      ctx.stroke();

      // Head
      ctx.fillStyle = skin;
      ctx.strokeStyle = '#6b4226';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(2, 0, 10.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Hair / Headband
      ctx.fillStyle = isBlue ? '#0a2540' : '#3b0a14';
      ctx.beginPath();
      ctx.arc(0, 0, 10.2, Math.PI * 0.45, Math.PI * 1.55);
      ctx.fill();

      // Headband
      ctx.fillStyle = isBlue ? '#00e5ff' : '#ff3b5c';
      ctx.beginPath();
      ctx.arc(2, 0, 10.2, -0.55, 0.55);
      ctx.stroke();

      ctx.restore();

      // Jersey Number
      if (this.alive) {
        ctx.save();
        ctx.font = '900 10px "Segoe UI", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(0,0,0,0.65)';
        ctx.fillText(this.number, this.x + 1, this.y - 25);
        ctx.fillStyle = '#fff';
        ctx.fillText(this.number, this.x, this.y - 26);
        ctx.restore();
      }
    }
  }

  /* ==================== AI CONTROLLER ==================== */
  class AIController {
    constructor(difficulty = 'normal') {
      this.setDifficulty(difficulty);
    }

    setDifficulty(key) {
      this.params = DIFFICULTY[key] || DIFFICULTY.normal;
    }

    update(cpu, dt, game) {
      if (!cpu.alive) return;
      const ball = game.ball;
      const player = game.human;
      const p = this.params;
      const maxSpeed = 245 * p.speedMult;

      // 1. Reaction to incoming fast ball
      if (ball.state === 'THROWN' && ball.lastThrowerTeam === 'blue') {
        const toCpuX = cpu.x - ball.x;
        const toCpuY = cpu.y - ball.y;
        const d = Math.hypot(toCpuX, toCpuY);
        const dot = (ball.vx * toCpuX + ball.vy * toCpuY) / (Math.hypot(ball.vx, ball.vy) * (d || 1));

        if (d < 240 && dot > 0.72) {
          if (Math.random() < p.catchChance * dt * 8) {
            cpu.startCatch();
            if (d < 70 && ball.z < 55) {
              // Attempt direct catch handled by game collision
            }
          } else if (Math.random() < p.dodgeChance * dt * 10) {
            const perpX = -ball.vy;
            const perpY = ball.vx;
            cpu.startDodge(perpX, perpY, game.audio, game.particles);
          }
          // Evade perpendicular
          const evadeX = -ball.vy;
          const evadeY = ball.vx;
          const elen = Math.hypot(evadeX, evadeY) || 1;
          cpu.vx = lerp(cpu.vx, (evadeX / elen) * maxSpeed, dt * 6);
          cpu.vy = lerp(cpu.vy, (evadeY / elen) * maxSpeed, dt * 6);
          cpu.facing = Math.atan2(ball.y - cpu.y, ball.x - cpu.x);
          return;
        }
      }

      // 2. If CPU holds the ball -> aim and throw at human
      if (cpu.hasBall) {
        cpu.aiThrowDelay -= dt;
        const aimX = player.x - cpu.x;
        const aimY = player.y - cpu.y;
        cpu.facing = angleLerp(cpu.facing, Math.atan2(aimY, aimX), dt * 8);

        // Move slightly toward ideal throw line
        const idealX = CENTER_X + 110;
        const dx = idealX - cpu.x;
        cpu.vx = lerp(cpu.vx, clamp(dx, -1, 1) * maxSpeed * 0.55, dt * 4);
        cpu.vy = lerp(cpu.vy, Math.sin(cpu.breathPhase) * 65, dt * 4);

        if (cpu.aiThrowDelay <= 0 && cpu.throwTimer <= 0 && player.alive) {
          const leadTime = (1 - p.accuracy) * 0.05 + p.accuracy * 0.26;
          const targetX = player.x + player.vx * leadTime + (Math.random() - 0.5) * (1 - p.accuracy) * 140;
          const targetY = player.y + player.vy * leadTime + (Math.random() - 0.5) * (1 - p.accuracy) * 140;
          cpu.startThrow(targetX - cpu.x, targetY - cpu.y, 920 + Math.random() * 180);
          cpu.aiThrowDelay = p.throwCooldown + Math.random() * 0.5;
        }
        return;
      }

      // 3. Free ball on CPU side -> closest CPU chases
      if (ball.state === 'FREE' && ball.x >= CENTER_X - 18) {
        const cpus = game.enemies.filter(e => e.alive);
        cpus.sort((a, b) => dist(a.x, a.y, ball.x, ball.y) - dist(b.x, b.y, ball.x, ball.y));
        if (cpus[0] === cpu) {
          const dx = ball.x - cpu.x;
          const dy = ball.y - cpu.y;
          const d = Math.hypot(dx, dy) || 1;
          cpu.vx = lerp(cpu.vx, (dx / d) * maxSpeed * 1.05, dt * 6);
          cpu.vy = lerp(cpu.vy, (dy / d) * maxSpeed * 1.05, dt * 6);
          cpu.facing = Math.atan2(dy, dx);
          return;
        }
      }

      // 4. Defensive / tactical positioning with ally separation
      cpu.aiTimer -= dt;
      if (cpu.aiTimer <= 0) {
        cpu.aiTimer = 0.7 + Math.random() * 0.9;
        cpu.targetX = clamp(cpu.homeX + (Math.random() - 0.5) * 120, CENTER_X + 70, PLAY_RIGHT - 50);
        cpu.targetY = clamp(cpu.homeY + (Math.random() - 0.5) * 140, PLAY_TOP + 50, PLAY_BOTTOM - 50);
      }

      let fx = (cpu.targetX - cpu.x) * 1.6;
      let fy = (cpu.targetY - cpu.y) * 1.6;

      // Separation from other CPUs
      for (const other of game.enemies) {
        if (other === cpu || !other.alive) continue;
        const d = dist(cpu.x, cpu.y, other.x, other.y);
        if (d < 85 && d > 0) {
          fx += ((cpu.x - other.x) / d) * (85 - d) * 3.2;
          fy += ((cpu.y - other.y) / d) * (85 - d) * 3.2;
        }
      }

      const flen = Math.hypot(fx, fy);
      if (flen > maxSpeed) {
        fx = (fx / flen) * maxSpeed;
        fy = (fy / flen) * maxSpeed;
      }

      cpu.vx = lerp(cpu.vx, fx, dt * 4.5);
      cpu.vy = lerp(cpu.vy, fy, dt * 4.5);
      cpu.facing = angleLerp(cpu.facing, Math.atan2(ball.y - cpu.y, ball.x - cpu.x), dt * 5);
    }
  }

  /* ==================== CROWD SYSTEM ==================== */
  class CrowdSystem {
    constructor() {
      this.members = [];
      this.excitement = 0.25; // 0..1
      this.flashTimer = 0;
      this._generateCrowd();
    }

    _generateCrowd() {
      const shirtColorsBlue = ['#00e5ff', '#0284c7', '#38bdf8', '#e0f2fe', '#0f172a'];
      const shirtColorsRed = ['#ff3b5c', '#e11d48', '#fb7185', '#ffe4e6', '#1e1b4b'];
      const shirtColorsNeutral = ['#ffd54f', '#f8fafc', '#a855f7', '#22c55e', '#f97316'];
      const skinTones = ['#f1c29b', '#e0a97d', '#c68652', '#8d5524', '#5c3317'];
      const hairColors = ['#0f172a', '#27170d', '#5c3a21', '#b45309', '#475569'];

      const addRow = (xStart, xEnd, yStart, yEnd, count, teamBias) => {
        for (let i = 0; i < count; i++) {
          const t = count === 1 ? 0.5 : i / (count - 1);
          const x = lerp(xStart, xEnd, t) + (Math.random() - 0.5) * 14;
          const y = lerp(yStart, yEnd, t) + (Math.random() - 0.5) * 10;
          let palette = shirtColorsNeutral;
          if (teamBias === 'blue') palette = Math.random() < 0.78 ? shirtColorsBlue : shirtColorsNeutral;
          else if (teamBias === 'red') palette = Math.random() < 0.78 ? shirtColorsRed : shirtColorsNeutral;

          this.members.push({
            x, y,
            shirt: palette[Math.floor(Math.random() * palette.length)],
            skin: skinTones[Math.floor(Math.random() * skinTones.length)],
            hair: hairColors[Math.floor(Math.random() * hairColors.length)],
            phase: Math.random() * Math.PI * 2,
            speed: 3.2 + Math.random() * 4.2,
            hasSign: Math.random() < 0.045,
            signText: ['VAI!', 'GO!', 'QUEIMA!', '10!', 'SHOW!'][Math.floor(Math.random() * 5)],
            hasFlag: Math.random() < 0.03,
            teamBias,
            cameraFlash: Math.random() < 0.08
          });
        }
      };

      // Top bleachers (2 tiers)
      addRow(PLAY_LEFT - 10, CENTER_X - 18, PLAY_TOP - 28, PLAY_TOP - 28, 22, 'blue');
      addRow(CENTER_X + 18, PLAY_RIGHT + 10, PLAY_TOP - 28, PLAY_TOP - 28, 22, 'red');
      addRow(PLAY_LEFT - 26, CENTER_X - 12, PLAY_TOP - 50, PLAY_TOP - 50, 24, 'blue');
      addRow(CENTER_X + 12, PLAY_RIGHT + 26, PLAY_TOP - 50, PLAY_TOP - 50, 24, 'red');

      // Bottom bleachers (2 tiers)
      addRow(PLAY_LEFT - 10, CENTER_X - 18, PLAY_BOTTOM + 24, PLAY_BOTTOM + 24, 22, 'blue');
      addRow(CENTER_X + 18, PLAY_RIGHT + 10, PLAY_BOTTOM + 24, PLAY_BOTTOM + 24, 22, 'red');
      addRow(PLAY_LEFT - 26, CENTER_X - 12, PLAY_BOTTOM + 48, PLAY_BOTTOM + 48, 24, 'blue');
      addRow(CENTER_X + 12, PLAY_RIGHT + 26, PLAY_BOTTOM + 48, PLAY_BOTTOM + 48, 24, 'red');

      // Left & Right end-zone fans
      addRow(PLAY_LEFT - 34, PLAY_LEFT - 34, PLAY_TOP + 12, PLAY_BOTTOM - 12, 14, 'blue');
      addRow(PLAY_LEFT - 56, PLAY_LEFT - 56, PLAY_TOP + 24, PLAY_BOTTOM - 24, 12, 'blue');

      addRow(PLAY_RIGHT + 34, PLAY_RIGHT + 34, PLAY_TOP + 12, PLAY_BOTTOM - 12, 14, 'red');
      addRow(PLAY_RIGHT + 56, PLAY_RIGHT + 56, PLAY_TOP + 24, PLAY_BOTTOM - 24, 12, 'red');
    }

    hype(amount = 0.45) {
      this.excitement = clamp(this.excitement + amount, 0.2, 1);
      this.flashTimer = 0.25;
    }

    update(dt, ball) {
      const ballSpeed = Math.hypot(ball.vx, ball.vy);
      const target = ball.state === 'THROWN' && ballSpeed > 600 ? 0.85 : 0.25;
      this.excitement = lerp(this.excitement, target, dt * 2.2);
      if (this.flashTimer > 0) this.flashTimer -= dt;

      for (const m of this.members) {
        m.phase += dt * (m.speed + this.excitement * 7.5);
      }
    }

    draw(ctx, timeSec) {
      // Bleacher tiers background
      ctx.save();
      ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.fillRect(PLAY_LEFT - 68, PLAY_TOP - 62, (PLAY_RIGHT - PLAY_LEFT) + 136, 48);
      ctx.fillRect(PLAY_LEFT - 68, PLAY_BOTTOM + 14, (PLAY_RIGHT - PLAY_LEFT) + 136, 52);

      // Advertising LED boards along sidelines
      const drawBoard = (x, y, w, h, color, label) => {
        ctx.fillStyle = '#090d16';
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.strokeRect(x, y, w, h);
        ctx.fillStyle = color;
        ctx.font = '900 10px "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x + w / 2, y + h / 2 + 0.5);
      };
      drawBoard(PLAY_LEFT + 90, PLAY_TOP - 15, 190, 12, '#00e5ff', 'ARENA QUEIMADA • 2026');
      drawBoard(CENTER_X + 120, PLAY_TOP - 15, 190, 12, '#ff3b5c', 'TURBO DODGE • HD');
      drawBoard(PLAY_LEFT + 90, PLAY_BOTTOM + 3, 190, 12, '#ffd54f', 'CAPTURA & CONTRA-ATAQUE');
      drawBoard(CENTER_X + 120, PLAY_BOTTOM + 3, 190, 12, '#00e5ff', 'PRO LEAGUE');

      // Spectators
      for (const m of this.members) {
        const wave = Math.sin(m.phase) * (2.5 + this.excitement * 6.5);
        const armRaise = this.excitement > 0.55 ? Math.max(0, Math.sin(m.phase * 1.3)) * 7 : 0;

        // Shoulders / torso
        ctx.fillStyle = m.shirt;
        ctx.beginPath();
        ctx.ellipse(m.x, m.y + 5 + wave * 0.35, 7.5, 5.5, 0, 0, Math.PI * 2);
        ctx.fill();

        // Waving arms
        if (armRaise > 1.5) {
          ctx.strokeStyle = m.skin;
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(m.x - 5, m.y + 3);
          ctx.lineTo(m.x - 8, m.y - 5 - armRaise * 0.5);
          ctx.moveTo(m.x + 5, m.y + 3);
          ctx.lineTo(m.x + 8, m.y - 5 - armRaise * 0.5);
          ctx.stroke();
        }

        // Head
        ctx.fillStyle = m.skin;
        ctx.beginPath();
        ctx.arc(m.x, m.y - 2 + wave * 0.55, 4.6, 0, Math.PI * 2);
        ctx.fill();

        // Hair cap
        ctx.fillStyle = m.hair;
        ctx.beginPath();
        ctx.arc(m.x, m.y - 3.6 + wave * 0.55, 4.5, Math.PI, Math.PI * 2);
        ctx.fill();

        // Mini fan sign
        if (m.hasSign && this.excitement > 0.35) {
          const sy = m.y - 16 - armRaise * 0.6;
          ctx.fillStyle = '#fef08a';
          ctx.fillRect(m.x - 13, sy - 6, 26, 11);
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 1;
          ctx.strokeRect(m.x - 13, sy - 6, 26, 11);
          ctx.fillStyle = '#0f172a';
          ctx.font = '900 7px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(m.signText, m.x, sy + 2.5);
        }

        // Occasional camera flash in crowd
        if (this.flashTimer > 0 && m.cameraFlash && Math.sin(timeSec * 35 + m.phase) > 0.92) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
          ctx.beginPath();
          ctx.arc(m.x, m.y - 3, 9, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }
  }

  /* ==================== RENDERER ==================== */
  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.courtCanvas = document.createElement('canvas');
      this.courtCanvas.width = COURT_W;
      this.courtCanvas.height = COURT_H;
      this.shakeMag = 0;
      this.crowd = new CrowdSystem();
      this.timeSec = 0;
      this._buildCourtTexture();
    }

    addShake(mag = 8) {
      this.shakeMag = Math.max(this.shakeMag, mag);
    }

    _buildCourtTexture() {
      const c = this.courtCanvas.getContext('2d');

      // Outer dark arena surround
      const bgGrad = c.createRadialGradient(CENTER_X, CENTER_Y, 180, CENTER_X, CENTER_Y, COURT_W * 0.72);
      bgGrad.addColorStop(0, '#101b30');
      bgGrad.addColorStop(1, '#050912');
      c.fillStyle = bgGrad;
      c.fillRect(0, 0, COURT_W, COURT_H);

      // Court surface drop shadow
      c.fillStyle = 'rgba(0,0,0,0.6)';
      c.fillRect(PLAY_LEFT - 8, PLAY_TOP - 8, (PLAY_RIGHT - PLAY_LEFT) + 16, (PLAY_BOTTOM - PLAY_TOP) + 16);

      // Blue half floor
      const blueGrad = c.createLinearGradient(PLAY_LEFT, PLAY_TOP, CENTER_X, PLAY_BOTTOM);
      blueGrad.addColorStop(0, '#0d2b45');
      blueGrad.addColorStop(1, '#0b2238');
      c.fillStyle = blueGrad;
      c.fillRect(PLAY_LEFT, PLAY_TOP, CENTER_X - PLAY_LEFT, PLAY_BOTTOM - PLAY_TOP);

      // Red half floor
      const redGrad = c.createLinearGradient(CENTER_X, PLAY_TOP, PLAY_RIGHT, PLAY_BOTTOM);
      redGrad.addColorStop(0, '#361322');
      redGrad.addColorStop(1, '#2a0f1c');
      c.fillStyle = redGrad;
      c.fillRect(CENTER_X, PLAY_TOP, PLAY_RIGHT - CENTER_X, PLAY_BOTTOM - PLAY_TOP);

      // Procedural sports flooring subtle plank / stripe pattern
      c.save();
      c.beginPath();
      c.rect(PLAY_LEFT, PLAY_TOP, PLAY_RIGHT - PLAY_LEFT, PLAY_BOTTOM - PLAY_TOP);
      c.clip();

      c.strokeStyle = 'rgba(255,255,255,0.032)';
      c.lineWidth = 1;
      for (let x = PLAY_LEFT; x < PLAY_RIGHT; x += 28) {
        c.beginPath();
        c.moveTo(x, PLAY_TOP);
        c.lineTo(x, PLAY_BOTTOM);
        c.stroke();
      }
      for (let y = PLAY_TOP; y < PLAY_BOTTOM; y += 64) {
        c.beginPath();
        c.moveTo(PLAY_LEFT, y);
        c.lineTo(PLAY_RIGHT, y);
        c.stroke();
      }

      // Subtle diagonal sheen
      c.fillStyle = 'rgba(255,255,255,0.025)';
      c.beginPath();
      c.moveTo(PLAY_LEFT, PLAY_TOP);
      c.lineTo(PLAY_LEFT + 340, PLAY_TOP);
      c.lineTo(PLAY_LEFT + 140, PLAY_BOTTOM);
      c.lineTo(PLAY_LEFT, PLAY_BOTTOM);
      c.closePath();
      c.fill();

      c.restore();

      // Court markings
      c.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      c.lineWidth = 4;
      c.strokeRect(PLAY_LEFT, PLAY_TOP, PLAY_RIGHT - PLAY_LEFT, PLAY_BOTTOM - PLAY_TOP);

      // Center line
      c.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      c.lineWidth = 4;
      c.beginPath();
      c.moveTo(CENTER_X, PLAY_TOP);
      c.lineTo(CENTER_X, PLAY_BOTTOM);
      c.stroke();

      // Center circle
      c.beginPath();
      c.arc(CENTER_X, CENTER_Y, 88, 0, Math.PI * 2);
      c.stroke();

      c.fillStyle = 'rgba(255, 213, 79, 0.12)';
      c.beginPath();
      c.arc(CENTER_X, CENTER_Y, 32, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = 'rgba(255, 213, 79, 0.65)';
      c.lineWidth = 2.5;
      c.stroke();

      // Service / attack zones
      c.strokeStyle = 'rgba(0, 229, 255, 0.35)';
      c.lineWidth = 2.5;
      c.strokeRect(PLAY_LEFT + 16, PLAY_TOP + 120, 140, PLAY_BOTTOM - PLAY_TOP - 240);

      c.strokeStyle = 'rgba(255, 59, 92, 0.35)';
      c.strokeRect(PLAY_RIGHT - 156, PLAY_TOP + 120, 140, PLAY_BOTTOM - PLAY_TOP - 240);

      // Corner stadium lights glow
      const lights = [
        [PLAY_LEFT, PLAY_TOP, 'rgba(0,229,255,0.12)'],
        [PLAY_LEFT, PLAY_BOTTOM, 'rgba(0,229,255,0.12)'],
        [PLAY_RIGHT, PLAY_TOP, 'rgba(255,59,92,0.12)'],
        [PLAY_RIGHT, PLAY_BOTTOM, 'rgba(255,59,92,0.12)']
      ];
      for (const [lx, ly, col] of lights) {
        const lg = c.createRadialGradient(lx, ly, 10, lx, ly, 260);
        lg.addColorStop(0, col);
        lg.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = lg;
        c.fillRect(0, 0, COURT_W, COURT_H);
      }
    }

    render(game, input, dt) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = window.innerWidth;
      const ch = window.innerHeight;

      if (this.canvas.width !== cw * dpr || this.canvas.height !== ch * dpr) {
        this.canvas.width = cw * dpr;
        this.canvas.height = ch * dpr;
      }

      const ctx = this.ctx;
      ctx.save();
      ctx.scale(dpr, dpr);

      // Fill background
      ctx.fillStyle = '#050912';
      ctx.fillRect(0, 0, cw, ch);

      // Responsive fit
      const scale = Math.min(cw / COURT_W, ch / COURT_H);
      const offsetX = (cw - COURT_W * scale) / 2;
      const offsetY = (ch - COURT_H * scale) / 2;

      input.scale = scale;
      input.offsetX = offsetX;
      input.offsetY = offsetY;

      // Camera shake
      let sx = 0, sy = 0;
      if (this.shakeMag > 0.2) {
        sx = (Math.random() - 0.5) * this.shakeMag * 2;
        sy = (Math.random() - 0.5) * this.shakeMag * 2;
        this.shakeMag *= Math.pow(0.84, dt * 60);
      } else {
        this.shakeMag = 0;
      }

      ctx.translate(offsetX + sx, offsetY + sy);
      ctx.scale(scale, scale);

      this.timeSec += dt;
      // Draw pre-rendered court
      ctx.drawImage(this.courtCanvas, 0, 0);

      // Update & draw animated stadium crowd around court
      game.crowd.update(dt, game.ball);
      game.crowd.draw(ctx, this.timeSec);

      // Aim line & power gauge for human holding the ball
      if (game.state === 'PLAYING' && game.human.alive && game.human.hasBall) {
        const p = game.human;
        const dx = input.mouseX - p.x;
        const dy = input.mouseY - p.y;
        const ang = Math.atan2(dy, dx);
        const power = p.isCharging ? p.chargePower : 0.15;
        const lineLen = 190 + power * 290;
        const lineColor = power > 0.72
          ? 'rgba(255, 59, 92, 0.85)'
          : power > 0.38
            ? 'rgba(255, 213, 79, 0.8)'
            : 'rgba(0, 229, 255, 0.55)';

        ctx.save();
        ctx.strokeStyle = lineColor;
        ctx.lineWidth = 2.5 + power * 4.5;
        ctx.setLineDash([12, 7]);
        ctx.beginPath();
        ctx.moveTo(p.x + Math.cos(ang) * 28, p.y + Math.sin(ang) * 28);
        ctx.lineTo(p.x + Math.cos(ang) * lineLen, p.y + Math.sin(ang) * lineLen);
        ctx.stroke();
        ctx.setLineDash([]);

        if (p.isCharging) {
          // Radial charge arc around player
          ctx.strokeStyle = lineColor;
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.radius + 15, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * power);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Draw particles & rings under players
      game.particles.draw(ctx);

      // Draw players sorted by Y for subtle depth
      const allPlayers = [game.human, ...game.enemies].sort((a, b) => a.y - b.y);
      const isWin = game.state === 'GAME_OVER' && game.winner === 'blue';
      const isLose = game.state === 'GAME_OVER' && game.winner === 'red';
      for (const p of allPlayers) {
        const celebrate = (isWin && p.team === 'blue') || (isLose && p.team === 'red');
        p.draw(ctx, celebrate);
      }

      // Draw ball
      game.ball.draw(ctx);

      ctx.restore();
    }
  }

  /* ==================== UI MANAGER ==================== */
  class UIManager {
    constructor(game) {
      this.game = game;
      this.hud = document.getElementById('hud');
      this.menuOverlay = document.getElementById('menuOverlay');
      this.pauseOverlay = document.getElementById('pauseOverlay');
      this.resultOverlay = document.getElementById('resultOverlay');

      this.scoreBlue = document.getElementById('scoreBlue');
      this.scoreRed = document.getElementById('scoreRed');
      this.hudTimer = document.getElementById('hudTimer');
      this.energyFill = document.getElementById('energyFill');
      this.energyText = document.getElementById('energyText');
      this.playerStateBadge = document.getElementById('playerStateBadge');
      this.chargeWrap = document.getElementById('chargeWrap');
      this.chargeFill = document.getElementById('chargeFill');
      this.chargeText = document.getElementById('chargeText');
      this.possessionText = document.getElementById('possessionText');

      this.btnSoundHud = document.getElementById('btnSoundHud');
      this.btnPauseHud = document.getElementById('btnPauseHud');

      this._bindEvents();
    }

    _bindEvents() {
      // Duration pills
      document.querySelectorAll('#durationGroup .pill-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          document.querySelectorAll('#durationGroup .pill-btn').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          this.game.matchDuration = parseInt(btn.dataset.val, 10);
        });
      });

      // Difficulty pills
      document.querySelectorAll('#difficultyGroup .pill-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          document.querySelectorAll('#difficultyGroup .pill-btn').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          this.game.difficulty = btn.dataset.val;
        });
      });

      document.getElementById('btnStart').addEventListener('click', () => {
        this.game.audio.init();
        this.game.startMatch();
      });

      this.btnPauseHud.addEventListener('click', () => this.game.togglePause());
      this.btnSoundHud.addEventListener('click', () => {
        this.game.audio.init();
        const on = this.game.audio.toggle();
        this.btnSoundHud.textContent = on ? '🔊' : '🔇';
      });

      document.getElementById('btnResume').addEventListener('click', () => this.game.togglePause());
      document.getElementById('btnRestartPause').addEventListener('click', () => this.game.startMatch());
      document.getElementById('btnMenuPause').addEventListener('click', () => this.game.returnToMenu());

      document.getElementById('btnPlayAgain').addEventListener('click', () => this.game.startMatch());
      document.getElementById('btnMenuResult').addEventListener('click', () => this.game.returnToMenu());
    }

    showScreen(state) {
      this.menuOverlay.classList.toggle('hidden', state !== 'MENU');
      this.pauseOverlay.classList.toggle('hidden', state !== 'PAUSED');
      this.resultOverlay.classList.toggle('hidden', state !== 'GAME_OVER');
      this.hud.classList.toggle('hidden', state === 'MENU');
    }

    updateHUD(game) {
      const blueAlive = game.human.alive ? 1 : 0;
      const redAlive = game.enemies.filter(e => e.alive).length;
      this.scoreBlue.textContent = blueAlive;
      this.scoreRed.textContent = redAlive;

      const t = Math.max(0, Math.ceil(game.timeLeft));
      const m = String(Math.floor(t / 60)).padStart(2, '0');
      const s = String(t % 60).padStart(2, '0');
      this.hudTimer.textContent = `${m}:${s}`;
      this.hudTimer.classList.toggle('urgent', t <= 15);

      const e = Math.round(game.human.energy);
      this.energyFill.style.width = `${e}%`;
      this.energyText.textContent = `${e}%`;

      this.playerStateBadge.textContent = game.human.getStateLabel();
      if (game.human.isCharging && game.human.hasBall) {
        this.chargeWrap.style.display = 'block';
        const pct = Math.round(game.human.chargePower * 100);
        this.chargeFill.style.width = `${pct}%`;
        this.chargeText.textContent = `${pct}%`;
      } else {
        this.chargeWrap.style.display = 'none';
      }

      if (game.ball.state === 'HELD' && game.ball.owner) {
        this.possessionText.textContent = game.ball.owner.team === 'blue' ? 'TIME AZUL' : 'TIME VERMELHO';
      } else if (game.ball.state === 'THROWN') {
        this.possessionText.textContent = 'EM VOO!';
      } else {
        this.possessionText.textContent = 'BOLA LIVRE';
      }
    }

    showResult(winner, reason, game) {
      const title = document.getElementById('resultTitle');
      const isWin = winner === 'blue';
      title.textContent = isWin ? 'VITÓRIA' : 'DERROTA';
      title.className = `result-title ${isWin ? 'win' : 'lose'}`;
      document.getElementById('resultReason').textContent = reason;

      const blueAlive = game.human.alive ? 1 : 0;
      const redAlive = game.enemies.filter(e => e.alive).length;
      document.getElementById('statRemaining').textContent = `${blueAlive} vs ${redAlive}`;
      document.getElementById('statElims').textContent = game.stats.eliminations;
      document.getElementById('statCatches').textContent = game.stats.catches;
      document.getElementById('statDodges').textContent = game.stats.dodges;
      this.showScreen('GAME_OVER');
    }
  }

  /* ==================== GAME ==================== */
  class Game {
    constructor() {
      this.canvas = document.getElementById('gameCanvas');
      this.audio = new AudioManager();
      this.input = new InputManager(this.canvas);
      this.particles = new ParticleSystem();
      this.crowd = new CrowdSystem();
      this.renderer = new Renderer(this.canvas);
      this.ai = new AIController('normal');
      this.ui = new UIManager(this);

      this.state = 'MENU';
      this.matchDuration = 120;
      this.difficulty = 'normal';
      this.timeLeft = this.matchDuration;
      this.winner = null;

      this.stats = { eliminations: 0, catches: 0, dodges: 0 };

      this.ball = new Ball(CENTER_X, CENTER_Y);
      this.human = null;
      this.enemies = [];
      this._initEntities();

      this.lastTime = performance.now();
      this.ui.showScreen('MENU');
      requestAnimationFrame(this._loop.bind(this));
    }

    _initEntities() {
      this.human = new Player({
        id: 'human', team: 'blue', isHuman: true,
        x: PLAY_LEFT + 140, y: CENTER_Y, number: '10'
      });

      const enemySpots = [
        { x: PLAY_RIGHT - 130, y: PLAY_TOP + 120, n: '07' },
        { x: PLAY_RIGHT - 130, y: PLAY_BOTTOM - 120, n: '11' },
        { x: PLAY_RIGHT - 260, y: CENTER_Y - 110, n: '04' },
        { x: PLAY_RIGHT - 260, y: CENTER_Y + 110, n: '09' },
        { x: PLAY_RIGHT - 100, y: CENTER_Y, n: '01' }
      ];
      this.enemies = enemySpots.map((s, i) => new Player({
        id: `cpu_${i}`, team: 'red', isHuman: false,
        x: s.x, y: s.y, number: s.n, aiRole: i
      }));

      this.ball.reset();
    }

    startMatch() {
      this.audio.init();
      this.ai.setDifficulty(this.difficulty);
      this.particles.clear();
      this._initEntities();
      this.timeLeft = this.matchDuration;
      this.winner = null;
      this.stats = { eliminations: 0, catches: 0, dodges: 0 };
      this.state = 'PLAYING';
      this.ui.showScreen('PLAYING');
      this.ui.updateHUD(this);
    }

    togglePause() {
      if (this.state === 'PLAYING') {
        this.state = 'PAUSED';
        this.ui.showScreen('PAUSED');
      } else if (this.state === 'PAUSED') {
        this.state = 'PLAYING';
        this.ui.showScreen('PLAYING');
      }
    }

    returnToMenu() {
      this.state = 'MENU';
      this._initEntities();
      this.particles.clear();
      this.ui.showScreen('MENU');
    }

    endMatch(winner, reason) {
      if (this.state === 'GAME_OVER') return;
      this.state = 'GAME_OVER';
      this.winner = winner;
      if (winner === 'blue') this.audio.playVictory();
      else this.audio.playDefeat();
      this.ui.showResult(winner, reason, this);
    }

    _handleCollisions() {
      const ball = this.ball;
      const all = [this.human, ...this.enemies];

      for (const p of all) {
        if (!p.alive) continue;

        const d = dist(p.x, p.y, ball.x, ball.y);

        // Pick up free ball
        if (ball.state === 'FREE' && d < p.radius + ball.radius + 10 && ball.z < 55) {
          ball.attachTo(p);
          this.particles.spawnRing(p.x, p.y, '#ffd54f', 36, 0.22);
          continue;
        }

        // Thrown ball interactions
        if (ball.state === 'THROWN' && ball.canHit && ball.lastThrowerTeam !== p.team) {
          // Catch attempt window
          if (p.catchTimer > 0 && d < p.radius + ball.radius + 24 && ball.z < 65) {
            ball.attachTo(p);
            this.audio.playCatch();
            this.crowd.hype(0.45);
            this.particles.spawnBurst(ball.x, ball.y, '#ffd54f', 14, 210, 4);
            this.particles.spawnRing(p.x, p.y, '#00e5ff', 58, 0.35);
            this.particles.spawnText(p.x, p.y - 26, 'CAPTURA!', '#ffd54f');
            this.renderer.addShake(5);
            if (p.isHuman) this.stats.catches++;
            continue;
          }

          // Hit detection (respecting dodge invulnerability)
          if (d < p.radius + ball.radius && ball.z < 58) {
            if (p.dodgeTimer > 0) {
              // Successful dodge!
              this.particles.spawnText(p.x, p.y - 26, 'ESQUIVA!', '#00e5ff');
              if (p.isHuman) this.stats.dodges++;
              continue;
            }

            // Player HIT & ELIMINATED
            const dirX = ball.vx / (Math.hypot(ball.vx, ball.vy) || 1);
            const dirY = ball.vy / (Math.hypot(ball.vx, ball.vy) || 1);
            p.eliminate(dirX, dirY, this.audio, this.particles);
            this.crowd.hype(0.65);
            this.renderer.addShake(11);
            ball.deflect(-dirX + (Math.random() - 0.5) * 0.4, -dirY + (Math.random() - 0.5) * 0.4, 240);

            if (p.team === 'red') this.stats.eliminations++;
          }
        }
      }
    }

    _updateHuman(dt, actions) {
      const p = this.human;
      if (!p.alive) return;

      const mv = this.input.getMoveVector();
      const maxSpeed = 305;
      if (p.dodgeTimer <= 0) {
        p.vx = lerp(p.vx, mv.x * maxSpeed, dt * 11);
        p.vy = lerp(p.vy, mv.y * maxSpeed, dt * 11);
      }

      // Aim towards mouse
      p.facing = Math.atan2(this.input.mouseY - p.y, this.input.mouseX - p.x);

      if (actions.dodge) {
        p.startDodge(mv.x, mv.y, this.audio, this.particles);
      }
      if (actions.catch) {
        p.startCatch();
      }
      const MIN_THROW_SPEED = 660;
      const MAX_THROW_SPEED = 1420;
      const MIN_VIGOR_COST = 8;
      const MAX_VIGOR_COST = 42;

      if (!p.hasBall) {
        p.isCharging = false;
        p.chargePower = 0;
      } else {
        if (actions.throw && p.throwTimer <= 0 && p.energy >= MIN_VIGOR_COST) {
          p.isCharging = true;
          p.chargePower = 0.12;
        }

        if (p.isCharging) {
          if (actions.cancelThrow) {
            p.isCharging = false;
            p.chargePower = 0;
            p.cancelFlash = 0.25;
            this.particles.spawnText(p.x, p.y - 28, 'CANCELADO', '#94a3b8');
          } else if (actions.holdThrow) {
            // Charge up to max allowed by remaining energy
            const maxAllowedPower = clamp((p.energy - MIN_VIGOR_COST) / (MAX_VIGOR_COST - MIN_VIGOR_COST), 0.12, 1);
            p.chargePower = clamp(p.chargePower + dt * 1.15, 0.12, Math.max(0.12, maxAllowedPower));
          } else if (actions.releaseThrow || !actions.holdThrow) {
            const power = clamp(p.chargePower, 0, 1);
            const vigorCost = lerp(MIN_VIGOR_COST, MAX_VIGOR_COST, power);
            if (p.energy >= MIN_VIGOR_COST) {
              const actualCost = Math.min(p.energy, vigorCost);
              const effectivePower = clamp((actualCost - MIN_VIGOR_COST) / (MAX_VIGOR_COST - MIN_VIGOR_COST), 0, 1);
              const speed = lerp(MIN_THROW_SPEED, MAX_THROW_SPEED, effectivePower);
              p.energy = Math.max(0, p.energy - actualCost);
              p.startThrow(this.input.mouseX - p.x, this.input.mouseY - p.y, speed);
            }
            p.isCharging = false;
            p.chargePower = 0;
          }
        }
      }
    }

    _update(dt) {
      const actions = this.input.consumeActions();
      if (actions.pause && (this.state === 'PLAYING' || this.state === 'PAUSED')) {
        this.togglePause();
        return;
      }

      if (this.state === 'MENU') {
        // Gentle animated background
        this.human.breathPhase += dt * 2.6;
        for (const e of this.enemies) e.breathPhase += dt * 2.6;
        this.ball.rotation += dt * 1.6;
        return;
      }

      if (this.state === 'GAME_OVER') {
        this.human.update(dt, this.ball, this.audio, this.particles, this.winner === 'blue');
        for (const e of this.enemies) {
          e.update(dt, this.ball, this.audio, this.particles, this.winner === 'red');
        }
        this.particles.update(dt);
        return;
      }

      if (this.state !== 'PLAYING') return;

      // Timer
      this.timeLeft -= dt;
      if (this.timeLeft <= 0) {
        this.timeLeft = 0;
        const blueAlive = this.human.alive ? 1 : 0;
        const redAlive = this.enemies.filter(e => e.alive).length;
        if (blueAlive > redAlive) this.endMatch('blue', 'Tempo esgotado! Você venceu nos sobreviventes.');
        else this.endMatch('red', 'Tempo esgotado! Mais adversários permaneceram na quadra.');
        return;
      }

      // Update Human
      this._updateHuman(dt, actions);
      this.human.update(dt, this.ball, this.audio, this.particles);

      // Update AI
      for (const cpu of this.enemies) {
        this.ai.update(cpu, dt, this);
        cpu.update(dt, this.ball, this.audio, this.particles);
      }

      // Update Ball & Collisions
      this.ball.update(dt, this.audio, this.particles);
      this._handleCollisions();

      // Update Particles
      this.particles.update(dt);

      // Check win/loss conditions
      if (!this.human.alive) {
        this.endMatch('red', 'Você foi eliminado!');
      } else if (this.enemies.every(e => !e.alive)) {
        this.endMatch('blue', 'Todos os 5 adversários foram eliminados!');
      }

      this.ui.updateHUD(this);
    }

    _loop(now) {
      const dt = Math.min((now - this.lastTime) / 1000, 0.05);
      this.lastTime = now;

      this._update(dt);
      this.renderer.render(this, this.input, dt);

      requestAnimationFrame(this._loop.bind(this));
    }
  }

  // Boot game
  window.addEventListener('DOMContentLoaded', () => {
    new Game();
  });
})();
