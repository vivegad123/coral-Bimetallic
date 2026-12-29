(() => {
  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");

  const scoreEl = document.getElementById("score");
  const bestScoreEl = document.getElementById("best-score");
  const alloyStateEl = document.getElementById("alloy-state");
  const overlay = document.getElementById("overlay");
  const overlayTitle = document.getElementById("overlay-title");
  const overlayText = document.getElementById("overlay-text");
  const startBtn = document.getElementById("start-btn");
  const tempSlider = document.getElementById("temp-slider");
  const tempValueEl = document.getElementById("temp-value");
  const tempDownBtn = document.getElementById("temp-down-btn");
  const tempUpBtn = document.getElementById("temp-up-btn");
  const autoTempBtn = document.getElementById("auto-temp-btn");
  const muteBtn = document.getElementById("mute-btn");
  const hudLevelEl = document.getElementById("hud-level");
  const hudTempEl = document.getElementById("hud-temp");
  const hudCircuitEl = document.getElementById("hud-circuit");
  const stabilityFillEl = document.getElementById("stability-fill");
  const stabilityPctEl = document.getElementById("stability-pct");
  const actionMsgEl = document.getElementById("action-msg");

  function setActionMessage(msg) {
    if (actionMsgEl) actionMsgEl.textContent = msg;
  }

  function updateHud() {
    if (hudLevelEl) hudLevelEl.textContent = String(state.level);
    if (hudTempEl) hudTempEl.textContent = `${Math.round(state.currentTemp)}°C`;
    if (hudCircuitEl) {
      if (state.currentTemp <= 0) {
        hudCircuitEl.textContent = "A CLOSED (COOL)";
        hudCircuitEl.style.color = "#4de8ff";
      } else if (state.currentTemp >= 60) {
        hudCircuitEl.textContent = "B CLOSED (HEAT)";
        hudCircuitEl.style.color = "#ffb347";
      } else {
        hudCircuitEl.textContent = "OPEN";
        hudCircuitEl.style.color = "#c2d6e3";
      }
    }
    const b = state.balance;
    const stability = Math.max(0, Math.min(100, Math.round((1 - Math.abs(b.crystalPos) / (b.halfLen - 8)) * 100)));
    if (stabilityPctEl) stabilityPctEl.textContent = `${stability}%`;
    if (stabilityFillEl) {
      stabilityFillEl.style.width = `${stability}%`;
      stabilityFillEl.style.background =
        stability > 60
          ? "linear-gradient(90deg, #4de8ff, #72f5e6)"
          : stability > 30
          ? "linear-gradient(90deg, #e0b354, #ffb347)"
          : "linear-gradient(90deg, #ff5c6c, #ff8a65)";
    }
  }

  // Procedural Web Audio API underwater sound engine (no external files needed)
  const audio = {
    ctx: null,
    masterGain: null,
    muted: false,
    bgStarted: false,
    moveCooldown: 0,
  };

  function ensureAudio() {
    if (!audio.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return false;
      audio.ctx = new AudioCtx();
      audio.masterGain = audio.ctx.createGain();
      audio.masterGain.gain.value = audio.muted ? 0 : 0.35;
      audio.masterGain.connect(audio.ctx.destination);
    }
    if (audio.ctx.state === "suspended") {
      audio.ctx.resume();
    }
    if (!audio.bgStarted) {
      startUnderwaterMusic();
      audio.bgStarted = true;
    }
    return true;
  }

  function startUnderwaterMusic() {
    if (!audio.ctx) return;
    const now = audio.ctx.currentTime;
    const filter = audio.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 340;
    filter.connect(audio.masterGain);

    // Gentle ocean drone pad (two detuned warm sine waves + slow LFO)
    const freqs = [110, 164.81, 220];
    freqs.forEach((f, idx) => {
      const osc = audio.ctx.createOscillator();
      const gain = audio.ctx.createGain();
      osc.type = idx === 0 ? "sine" : "triangle";
      osc.frequency.setValueAtTime(f, now);
      gain.gain.value = idx === 0 ? 0.14 : 0.05;
      osc.connect(gain);
      gain.connect(filter);
      osc.start();
    });

    const lfo = audio.ctx.createOscillator();
    const lfoGain = audio.ctx.createGain();
    lfo.frequency.value = 0.14;
    lfoGain.gain.value = 120;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    lfo.start();
  }

  function playTone(freqStart, freqEnd, duration, type = "sine", volume = 0.2) {
    if (audio.muted || !audio.ctx) return;
    const now = audio.ctx.currentTime;
    const osc = audio.ctx.createOscillator();
    const gain = audio.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(audio.masterGain);
    osc.start(now);
    osc.stop(now + duration);
  }

  function playMoveSound() {
    if (audio.moveCooldown > 0 || audio.muted || !audio.ctx) return;
    playTone(180 + Math.random() * 60, 290, 0.11, "sine", 0.04);
    audio.moveCooldown = 0.22;
  }

  function playCollisionSound(kind) {
    if (kind === "coral") {
      playTone(160, 85, 0.14, "sine", 0.18);
    } else if (kind === "barrier") {
      playTone(220, 95, 0.18, "triangle", 0.22);
    } else if (kind === "crystal") {
      playTone(520, 140, 0.35, "sawtooth", 0.16);
    }
  }

  function playCircuitSound() {
    playTone(440, 660, 0.16, "triangle", 0.2);
    setTimeout(() => playTone(660, 880, 0.24, "sine", 0.22), 90);
  }

  const WIDTH = canvas.width;
  const HEIGHT = canvas.height;

  const COLORS = {
    coral: "#ff6b57",
    brass: "#e0b354",
    hazard: "#7a95a8",
  };

  const keys = new Set();
  const pointer = { active: false, x: WIDTH * 0.5, y: HEIGHT * 0.5 };
  const state = {
    mode: "menu", // "menu" | "playing" | "gameover"
    score: 0,
    bestScore: Number(localStorage.getItem("coralBimetallicBest") || 0),
    elapsed: 0,
    spawnTimer: 0,
    lastTime: 0,
    ambientTime: 0,
    targetTemp: 20, // °C (-20 to 100), 20°C is neutral/straight
    currentTemp: 20,
    autoTemp: false,
    player: createPlayer(),
    entities: [],
    balance: createBalance(),
    barriers: createLevelBarriers(1),
    feedbacks: [],
    particles: [],
    hitFlash: 0,
    collisionCooldown: 0,
    level: 1,
    level1: createLevel1(),
  };

  function spawnBurst(x, y, color, count = 12) {
    for (let i = 0; i < count; i += 1) {
      const ang = (Math.PI * 2 * i) / count + Math.random() * 0.4;
      const spd = 45 + Math.random() * 95;
      state.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        r: 2 + Math.random() * 2.8,
        color,
        life: 0.45 + Math.random() * 0.35,
        maxLife: 0.8,
      });
    }
  }

  function createLevelBarriers(level) {
    if (level === 2) {
      return [
        { x: 245, y: 240, baseY: 240, vx: 65, w: 30, h: 120, baseW: 30, moveAmp: 75, moveSpeed: 1.35, phase: 0, calcifying: true },
        { x: 466, y: 200, baseY: 200, vx: -58, w: 30, h: 110, baseW: 30, moveAmp: 90, moveSpeed: 1.6, phase: 2.1, calcifying: true },
        { x: 688, y: 240, baseY: 240, vx: 52, w: 30, h: 120, baseW: 30, moveAmp: 75, moveSpeed: 1.45, phase: 4.2, calcifying: true },
      ];
    }
    return [
      { x: 255, y: 270, baseY: 270, vx: 28, w: 28, h: 120, baseW: 28, moveAmp: 22, moveSpeed: 1.0, phase: 0, calcifying: true },
      { x: 677, y: 250, baseY: 250, vx: -28, w: 28, h: 120, baseW: 28, moveAmp: 22, moveSpeed: 1.0, phase: 3.1, calcifying: true },
    ];
  }

  function createLevel1() {
    return {
      nodeALatched: false,
      nodeBLatched: false,
      eqTimer: 0,
      challengeIndex: 0, // 0: Node A (≤0°C), 1: Node B (≥60°C), 2: Equilibrium (15-25°C)
      completed: false,
      successBannerTimer: 0,
      successBannerText: "",
    };
  }

  function addFeedback(x, y, text, color) {
    setActionMessage(text);
    state.feedbacks.push({
      x,
      y,
      text,
      color,
      life: 1.0,
      maxLife: 1.0,
      ringR: 12,
    });
  }

  function createBalance() {
    return {
      cx: WIDTH * 0.5,
      cy: HEIGHT - 82,
      halfLen: 120,
      angle: 0, // radians
      angVel: 0,
      crystalPos: 0, // -halfLen to +halfLen along beam
      crystalVel: 0,
      crystalRadius: 15,
      shattered: false,
      currentTimer: 0,
      currentForce: 0,
    };
  }

  // Precomputed underwater scenery for smooth 60fps rendering
  const scenery = createScenery();

  function createScenery() {
    const bubbles = Array.from({ length: 34 }, () => ({
      x: Math.random() * WIDTH,
      y: Math.random() * HEIGHT,
      r: 1.5 + Math.random() * 4.5,
      speed: 14 + Math.random() * 28,
      wobble: Math.random() * Math.PI * 2,
      wobbleSpeed: 1.2 + Math.random() * 1.8,
      alpha: 0.16 + Math.random() * 0.28,
    }));

    const motes = Array.from({ length: 40 }, () => ({
      x: Math.random() * WIDTH,
      y: Math.random() * HEIGHT,
      r: 1 + Math.random() * 2.2,
      vx: -6 + Math.random() * 12,
      vy: -4 + Math.random() * 8,
      phase: Math.random() * Math.PI * 2,
      color: Math.random() < 0.5 ? "#72f5e6" : "#ffd27a",
    }));

    const rays = [
      { x: WIDTH * 0.14, width: 110, tilt: 0.2, speed: 0.45, phase: 0.2 },
      { x: WIDTH * 0.34, width: 160, tilt: 0.16, speed: 0.35, phase: 1.4 },
      { x: WIDTH * 0.56, width: 130, tilt: 0.22, speed: 0.4, phase: 2.6 },
      { x: WIDTH * 0.78, width: 150, tilt: 0.18, speed: 0.32, phase: 3.9 },
    ];

    const corals = [
      // Left shelf glowing corals
      { x: 58, y: 422, scale: 1.0, type: "branch", color: "#ff6f61", glow: "rgba(255, 111, 97, 0.55)" },
      { x: 118, y: 446, scale: 0.82, type: "fan", color: "#ff9e5e", glow: "rgba(255, 158, 94, 0.45)" },
      { x: 175, y: 468, scale: 0.75, type: "tube", color: "#44e5d3", glow: "rgba(68, 229, 211, 0.5)" },
      // Mid-left floor corals
      { x: 315, y: 492, scale: 0.9, type: "branch", color: "#f06292", glow: "rgba(240, 98, 146, 0.5)" },
      { x: 392, y: 506, scale: 0.68, type: "anemone", color: "#ffd166", glow: "rgba(255, 209, 102, 0.48)" },
      // Mid-right floor corals
      { x: 580, y: 496, scale: 0.78, type: "tube", color: "#5ef2d6", glow: "rgba(94, 242, 214, 0.5)" },
      { x: 660, y: 478, scale: 0.95, type: "fan", color: "#ff7f6b", glow: "rgba(255, 127, 107, 0.48)" },
      // Right shelf glowing corals
      { x: 785, y: 452, scale: 0.86, type: "branch", color: "#ffb85c", glow: "rgba(255, 184, 92, 0.5)" },
      { x: 848, y: 428, scale: 1.05, type: "anemone", color: "#ff5c8a", glow: "rgba(255, 92, 138, 0.55)" },
      { x: 910, y: 406, scale: 0.9, type: "tube", color: "#48e5e5", glow: "rgba(72, 229, 229, 0.5)" },
    ];

    const kelp = [
      { x: 34, y: 432, h: 120, segs: 6, phase: 0.1, color: "#1d6f6a" },
      { x: 242, y: 486, h: 105, segs: 5, phase: 1.3, color: "#185d5c" },
      { x: 472, y: 516, h: 88, segs: 5, phase: 2.1, color: "#1a6765" },
      { x: 722, y: 470, h: 112, segs: 6, phase: 3.0, color: "#1c6b66" },
      { x: 938, y: 416, h: 125, segs: 6, phase: 4.2, color: "#165756" },
    ];

    return { bubbles, motes, rays, corals, kelp };
  }

  bestScoreEl.textContent = String(state.bestScore);

  function createPlayer() {
    return {
      x: WIDTH * 0.5,
      y: HEIGHT * 0.5,
      vx: 0,
      vy: 0,
      radius: 20,
      maxSpeed: 290,
      accel: 1200,
      drag: 4.8,
      facing: 1, // 1 = right, -1 = left
      tilt: 0,
      swimPhase: 0,
      trailTimer: 0,
      trail: [],
      alloy: "coral", // "coral" | "brass"
    };
  }

  function toggleAlloy() {
    state.player.alloy = state.player.alloy === "coral" ? "brass" : "coral";
    alloyStateEl.textContent = state.player.alloy === "coral" ? "Coral" : "Brass";
    setActionMessage(`Switched alloy to ${alloyStateEl.textContent}`);
  }

  function resetGame() {
    ensureAudio();
    state.mode = "playing";
    state.score = 0;
    state.elapsed = 0;
    state.spawnTimer = 0;
    state.player = createPlayer();
    state.entities = [];
    state.balance = createBalance();
    state.feedbacks = [];
    state.particles = [];
    state.hitFlash = 0;
    state.collisionCooldown = 0;
    state.level = 1;
    state.barriers = createLevelBarriers(1);
    state.level1 = createLevel1();
    setTemperature(20);
    state.currentTemp = 20;
    scoreEl.textContent = "0";
    alloyStateEl.textContent = "Coral";
    setActionMessage("Level 1 started — Cool to ≤ 0°C to latch Node A!");
    overlay.classList.add("hidden");
  }

  function triggerVictory() {
    state.mode = "gameover";
    if (state.score > state.bestScore) {
      state.bestScore = state.score;
      localStorage.setItem("coralBimetallicBest", String(state.bestScore));
      bestScoreEl.textContent = String(state.bestScore);
    }
    setActionMessage("Victory! All reef objectives completed.");
    overlayTitle.textContent = "Victory!";
    overlayText.textContent = `You mastered both reef levels and stabilized the bimetallic circuits! Final Score: ${state.score} • Best: ${state.bestScore}.`;
    startBtn.textContent = "Play Again";
    overlay.classList.remove("hidden");
  }

  function endGame() {
    state.mode = "gameover";
    if (state.score > state.bestScore) {
      state.bestScore = state.score;
      localStorage.setItem("coralBimetallicBest", String(state.bestScore));
      bestScoreEl.textContent = String(state.bestScore);
    }
    setActionMessage("Mission failed — Press Restart to try again.");
    overlayTitle.textContent = "Game Over";
    overlayText.textContent = `Final Score: ${state.score}. Press Restart to dive back in.`;
    startBtn.textContent = "Restart";
    overlay.classList.remove("hidden");
  }

  function spawnEntity() {
    const roll = Math.random();
    const kind = roll < 0.38 ? "coral" : roll < 0.76 ? "brass" : "hazard";
    const edge = Math.floor(Math.random() * 4);
    const radius = kind === "hazard" ? 14 : 11;
    let x = 0;
    let y = 0;

    if (edge === 0) {
      x = Math.random() * WIDTH;
      y = -radius;
    } else if (edge === 1) {
      x = WIDTH + radius;
      y = Math.random() * HEIGHT;
    } else if (edge === 2) {
      x = Math.random() * WIDTH;
      y = HEIGHT + radius;
    } else {
      x = -radius;
      y = Math.random() * HEIGHT;
    }

    const angle = Math.atan2(
      state.player.y - y + (Math.random() - 0.5) * 180,
      state.player.x - x + (Math.random() - 0.5) * 180
    );
    const speed = 90 + Math.random() * 70 + Math.min(state.elapsed * 2, 120);

    state.entities.push({
      kind,
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      radius,
    });
  }

  function updateAmbient(dt) {
    state.ambientTime += dt;

    if (state.autoTemp) {
      const wave = Math.sin(state.ambientTime * 0.9);
      state.targetTemp = 40 + wave * 60; // smoothly cycles between -20°C and 100°C
      tempSlider.value = String(Math.round(state.targetTemp));
      tempValueEl.textContent = `${Math.round(state.targetTemp)}°C`;
    }
    // Smooth animated bending response
    state.currentTemp += (state.targetTemp - state.currentTemp) * Math.min(1, dt * 4.5);

    for (const b of scenery.bubbles) {
      b.y -= b.speed * dt;
      b.wobble += b.wobbleSpeed * dt;
      b.x += Math.sin(b.wobble) * 8 * dt;
      if (b.y + b.r < 0) {
        b.y = HEIGHT + b.r + Math.random() * 40;
        b.x = Math.random() * WIDTH;
      }
    }

    for (const m of scenery.motes) {
      m.phase += dt * 1.4;
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      if (m.x < -10) m.x = WIDTH + 10;
      if (m.x > WIDTH + 10) m.x = -10;
      if (m.y < -10) m.y = HEIGHT + 10;
      if (m.y > HEIGHT + 10) m.y = -10;
    }
  }

  function update(dt) {
    updateAmbient(dt);
    if (state.mode !== "playing") return;

    state.elapsed += dt;
    state.spawnTimer -= dt;

    const spawnInterval = Math.max(0.35, 1.0 - state.elapsed * 0.015);
    if (state.spawnTimer <= 0) {
      spawnEntity();
      state.spawnTimer = spawnInterval;
    }

    const p = state.player;
    let dx = 0;
    let dy = 0;
    if (keys.has("ArrowLeft") || keys.has("KeyA")) dx -= 1;
    if (keys.has("ArrowRight") || keys.has("KeyD")) dx += 1;
    if (keys.has("ArrowUp") || keys.has("KeyW")) dy -= 1;
    if (keys.has("ArrowDown") || keys.has("KeyS")) dy += 1;

    if (audio.moveCooldown > 0) audio.moveCooldown -= dt;

    if (dx !== 0 || dy !== 0) {
      const len = Math.hypot(dx, dy);
      dx /= len;
      dy /= len;
      p.vx += dx * p.accel * dt;
      p.vy += dy * p.accel * dt;
      if (dx !== 0) p.facing = dx > 0 ? 1 : -1;
      playMoveSound();
    } else if (pointer.active) {
      const pdx = pointer.x - p.x;
      const pdy = pointer.y - p.y;
      const pdist = Math.hypot(pdx, pdy);
      if (pdist > 10) {
        dx = pdx / pdist;
        dy = pdy / pdist;
        p.vx += dx * p.accel * dt;
        p.vy += dy * p.accel * dt;
        if (Math.abs(pdx) > 4) p.facing = pdx > 0 ? 1 : -1;
        playMoveSound();
      }
    }

    // Smooth underwater drag
    const damping = Math.exp(-p.drag * dt);
    p.vx *= damping;
    p.vy *= damping;

    const speed = Math.hypot(p.vx, p.vy);
    if (speed > p.maxSpeed) {
      const s = p.maxSpeed / speed;
      p.vx *= s;
      p.vy *= s;
    }

    p.x += p.vx * dt;
    p.y += p.vy * dt;

    p.x = Math.max(p.radius + 8, Math.min(WIDTH - p.radius - 8, p.x));
    p.y = Math.max(p.radius + 8, Math.min(HEIGHT - p.radius - 8, p.y));

    // Smooth body tilt & flipper kick animation
    const targetTilt = (p.vy / p.maxSpeed) * 0.28 * p.facing;
    p.tilt += (targetTilt - p.tilt) * Math.min(1, dt * 8);
    p.swimPhase += dt * (4 + (speed / p.maxSpeed) * 10);

    // Oxygen / propulsion bubble trail
    p.trailTimer -= dt;
    if (p.trailTimer <= 0 && (speed > 25 || Math.random() < 0.25)) {
      p.trail.push({
        x: p.x - p.facing * 18,
        y: p.y + (Math.random() - 0.5) * 10,
        r: 2 + Math.random() * 3.5,
        vy: -25 - Math.random() * 20,
        life: 0.7 + Math.random() * 0.4,
        maxLife: 1.0,
      });
      p.trailTimer = speed > 40 ? 0.05 : 0.22;
    }
    for (let i = p.trail.length - 1; i >= 0; i -= 1) {
      const tb = p.trail[i];
      tb.y += tb.vy * dt;
      tb.x += Math.sin(state.ambientTime * 5 + i) * 12 * dt;
      tb.life -= dt;
      if (tb.life <= 0) p.trail.splice(i, 1);
    }

    for (let i = state.entities.length - 1; i >= 0; i -= 1) {
      const e = state.entities[i];
      e.x += e.vx * dt;
      e.y += e.vy * dt;

      if (
        e.x < -60 ||
        e.x > WIDTH + 60 ||
        e.y < -60 ||
        e.y > HEIGHT + 60
      ) {
        state.entities.splice(i, 1);
        continue;
      }

      const dist = Math.hypot(e.x - p.x, e.y - p.y);
      if (dist < e.radius + p.radius) {
        if (e.kind === p.alloy) {
          state.score += 10;
          scoreEl.textContent = String(state.score);
          addFeedback(e.x, e.y - 10, "+10", COLORS[e.kind]);
          spawnBurst(e.x, e.y, COLORS[e.kind], 10);
          playTone(520, 760, 0.12, "sine", 0.14);
          state.entities.splice(i, 1);
        } else {
          spawnBurst(p.x, p.y, "#ff5c6c", 18);
          playCollisionSound("crystal");
          endGame();
          return;
        }
      }
    }

    // Update temperature-based circuit challenges
    const l1 = state.level1;
    if (l1.successBannerTimer > 0) l1.successBannerTimer -= dt;

    if (!l1.completed) {
      const coolTarget = state.level === 2 ? -10 : 0;
      const heatTarget = state.level === 2 ? 80 : 60;
      const holdMin = state.level === 2 ? 38 : 15;
      const holdMax = state.level === 2 ? 44 : 25;
      const holdReq = state.level === 2 ? 2.0 : 1.5;

      if (l1.challengeIndex === 0 && state.currentTemp <= coolTarget) {
        l1.nodeALatched = true;
        l1.challengeIndex = 1;
        state.score += 100;
        scoreEl.textContent = String(state.score);
        l1.successBannerText = `✓ Success! Circuit A Activated (+100)`;
        l1.successBannerTimer = 2.6;
        addFeedback(WIDTH * 0.5, 110, l1.successBannerText, "#4de8ff");
        playCircuitSound();
      } else if (l1.challengeIndex === 1 && state.currentTemp >= heatTarget) {
        l1.nodeBLatched = true;
        l1.challengeIndex = 2;
        state.score += 100;
        scoreEl.textContent = String(state.score);
        l1.successBannerText = `✓ Success! Circuit B Activated (+100)`;
        l1.successBannerTimer = 2.6;
        addFeedback(WIDTH * 0.5, 110, l1.successBannerText, "#ffb347");
        playCircuitSound();
      } else if (l1.challengeIndex === 2) {
        if (state.currentTemp >= holdMin && state.currentTemp <= holdMax) {
          l1.eqTimer += dt;
          if (l1.eqTimer >= holdReq) {
            state.score += 150;
            scoreEl.textContent = String(state.score);
            if (state.level === 1) {
              // Advance to Level 2!
              state.level = 2;
              state.barriers = createLevelBarriers(2);
              state.level1 = createLevel1();
              state.level1.successBannerText = "▲ LEVEL 2: Calcifying Tide Barriers!";
              state.level1.successBannerTimer = 3.5;
              addFeedback(WIDTH * 0.5, 130, "LEVEL 2 UNLOCKED! +150", "#72f5e6");
            } else {
              l1.completed = true;
              l1.successBannerText = "✓ Level 2 Complete! Reef Mastered (+150)";
              l1.successBannerTimer = 4.5;
              addFeedback(WIDTH * 0.5, 110, "Level 2 Complete! +150", "#72f5e6");
              triggerVictory();
            }
          }
        } else {
          l1.eqTimer = Math.max(0, l1.eqTimer - dt * 0.6);
        }
      }
    }

    // Move & calcify tide barriers continuously across the reef
    for (const br of state.barriers) {
      if (br.vx) {
        br.x += br.vx * dt;
        if (br.x < 120) {
          br.x = 120;
          br.vx = Math.abs(br.vx);
        } else if (br.x + br.w > WIDTH - 120) {
          br.x = WIDTH - 120 - br.w;
          br.vx = -Math.abs(br.vx);
        }
      }
      if (br.moveAmp > 0) {
        br.y = br.baseY + Math.sin(state.ambientTime * br.moveSpeed + br.phase) * br.moveAmp;
      }
      if (br.calcifying) {
        const pulseW = Math.sin(state.ambientTime * 0.8 + br.phase) * 5 + 5;
        br.w = br.baseW + pulseW;
      }
    }

    // Update tilting beam & fragile crystal payload
    updateBalance(dt);

    // Update collision detection with corals, barriers & circuit switches
    updateWorldCollisions(dt);

    // Keep player safely inside screen bounds after collision pushback
    p.x = Math.max(p.radius + 8, Math.min(WIDTH - p.radius - 8, p.x));
    p.y = Math.max(p.radius + 8, Math.min(HEIGHT - p.radius - 8, p.y));

    // Update burst particles
    for (let i = state.particles.length - 1; i >= 0; i -= 1) {
      const pt = state.particles[i];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= Math.exp(-3.5 * dt);
      pt.vy *= Math.exp(-3.5 * dt);
      pt.life -= dt;
      if (pt.life <= 0) state.particles.splice(i, 1);
    }

    // Update floating collision feedback texts & rings
    for (let i = state.feedbacks.length - 1; i >= 0; i -= 1) {
      const f = state.feedbacks[i];
      f.life -= dt;
      f.y -= 28 * dt;
      f.ringR += 48 * dt;
      if (f.life <= 0) state.feedbacks.splice(i, 1);
    }
    if (state.hitFlash > 0) state.hitFlash = Math.max(0, state.hitFlash - dt * 2.5);
    if (state.collisionCooldown > 0) state.collisionCooldown -= dt;
  }

  function updateWorldCollisions(dt) {
    const p = state.player;

    // 1. Coral collisions (gentle bounce back)
    for (const c of scenery.corals) {
      const coralRadius = 22 * c.scale;
      const dx = p.x - c.x;
      const dy = p.y - (c.y - 16 * c.scale);
      const dist = Math.hypot(dx, dy);
      const minDist = p.radius + coralRadius;
      if (dist < minDist && dist > 0.001) {
        const nx = dx / dist;
        const ny = dy / dist;
        p.x += nx * (minDist - dist);
        p.y += ny * (minDist - dist);
        p.vx = nx * 130;
        p.vy = ny * 130;
        if (state.collisionCooldown <= 0) {
          addFeedback(p.x, p.y - 24, "Coral Bump!", c.color);
          playCollisionSound("coral");
          state.hitFlash = 0.5;
          state.collisionCooldown = 0.4;
        }
      }
    }

    // 2. Barrier collisions (solid AABB vs circle)
    for (const br of state.barriers) {
      const closestX = Math.max(br.x, Math.min(p.x, br.x + br.w));
      const closestY = Math.max(br.y, Math.min(p.y, br.y + br.h));
      const dx = p.x - closestX;
      const dy = p.y - closestY;
      const dist = Math.hypot(dx, dy);
      if (dist < p.radius && dist > 0.001) {
        const nx = dx / dist;
        const ny = dy / dist;
        p.x += nx * (p.radius - dist);
        p.y += ny * (p.radius - dist);
        p.vx = nx * 150;
        p.vy = ny * 150;
        if (state.collisionCooldown <= 0) {
          addFeedback(closestX, closestY - 12, "Barrier Hit!", "#ffd166");
          playCollisionSound("barrier");
          state.hitFlash = 0.6;
          state.collisionCooldown = 0.35;
        }
      }
    }

    // 3. Circuit switch collisions (Node A = Cool, Node B = Heat)
    const switches = [
      { x: 186, y: 44, temp: -10, label: "Switch A: Cooling!", color: "#4de8ff" },
      { x: 180, y: 108, temp: 80, label: "Switch B: Heating!", color: "#ffb347" },
    ];
    for (const sw of switches) {
      const dist = Math.hypot(p.x - sw.x, p.y - sw.y);
      if (dist < p.radius + 10 && state.collisionCooldown <= 0) {
        setTemperature(sw.temp);
        addFeedback(sw.x + 12, sw.y - 10, sw.label, sw.color);
        state.collisionCooldown = 0.5;
      }
    }
  }

  function updateBalance(dt) {
    const b = state.balance;
    if (b.shattered) return;

    // Gentle shifting underwater currents nudge the crystal
    b.currentTimer -= dt;
    if (b.currentTimer <= 0) {
      b.currentForce = (Math.random() - 0.5) * 42;
      b.currentTimer = 1.6 + Math.random() * 1.4;
    }

    // Two-node circuit drives a smooth, fair tilting beam:
    // Circuit A (<= 0°C) tilts gently left, Circuit B (>= 60°C) tilts gently right
    const circuitA = state.currentTemp <= 0;
    const circuitB = state.currentTemp >= 60;
    let targetAngle = 0;
    if (circuitA) targetAngle = -0.17;
    else if (circuitB) targetAngle = 0.17;
    else targetAngle = ((state.currentTemp - 20) / 80) * 0.08;

    // Explorer nudging near the beam counter-balances or tilts it
    const p = state.player;
    if (Math.abs(p.y - b.cy) < 95 && Math.abs(p.x - b.cx) < b.halfLen + 36) {
      targetAngle += ((p.x - b.cx) / b.halfLen) * 0.18;
    }

    const prevAngle = b.angle;
    b.angle += (targetAngle - b.angle) * Math.min(1, dt * 4.5);
    b.angVel = (b.angle - prevAngle) / Math.max(0.001, dt);

    // Crystal responds to beam tilt gravity + beam angular acceleration + gentle underwater current
    const gravityAccel = Math.sin(b.angle) * 210;
    const beamImpulse = b.angVel * 35;
    b.crystalVel += (gravityAccel + beamImpulse + b.currentForce * 0.75) * dt;
    b.crystalVel *= Math.exp(-1.85 * dt); // smooth water drag on crystal
    b.crystalPos += b.crystalVel * dt;

    // If the fragile crystal falls off either end, reset the current challenge
    if (Math.abs(b.crystalPos) > b.halfLen - 8) {
      b.crystalPos = 0;
      b.crystalVel = 0;
      b.angle = 0;
      b.angVel = 0;
      state.level1.eqTimer = 0;
      state.hitFlash = 0.75;
      addFeedback(b.cx, b.cy - 44, "Crystal Dropped! Challenge Reset", "#ff5c6c");
      playCollisionSound("crystal");
      state.level1.successBannerText = "⚠ Crystal fell! Hold steady & try again.";
      state.level1.successBannerTimer = 2.4;
    }
  }

  function drawLightRays() {
    ctx.save();
    for (const ray of scenery.rays) {
      const sway = Math.sin(state.ambientTime * ray.speed + ray.phase) * 28;
      const topX = ray.x + sway;
      const bottomX = topX + HEIGHT * ray.tilt;
      const alpha = 0.055 + Math.sin(state.ambientTime * ray.speed * 1.3 + ray.phase) * 0.025;

      const rayGrad = ctx.createLinearGradient(topX, 0, bottomX, HEIGHT);
      rayGrad.addColorStop(0, `rgba(125, 245, 238, ${alpha * 1.8})`);
      rayGrad.addColorStop(0.55, `rgba(60, 190, 210, ${alpha})`);
      rayGrad.addColorStop(1, "rgba(15, 70, 95, 0)");

      ctx.fillStyle = rayGrad;
      ctx.beginPath();
      ctx.moveTo(topX - ray.width * 0.35, 0);
      ctx.lineTo(topX + ray.width * 0.35, 0);
      ctx.lineTo(bottomX + ray.width * 0.9, HEIGHT);
      ctx.lineTo(bottomX - ray.width * 0.55, HEIGHT);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  function drawReefShelf(points, fillStyle, highlightColor) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(points[0].x, HEIGHT);
    for (const pt of points) {
      ctx.lineTo(pt.x, pt.y);
    }
    ctx.lineTo(points[points.length - 1].x, HEIGHT);
    ctx.closePath();
    ctx.fillStyle = fillStyle;
    ctx.fill();

    if (highlightColor) {
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i += 1) {
        ctx.lineTo(points[i].x, points[i].y);
      }
      ctx.strokeStyle = highlightColor;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawKelp() {
    const t = state.ambientTime;
    for (const k of scenery.kelp) {
      ctx.save();
      ctx.strokeStyle = k.color;
      ctx.lineWidth = 5;
      ctx.lineCap = "round";
      ctx.beginPath();
      let x = k.x;
      let y = k.y;
      ctx.moveTo(x, y);
      const segH = k.h / k.segs;
      for (let i = 1; i <= k.segs; i += 1) {
        const sway = Math.sin(t * 1.4 + k.phase + i * 0.55) * (4 + i * 2.2);
        const nx = k.x + sway;
        const ny = k.y - segH * i;
        ctx.quadraticCurveTo((x + nx) * 0.5, (y + ny) * 0.5, nx, ny);
        x = nx;
        y = ny;
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawGlowingCoral(c) {
    const t = state.ambientTime;
    const pulse = 0.85 + Math.sin(t * 2.1 + c.x * 0.03) * 0.15;

    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.scale(c.scale, c.scale);
    ctx.shadowColor = c.glow;
    ctx.shadowBlur = 18 * pulse;
    ctx.strokeStyle = c.color;
    ctx.fillStyle = c.color;
    ctx.lineCap = "round";

    if (c.type === "branch") {
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(0, 6);
      ctx.quadraticCurveTo(-2, -20, -6, -42);
      ctx.moveTo(-3, -16);
      ctx.quadraticCurveTo(-20, -28, -28, -46);
      ctx.moveTo(-2, -24);
      ctx.quadraticCurveTo(16, -34, 24, -52);
      ctx.moveTo(12, -32);
      ctx.lineTo(14, -44);
      ctx.moveTo(-16, -28);
      ctx.lineTo(-14, -40);
      ctx.stroke();

      // Glowing coral tips
      const tips = [
        [-6, -42],
        [-28, -46],
        [24, -52],
        [14, -44],
        [-14, -40],
      ];
      ctx.fillStyle = "#fff3d6";
      for (const [tx, ty] of tips) {
        ctx.beginPath();
        ctx.arc(tx, ty, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (c.type === "fan") {
      ctx.lineWidth = 4;
      for (let i = -3; i <= 3; i += 1) {
        const ang = i * 0.24;
        const len = 38 - Math.abs(i) * 4;
        ctx.beginPath();
        ctx.moveTo(0, 4);
        ctx.quadraticCurveTo(
          Math.sin(ang) * len * 0.55,
          -len * 0.6,
          Math.sin(ang) * len,
          -Math.cos(ang) * len
        );
        ctx.stroke();
      }
      ctx.globalAlpha = 0.28;
      ctx.beginPath();
      ctx.arc(0, -10, 28, Math.PI * 1.15, Math.PI * 1.85);
      ctx.fill();
    } else if (c.type === "tube") {
      const tubes = [
        { x: -12, h: 30, w: 8 },
        { x: -1, h: 42, w: 10 },
        { x: 12, h: 26, w: 8 },
      ];
      for (const tb of tubes) {
        ctx.fillStyle = c.color;
        ctx.beginPath();
        ctx.roundRect(tb.x - tb.w * 0.5, -tb.h + 4, tb.w, tb.h, 4);
        ctx.fill();

        ctx.fillStyle = "#e8fffb";
        ctx.beginPath();
        ctx.ellipse(tb.x, -tb.h + 5, tb.w * 0.42, 3, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // Anemone
      ctx.lineWidth = 3.5;
      for (let i = -4; i <= 4; i += 1) {
        const wave = Math.sin(t * 2.4 + i * 0.7) * 4;
        ctx.beginPath();
        ctx.moveTo(i * 3.5, 4);
        ctx.quadraticCurveTo(i * 5 + wave, -16, i * 6.5 + wave, -30 + Math.abs(i) * 2.5);
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  // Cached ocean gradients for faster 60fps rendering
  const bgGradL1 = ctx.createLinearGradient(0, 0, 0, HEIGHT);
  bgGradL1.addColorStop(0, "#155e75");
  bgGradL1.addColorStop(0.28, "#0e4359");
  bgGradL1.addColorStop(0.65, "#0a2a3d");
  bgGradL1.addColorStop(1, "#071826");

  const bgGradL2 = ctx.createLinearGradient(0, 0, 0, HEIGHT);
  bgGradL2.addColorStop(0, "#183e66");
  bgGradL2.addColorStop(0.32, "#102c4d");
  bgGradL2.addColorStop(0.7, "#0b1d36");
  bgGradL2.addColorStop(1, "#061020");

  const surfaceGrad = ctx.createLinearGradient(0, 0, 0, 70);
  surfaceGrad.addColorStop(0, "rgba(130, 245, 238, 0.25)");
  surfaceGrad.addColorStop(1, "rgba(130, 245, 238, 0)");

  function drawBackground() {
    ctx.fillStyle = state.level === 2 ? bgGradL2 : bgGradL1;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    // Subtle surface shimmer at the top
    ctx.fillStyle = surfaceGrad;
    ctx.fillRect(0, 0, WIDTH, 70);

    drawLightRays();

    // Distant reef silhouette (atmospheric depth)
    drawReefShelf(
      [
        { x: -10, y: 310 },
        { x: 95, y: 270 },
        { x: 210, y: 325 },
        { x: 350, y: 295 },
        { x: 470, y: 345 },
        { x: 610, y: 290 },
        { x: 760, y: 265 },
        { x: 880, y: 300 },
        { x: WIDTH + 10, y: 255 },
      ],
      "rgba(10, 44, 62, 0.72)",
      null
    );

    // Midground reef shelves (left & right ledges framing the playfield)
    drawReefShelf(
      [
        { x: -10, y: 390 },
        { x: 90, y: 405 },
        { x: 185, y: 448 },
        { x: 310, y: 468 },
        { x: 480, y: 495 },
        { x: 640, y: 462 },
        { x: 785, y: 432 },
        { x: 890, y: 390 },
        { x: WIDTH + 10, y: 375 },
      ],
      "#0d2b3b",
      "rgba(72, 229, 229, 0.22)"
    );

    drawKelp();

    // Glowing bioluminescent corals seated along the reef shelves
    for (const c of scenery.corals) {
      drawGlowingCoral(c);
    }

    // Foreground sandy reef floor ridge
    drawReefShelf(
      [
        { x: -10, y: 448 },
        { x: 110, y: 466 },
        { x: 240, y: 494 },
        { x: 380, y: 512 },
        { x: 520, y: 518 },
        { x: 680, y: 494 },
        { x: 820, y: 462 },
        { x: WIDTH + 10, y: 436 },
      ],
      "#091f2c",
      "rgba(255, 168, 120, 0.2)"
    );

    // Drifting bioluminescent motes
    for (const m of scenery.motes) {
      const alpha = 0.25 + (Math.sin(m.phase) * 0.5 + 0.5) * 0.5;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = m.color;
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Rising bubbles
    for (const b of scenery.bubbles) {
      ctx.save();
      ctx.strokeStyle = `rgba(180, 248, 255, ${b.alpha})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = `rgba(255, 255, 255, ${b.alpha * 0.7})`;
      ctx.beginPath();
      ctx.arc(b.x - b.r * 0.3, b.y - b.r * 0.3, b.r * 0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function drawPlayer() {
    const p = state.player;
    const primary = COLORS[p.alloy];
    const secondary = p.alloy === "coral" ? COLORS.brass : COLORS.coral;

    // Bubble trail behind explorer
    for (const tb of p.trail) {
      const alpha = Math.max(0, (tb.life / tb.maxLife) * 0.55);
      ctx.save();
      ctx.strokeStyle = `rgba(185, 250, 255, ${alpha})`;
      ctx.fillStyle = `rgba(185, 250, 255, ${alpha * 0.3})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(tb.x, tb.y, tb.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(p.facing, 1);
    ctx.rotate(p.tilt);

    const kick = Math.sin(p.swimPhase) * 6;

    // Oxygen tank on back
    ctx.fillStyle = "#5f7d8c";
    ctx.strokeStyle = secondary;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.roundRect(-22, -11, 10, 20, 4);
    ctx.fill();
    ctx.stroke();

    // Flippers (animated swimming kick)
    ctx.fillStyle = secondary;
    ctx.beginPath();
    ctx.ellipse(-20, 12 + kick * 0.6, 10, 4, -0.35 + kick * 0.04, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(-18, 16 - kick * 0.6, 9, 3.8, -0.2 - kick * 0.04, 0, Math.PI * 2);
    ctx.fill();

    // Torso / diving suit
    ctx.fillStyle = "#1c3b4d";
    ctx.strokeStyle = primary;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.roundRect(-14, -6, 22, 22, 8);
    ctx.fill();
    ctx.stroke();

    // Chest alloy emblem
    ctx.fillStyle = primary;
    ctx.beginPath();
    ctx.arc(1, 5, 4.2, 0, Math.PI * 2);
    ctx.fill();

    // Front arm / small headlamp
    ctx.fillStyle = "#24495e";
    ctx.beginPath();
    ctx.roundRect(2, 1, 12, 6, 3);
    ctx.fill();

    // Diving helmet
    ctx.shadowColor = primary;
    ctx.shadowBlur = 12;
    ctx.fillStyle = secondary;
    ctx.beginPath();
    ctx.arc(2, -10, 13.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    // Helmet neck ring
    ctx.fillStyle = primary;
    ctx.beginPath();
    ctx.roundRect(-9, 1, 22, 4, 2);
    ctx.fill();

    // Soft underwater headlamp cone in front of visor
    const beamGrad = ctx.createLinearGradient(12, -10, 120, -10);
    beamGrad.addColorStop(0, p.alloy === "coral" ? "rgba(255, 160, 130, 0.25)" : "rgba(255, 224, 138, 0.25)");
    beamGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = beamGrad;
    ctx.beginPath();
    ctx.moveTo(12, -12);
    ctx.lineTo(125, -42);
    ctx.lineTo(125, 22);
    ctx.closePath();
    ctx.fill();

    // Glowing glass visor
    const visorGrad = ctx.createRadialGradient(8, -12, 1, 7, -10, 9);
    visorGrad.addColorStop(0, "#ffffff");
    visorGrad.addColorStop(0.45, p.alloy === "coral" ? "#ff9e8c" : "#ffe08a");
    visorGrad.addColorStop(1, primary);
    ctx.fillStyle = visorGrad;
    ctx.beginPath();
    ctx.ellipse(7, -10, 7.5, 6.2, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function drawEntities() {
    for (const e of state.entities) {
      ctx.save();
      ctx.translate(e.x, e.y);

      if (e.kind === "hazard") {
        ctx.rotate(state.ambientTime * 2.2);
        ctx.shadowColor = "rgba(255, 92, 108, 0.55)";
        ctx.shadowBlur = 10;
        ctx.fillStyle = COLORS.hazard;
        ctx.strokeStyle = "#ff7885";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        const spikes = 8;
        for (let i = 0; i < spikes * 2; i += 1) {
          const r = i % 2 === 0 ? e.radius + 3 : e.radius * 0.55;
          const a = (Math.PI * i) / spikes;
          if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
          else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        const pulse = 1 + Math.sin(state.ambientTime * 6 + e.x * 0.05) * 0.12;
        ctx.shadowColor = COLORS[e.kind];
        ctx.shadowBlur = 14;
        ctx.fillStyle = COLORS[e.kind];
        ctx.beginPath();
        ctx.arc(0, 0, e.radius * pulse, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#ffffff";
        ctx.globalAlpha = 0.75;
        ctx.beginPath();
        ctx.arc(-e.radius * 0.25, -e.radius * 0.25, e.radius * 0.35, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }
  }

  function drawCircuitWire(node, targetY, active, wireDashOffset) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(node.x + 6, node.y);
    ctx.lineTo(222, node.y);
    ctx.lineTo(222, targetY);
    ctx.lineTo(240, targetY);
    ctx.strokeStyle = active ? node.color : "rgba(158, 179, 194, 0.35)";
    ctx.lineWidth = active ? 2.5 : 1.5;
    if (active) {
      ctx.shadowColor = node.color;
      ctx.shadowBlur = 10;
      ctx.setLineDash([6, 4]);
      ctx.lineDashOffset = wireDashOffset;
    }
    ctx.stroke();
    ctx.restore();

    // Contact node circle
    ctx.save();
    if (active) {
      ctx.shadowColor = node.color;
      ctx.shadowBlur = 14;
    }
    ctx.fillStyle = active ? node.color : "#23394a";
    ctx.strokeStyle = active ? "#ffffff" : node.color;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(node.x, node.y, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Output lamp / terminal on the right
    ctx.save();
    if (active) {
      ctx.shadowColor = node.color;
      ctx.shadowBlur = 16;
    }
    ctx.fillStyle = active ? node.color : "#182b3a";
    ctx.strokeStyle = active ? "#ffffff" : "rgba(158, 179, 194, 0.5)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(246, targetY, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Node label
    ctx.font = "600 9px 'Segoe UI', system-ui, sans-serif";
    ctx.fillStyle = active ? "#ffffff" : node.color;
    ctx.fillText(node.label, node.x - 3, node.y + 3);
  }

  function drawBimetallicStrip() {
    const anchorX = 34;
    const anchorY = 74;
    const length = 148;
    const halfThick = 5;
    const segments = 28;

    // Normalized bend relative to neutral 20°C
    // Positive = hot (brass expands more -> bends downward away from brass)
    // Negative = cold (brass contracts more -> bends upward toward brass)
    const deltaT = state.currentTemp - 20;
    const curvature = (deltaT / 80) * 0.0085; // radians per px

    // Compute centerline points along circular arc
    const pts = [];
    for (let i = 0; i <= segments; i += 1) {
      const s = (length * i) / segments;
      let px = anchorX + s;
      let py = anchorY;
      let nx = 0;
      let ny = 1;
      if (Math.abs(curvature) > 1e-5) {
        const theta = s * curvature;
        const r = 1 / curvature;
        px = anchorX + Math.sin(theta) * r;
        py = anchorY + (1 - Math.cos(theta)) * r;
        nx = -Math.sin(theta);
        ny = Math.cos(theta);
      }
      pts.push({ x: px, y: py, nx, ny });
    }

    const tip = pts[pts.length - 1];

    // Two-node electrical circuit contacts
    const nodeA = { x: 186, y: 44, label: "A", color: "#4de8ff" }; // Cool / Upper contact
    const nodeB = { x: 180, y: 108, label: "B", color: "#ffb347" }; // Heat / Lower contact
    const circuitA = state.currentTemp <= 0;
    const circuitB = state.currentTemp >= 60;

    ctx.save();

    // Backing panel for readability over the reef
    ctx.fillStyle = "rgba(8, 22, 34, 0.72)";
    ctx.strokeStyle =
      circuitA
        ? "rgba(77, 232, 255, 0.55)"
        : circuitB
        ? "rgba(255, 179, 71, 0.55)"
        : "rgba(224, 179, 84, 0.3)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(14, 14, 248, 134, 10);
    ctx.fill();
    ctx.stroke();

    // Title & live temperature label
    ctx.font = "600 11px 'Segoe UI', system-ui, sans-serif";
    ctx.fillStyle = "#c9dce8";
    ctx.fillText(`BIMETALLIC CIRCUIT  •  ${Math.round(state.currentTemp)}°C`, 26, 31);

    // Status text
    ctx.font = "10px 'Segoe UI', system-ui, sans-serif";
    ctx.fillStyle = circuitA ? nodeA.color : circuitB ? nodeB.color : "#9eb3c2";
    const statusText = circuitA
      ? "Circuit A CLOSED — Cool contact active"
      : circuitB
      ? "Circuit B CLOSED — Heat contact active"
      : "Circuits OPEN — Bend strip to A (≤0°C) or B (≥60°C)";
    ctx.fillText(statusText, 24, 139);

    // Draw circuit wires from nodes to right-side terminals
    const wireDashOffset = -(state.ambientTime * 28);
    drawCircuitWire(nodeA, 50, circuitA, wireDashOffset);
    drawCircuitWire(nodeB, 98, circuitB, wireDashOffset);

    // Subtle thermal glow behind strip
    const heatRatio = Math.max(0, Math.min(1, (state.currentTemp - 20) / 80));
    const coldRatio = Math.max(0, Math.min(1, (20 - state.currentTemp) / 40));
    const glowColor =
      heatRatio > 0.05
        ? `rgba(255, 145, 70, ${0.18 + heatRatio * 0.4})`
        : coldRatio > 0.05
        ? `rgba(105, 225, 255, ${0.18 + coldRatio * 0.4})`
        : "rgba(255, 255, 255, 0.08)";

    ctx.shadowColor = glowColor;
    ctx.shadowBlur = 14;

    // Top layer: Brass (high thermal expansion)
    ctx.fillStyle = COLORS.brass;
    ctx.beginPath();
    for (let i = 0; i <= segments; i += 1) {
      const p = pts[i];
      const x = p.x - p.nx * halfThick;
      const y = p.y - p.ny * halfThick;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    for (let i = segments; i >= 0; i -= 1) {
      const p = pts[i];
      ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    ctx.fill();

    // Bottom layer: Coral Steel / Invar (low thermal expansion)
    ctx.fillStyle = COLORS.coral;
    ctx.beginPath();
    for (let i = 0; i <= segments; i += 1) {
      const p = pts[i];
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    for (let i = segments; i >= 0; i -= 1) {
      const p = pts[i];
      ctx.lineTo(p.x + p.nx * halfThick, p.y + p.ny * halfThick);
    }
    ctx.closePath();
    ctx.fill();

    ctx.shadowBlur = 0;

    // Spark at contact tip when a circuit closes
    if (circuitA || circuitB) {
      const sparkColor = circuitA ? nodeA.color : nodeB.color;
      ctx.save();
      ctx.fillStyle = "#ffffff";
      ctx.shadowColor = sparkColor;
      ctx.shadowBlur = 16;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 4 + Math.sin(state.ambientTime * 18) * 1.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Brass mounting clamp on the left
    ctx.fillStyle = "#3a5568";
    ctx.strokeStyle = COLORS.brass;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(anchorX - 10, anchorY - 14, 12, 28, 3);
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }

  function drawBalance() {
    const b = state.balance;
    ctx.save();
    ctx.translate(b.cx, b.cy);

    // Fulcrum / pivot pedestal
    ctx.fillStyle = "#1d394b";
    ctx.strokeStyle = COLORS.brass;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, 4);
    ctx.lineTo(-22, 42);
    ctx.lineTo(22, 42);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Tilting beam
    ctx.save();
    ctx.rotate(b.angle);

    ctx.fillStyle = "#2b4d63";
    ctx.strokeStyle = COLORS.brass;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.roundRect(-b.halfLen, -7, b.halfLen * 2, 14, 6);
    ctx.fill();
    ctx.stroke();

    // Brass end-stops
    ctx.fillStyle = COLORS.coral;
    ctx.beginPath();
    ctx.arc(-b.halfLen + 6, 0, 5, 0, Math.PI * 2);
    ctx.arc(b.halfLen - 6, 0, 5, 0, Math.PI * 2);
    ctx.fill();

    // Center safe-zone marker
    ctx.strokeStyle = "rgba(114, 245, 230, 0.55)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-26, -7);
    ctx.lineTo(26, -7);
    ctx.stroke();

    // Fragile glowing crystal payload
    if (!b.shattered) {
      const danger = Math.min(1, Math.abs(b.crystalPos) / (b.halfLen - 16));
      const glowColor = danger > 0.7 ? "#ff5c6c" : "#6bf7f0";
      ctx.save();
      ctx.translate(b.crystalPos, -24);
      ctx.shadowColor = glowColor;
      ctx.shadowBlur = 16 + danger * 10;

      // Crystal outer diamond silhouette
      ctx.fillStyle = danger > 0.7 ? "#ff9aa4" : "#b8fffc";
      ctx.strokeStyle = glowColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -19);
      ctx.lineTo(13, -3);
      ctx.lineTo(9, 15);
      ctx.lineTo(0, 17);
      ctx.lineTo(-9, 15);
      ctx.lineTo(-13, -3);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Inner crystal facet highlight
      ctx.fillStyle = "rgba(255, 255, 255, 0.7)";
      ctx.beginPath();
      ctx.moveTo(0, -14);
      ctx.lineTo(5, -3);
      ctx.lineTo(0, 8);
      ctx.lineTo(-5, -3);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();

    // Pivot pin
    ctx.fillStyle = COLORS.brass;
    ctx.beginPath();
    ctx.arc(0, 0, 6, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function drawBarriers() {
    for (const br of state.barriers) {
      ctx.save();
      ctx.fillStyle = "#1f3e52";
      ctx.strokeStyle = COLORS.brass;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(br.x, br.y, br.w, br.h, 8);
      ctx.fill();
      ctx.stroke();

      // Coral / calcified mineral stripes
      ctx.fillStyle = br.calcifying ? "rgba(180, 245, 255, 0.45)" : "rgba(255, 107, 87, 0.35)";
      for (let sy = br.y + 16; sy < br.y + br.h - 14; sy += 24) {
        ctx.fillRect(br.x + 5, sy, br.w - 10, 8);
      }
      ctx.restore();
    }
  }

  function drawFeedbacks() {
    for (const pt of state.particles) {
      const alpha = Math.max(0, pt.life / pt.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = pt.color;
      ctx.shadowColor = pt.color;
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    for (const f of state.feedbacks) {
      const alpha = Math.max(0, f.life / f.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;

      // Expanding collision ring
      ctx.strokeStyle = f.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(f.x, f.y + 12, f.ringR, 0, Math.PI * 2);
      ctx.stroke();

      // Floating feedback label
      ctx.font = "700 13px 'Segoe UI', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = "#08121a";
      ctx.fillText(f.text, f.x + 1, f.y + 1);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
      ctx.restore();
    }

    if (state.hitFlash > 0) {
      ctx.save();
      ctx.fillStyle = `rgba(255, 107, 87, ${state.hitFlash * 0.22})`;
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
      ctx.restore();
    }
  }

  function drawLevel1Guide() {
    const l1 = state.level1;
    const x = WIDTH - 308;
    const y = 14;
    const w = 294;
    const h = 112;

    ctx.save();
    ctx.fillStyle = "rgba(8, 22, 34, 0.76)";
    ctx.strokeStyle = l1.completed
      ? "rgba(114, 245, 230, 0.75)"
      : "rgba(224, 179, 84, 0.4)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 10);
    ctx.fill();
    ctx.stroke();

    const coolLabel = state.level === 2 ? "≤ -10°C" : "≤ 0°C";
    const heatLabel = state.level === 2 ? "≥ 80°C" : "≥ 60°C";
    const holdLabel = state.level === 2 ? "38–44°C (2.0s)" : "15–25°C (1.5s)";
    const holdReq = state.level === 2 ? 2.0 : 1.5;

    ctx.font = "700 11px 'Segoe UI', system-ui, sans-serif";
    ctx.fillStyle = l1.completed ? "#72f5e6" : state.level === 2 ? "#4de8ff" : "#e0b354";
    ctx.fillText(
      l1.completed
        ? `LEVEL ${state.level} COMPLETE ✓`
        : `LEVEL ${state.level} • CHALLENGE ${l1.challengeIndex + 1} / 3`,
      x + 14,
      y + 22
    );

    ctx.font = "11px 'Segoe UI', system-ui, sans-serif";
    ctx.fillStyle = l1.nodeALatched ? "#4de8ff" : "#c2d6e3";
    ctx.fillText(
      `${l1.nodeALatched ? "☑" : "☐"} 1. Cool to ${coolLabel} (Q) → Node A`,
      x + 14,
      y + 44
    );

    ctx.fillStyle = l1.nodeBLatched ? "#ffb347" : "#c2d6e3";
    ctx.fillText(
      `${l1.nodeBLatched ? "☑" : "☐"} 2. Heat to ${heatLabel} (E) → Node B`,
      x + 14,
      y + 64
    );

    const eqPct = Math.min(100, Math.round((l1.eqTimer / holdReq) * 100));
    ctx.fillStyle = l1.completed ? "#72f5e6" : "#c2d6e3";
    ctx.fillText(
      `${l1.completed ? "☑" : "☐"} 3. Hold ${holdLabel} ${l1.challengeIndex === 2 && !l1.completed ? `[${eqPct}%]` : ""}`,
      x + 14,
      y + 84
    );

    if (l1.successBannerTimer > 0) {
      ctx.font = "700 11px 'Segoe UI', system-ui, sans-serif";
      ctx.fillStyle = "#72f5e6";
      ctx.fillText(l1.successBannerText, x + 14, y + 103);
    }

    ctx.restore();
  }

  function render() {
    drawBackground();
    drawBarriers();
    drawBalance();
    drawEntities();
    drawPlayer();
    drawBimetallicStrip();
    drawLevel1Guide();
    drawFeedbacks();
  }

  function loop(timestamp) {
    if (!state.lastTime) state.lastTime = timestamp;
    const dt = Math.min(0.05, (timestamp - state.lastTime) / 1000);
    state.lastTime = timestamp;

    update(dt);
    updateHud();
    render();
    requestAnimationFrame(loop);
  }

  window.addEventListener("keydown", (event) => {
    if (
      event.code === "ArrowUp" ||
      event.code === "ArrowDown" ||
      event.code === "ArrowLeft" ||
      event.code === "ArrowRight"
    ) {
      event.preventDefault();
    }
    if (event.code === "KeyQ" || event.code === "Minus") {
      adjustTemperature(-5);
      return;
    }
    if (event.code === "KeyE" || event.code === "Equal") {
      adjustTemperature(5);
      return;
    }
    if (event.code === "Space") {
      event.preventDefault();
      if (state.mode === "playing" && !event.repeat) {
        toggleAlloy();
      } else if (state.mode !== "playing") {
        resetGame();
      }
      return;
    }
    keys.add(event.code);
  });

  window.addEventListener("keyup", (event) => {
    keys.delete(event.code);
  });

  window.addEventListener("blur", () => {
    keys.clear();
    pointer.active = false;
  });

  function getCanvasCoords(event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * WIDTH,
      y: ((event.clientY - rect.top) / rect.height) * HEIGHT,
    };
  }

  canvas.addEventListener("mousedown", (event) => {
    if (state.mode !== "playing") return;
    if (event.button === 2) {
      toggleAlloy();
      return;
    }
    const pos = getCanvasCoords(event);
    // Allow clicking directly on Circuit Switch A or B
    if (Math.hypot(pos.x - 186, pos.y - 44) < 18) {
      setTemperature(-10);
      addFeedback(186, 44, "Switch A: Cooling!", "#4de8ff");
      return;
    }
    if (Math.hypot(pos.x - 180, pos.y - 108) < 18) {
      setTemperature(80);
      addFeedback(180, 108, "Switch B: Heating!", "#ffb347");
      return;
    }
    pointer.active = true;
    pointer.x = pos.x;
    pointer.y = pos.y;
  });

  canvas.addEventListener("mousemove", (event) => {
    if (!pointer.active) return;
    const pos = getCanvasCoords(event);
    pointer.x = pos.x;
    pointer.y = pos.y;
  });

  window.addEventListener("mouseup", () => {
    pointer.active = false;
  });

  canvas.addEventListener("contextmenu", (event) => {
    event.preventDefault();
  });

  startBtn.addEventListener("click", () => {
    startBtn.blur();
    resetGame();
  });

  function setTemperature(value) {
    const clamped = Math.max(-20, Math.min(100, Math.round(value)));
    state.autoTemp = false;
    autoTempBtn.classList.remove("active");
    state.targetTemp = clamped;
    tempSlider.value = String(clamped);
    tempValueEl.textContent = `${clamped}°C`;
  }

  function adjustTemperature(delta) {
    setTemperature(state.targetTemp + delta);
  }

  tempSlider.addEventListener("input", () => {
    setTemperature(Number(tempSlider.value));
  });

  tempDownBtn.addEventListener("click", () => {
    tempDownBtn.blur();
    adjustTemperature(-5);
  });
  tempUpBtn.addEventListener("click", () => {
    tempUpBtn.blur();
    adjustTemperature(5);
  });

  autoTempBtn.addEventListener("click", () => {
    autoTempBtn.blur();
    state.autoTemp = !state.autoTemp;
    autoTempBtn.classList.toggle("active", state.autoTemp);
  });

  muteBtn.addEventListener("click", () => {
    muteBtn.blur();
    ensureAudio();
    audio.muted = !audio.muted;
    if (audio.masterGain) {
      audio.masterGain.gain.value = audio.muted ? 0 : 0.35;
    }
    muteBtn.textContent = audio.muted ? "🔇 Muted" : "🔊 Sound";
  });

  requestAnimationFrame(loop);
})();
