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

  const WIDTH = canvas.width;
  const HEIGHT = canvas.height;

  const COLORS = {
    coral: "#ff6b57",
    brass: "#e0b354",
    hazard: "#7a95a8",
  };

  const keys = new Set();
  const state = {
    mode: "menu", // "menu" | "playing" | "gameover"
    score: 0,
    bestScore: Number(localStorage.getItem("coralBimetallicBest") || 0),
    elapsed: 0,
    spawnTimer: 0,
    lastTime: 0,
    player: createPlayer(),
    entities: [],
  };

  bestScoreEl.textContent = String(state.bestScore);

  function createPlayer() {
    return {
      x: WIDTH * 0.5,
      y: HEIGHT * 0.5,
      radius: 18,
      speed: 320,
      alloy: "coral", // "coral" | "brass"
    };
  }

  function toggleAlloy() {
    state.player.alloy = state.player.alloy === "coral" ? "brass" : "coral";
    alloyStateEl.textContent = state.player.alloy === "coral" ? "Coral" : "Brass";
  }

  function resetGame() {
    state.mode = "playing";
    state.score = 0;
    state.elapsed = 0;
    state.spawnTimer = 0;
    state.player = createPlayer();
    state.entities = [];
    scoreEl.textContent = "0";
    alloyStateEl.textContent = "Coral";
    overlay.classList.add("hidden");
  }

  function endGame() {
    state.mode = "gameover";
    if (state.score > state.bestScore) {
      state.bestScore = state.score;
      localStorage.setItem("coralBimetallicBest", String(state.bestScore));
      bestScoreEl.textContent = String(state.bestScore);
    }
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

  function update(dt) {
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

    if (dx !== 0 || dy !== 0) {
      const len = Math.hypot(dx, dy);
      p.x += (dx / len) * p.speed * dt;
      p.y += (dy / len) * p.speed * dt;
    }

    p.x = Math.max(p.radius, Math.min(WIDTH - p.radius, p.x));
    p.y = Math.max(p.radius, Math.min(HEIGHT - p.radius, p.y));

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
          state.entities.splice(i, 1);
        } else {
          endGame();
          return;
        }
      }
    }
  }

  function drawBackground() {
    const grad = ctx.createRadialGradient(
      WIDTH * 0.5,
      HEIGHT * 0.5,
      40,
      WIDTH * 0.5,
      HEIGHT * 0.5,
      WIDTH * 0.65
    );
    grad.addColorStop(0, "#102838");
    grad.addColorStop(1, "#08121a");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    ctx.strokeStyle = "rgba(224, 179, 84, 0.08)";
    ctx.lineWidth = 1;
    const step = 48;
    for (let x = step; x < WIDTH; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, HEIGHT);
      ctx.stroke();
    }
    for (let y = step; y < HEIGHT; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(WIDTH, y);
      ctx.stroke();
    }
  }

  function drawPlayer() {
    const p = state.player;
    const primary = COLORS[p.alloy];
    const secondary = p.alloy === "coral" ? COLORS.brass : COLORS.coral;

    ctx.save();
    ctx.translate(p.x, p.y);

    // Outer bimetallic ring
    ctx.beginPath();
    ctx.arc(0, 0, p.radius + 4, 0, Math.PI * 2);
    ctx.strokeStyle = secondary;
    ctx.lineWidth = 3;
    ctx.stroke();

    // Inner core
    ctx.beginPath();
    ctx.arc(0, 0, p.radius, 0, Math.PI * 2);
    ctx.fillStyle = primary;
    ctx.fill();

    ctx.restore();
  }

  function drawEntities() {
    for (const e of state.entities) {
      ctx.save();
      ctx.translate(e.x, e.y);

      if (e.kind === "hazard") {
        ctx.fillStyle = COLORS.hazard;
        ctx.beginPath();
        ctx.moveTo(0, -e.radius);
        ctx.lineTo(e.radius, 0);
        ctx.lineTo(0, e.radius);
        ctx.lineTo(-e.radius, 0);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillStyle = COLORS[e.kind];
        ctx.beginPath();
        ctx.arc(0, 0, e.radius, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }
  }

  function render() {
    drawBackground();
    drawEntities();
    drawPlayer();
  }

  function loop(timestamp) {
    if (!state.lastTime) state.lastTime = timestamp;
    const dt = Math.min(0.05, (timestamp - state.lastTime) / 1000);
    state.lastTime = timestamp;

    update(dt);
    render();
    requestAnimationFrame(loop);
  }

  window.addEventListener("keydown", (event) => {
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

  startBtn.addEventListener("click", resetGame);

  requestAnimationFrame(loop);
})();
