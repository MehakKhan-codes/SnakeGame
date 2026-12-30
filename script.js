(() => {
  const GRID = 20;
  const STORAGE_KEY = "snake_arcade_best_v1";

  const SPEED_PRESETS = {
    slow: { baseMs: 165, minMs: 90, stepMs: 6 },
    normal: { baseMs: 120, minMs: 62, stepMs: 5 },
    fast: { baseMs: 85, minMs: 48, stepMs: 4 },
  };

  const DIRS = {
    up: { x: 0, y: -1 },
    down: { x: 0, y: 1 },
    left: { x: -1, y: 0 },
    right: { x: 1, y: 0 },
  };

  // DOM elements
  const canvas = document.getElementById("game-canvas");
  const ctx = canvas.getContext("2d");
  const boardShell = document.getElementById("board-shell");
  const boardWrap = boardShell.querySelector(".board-wrap");

  const scoreEl = document.getElementById("score");
  const bestScoreEl = document.getElementById("best-score");
  const levelEl = document.getElementById("level");
  const finalScoreEl = document.getElementById("final-score");
  const finalBestEl = document.getElementById("final-best");
  const newBestBadge = document.getElementById("new-best-badge");
  const gameoverReasonEl = document.getElementById("gameover-reason");

  const startOverlay = document.getElementById("start-overlay");
  const pauseOverlay = document.getElementById("pause-overlay");
  const gameoverOverlay = document.getElementById("gameover-overlay");

  const bonusBar = document.querySelector(".bonus-bar");
  const bonusBarFill = document.getElementById("bonus-bar-fill");

  const startBtn = document.getElementById("start-btn");
  const resumeBtn = document.getElementById("resume-btn");
  const pauseRestartBtn = document.getElementById("pause-restart-btn");
  const restartBtn = document.getElementById("restart-btn");
  const menuBtn = document.getElementById("menu-btn");
  const pauseBtn = document.getElementById("pause-btn");
  const pauseIcon = document.getElementById("pause-icon");
  const playIcon = document.getElementById("play-icon");
  const soundBtn = document.getElementById("sound-btn");
  const soundOnIcon = document.getElementById("sound-on-icon");
  const soundOffIcon = document.getElementById("sound-off-icon");

  // State
  let mode = "menu"; // "menu" | "playing" | "paused" | "gameover"
  let speedPreset = "normal";
  let borderMode = "walls"; // "walls" | "wrap"
  let soundEnabled = true;
  let bestScore = loadBestScore();

  let snake = [];
  let prevSnake = [];
  let dir = DIRS.right;
  let inputQueue = [];
  let food = null;
  let bonusFood = null; // { x, y, remainingMs, maxMs }
  let foodsEaten = 0;
  let score = 0;
  let beatBestThisRun = false;
  let level = 1;
  let particles = [];
  let floatingTexts = [];

  let tickAccum = 0;
  let lastFrame = 0;
  let animTime = 0;
  let boardPx = 600;
  let cellPx = boardPx / GRID;
  let audioCtx = null;

  // Helpers
  function loadBestScore() {
    try {
      const val = Number(localStorage.getItem(STORAGE_KEY));
      return Number.isFinite(val) && val > 0 ? Math.floor(val) : 0;
    } catch {
      return 0;
    }
  }

  function saveBestScore(value) {
    try {
      localStorage.setItem(STORAGE_KEY, String(value));
    } catch {
      // Ignore storage errors (private mode, etc.)
    }
  }

  function ensureAudio() {
    if (!audioCtx) {
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (AudioCtor) audioCtx = new AudioCtor();
    }
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
  }

  function playTone(freqStart, freqEnd, duration, type = "sine", volume = 0.08) {
    if (!soundEnabled || !audioCtx) return;
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);
    }
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  function playEatSound(isBonus) {
    if (isBonus) {
      playTone(520, 880, 0.12, "triangle", 0.1);
      setTimeout(() => playTone(780, 1180, 0.16, "triangle", 0.09), 65);
    } else {
      playTone(380, 620, 0.09, "sine", 0.08);
    }
  }

  function playGameOverSound() {
    playTone(220, 95, 0.28, "sawtooth", 0.07);
    setTimeout(() => playTone(140, 65, 0.3, "triangle", 0.08), 110);
  }

  function playClickSound() {
    playTone(440, 520, 0.045, "sine", 0.04);
  }

  function getTickMs() {
    const preset = SPEED_PRESETS[speedPreset];
    return Math.max(preset.minMs, preset.baseMs - (level - 1) * preset.stepMs);
  }

  function resizeCanvas() {
    const rect = boardWrap.getBoundingClientRect();
    const size = Math.max(200, Math.round(rect.width));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    boardPx = size;
    cellPx = boardPx / GRID;
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function updateHud(bump = false) {
    scoreEl.textContent = String(score);
    bestScoreEl.textContent = String(bestScore);
    levelEl.textContent = String(level);
    if (bump) {
      scoreEl.classList.remove("bump");
      void scoreEl.offsetWidth;
      scoreEl.classList.add("bump");
      setTimeout(() => scoreEl.classList.remove("bump"), 160);
    }
  }

  function syncPauseButton() {
    const active = mode === "playing" || mode === "paused";
    pauseBtn.disabled = !active;
    const isPaused = mode === "paused";
    pauseIcon.classList.toggle("hidden", isPaused);
    playIcon.classList.toggle("hidden", !isPaused);
    pauseBtn.setAttribute("aria-label", isPaused ? "Resume game" : "Pause game");
  }

  function setOverlays(target) {
    startOverlay.classList.toggle("hidden", target !== "menu");
    pauseOverlay.classList.toggle("hidden", target !== "paused");
    gameoverOverlay.classList.toggle("hidden", target !== "gameover");
  }

  function isCellOccupied(x, y) {
    if (snake.some((s) => s.x === x && s.y === y)) return true;
    if (food && food.x === x && food.y === y) return true;
    if (bonusFood && bonusFood.x === x && bonusFood.y === y) return true;
    return false;
  }

  function pickEmptyCell() {
    const empty = [];
    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        if (!isCellOccupied(x, y)) empty.push({ x, y });
      }
    }
    if (empty.length === 0) return null;
    return empty[Math.floor(Math.random() * empty.length)];
  }

  function spawnFood() {
    food = pickEmptyCell();
  }

  function spawnBonusFood() {
    const cell = pickEmptyCell();
    if (!cell) return;
    const maxMs = 6500;
    bonusFood = { x: cell.x, y: cell.y, remainingMs: maxMs, maxMs };
  }

  function spawnParticles(gridX, gridY, color, count = 14) {
    const cx = (gridX + 0.5) * cellPx;
    const cy = (gridY + 0.5) * cellPx;
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const speed = (65 + Math.random() * 115) * (boardPx / 560);
      particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 0.35 + Math.random() * 0.25,
        maxLife: 0.55,
        size: 2.2 + Math.random() * 2.8,
        color,
      });
    }
  }

  function spawnFloatingText(gridX, gridY, text, color) {
    floatingTexts.push({
      x: (gridX + 0.5) * cellPx,
      y: (gridY + 0.3) * cellPx,
      text,
      color,
      life: 0.7,
      maxLife: 0.7,
    });
  }

  function resetGameState() {
    const midY = Math.floor(GRID / 2);
    const startX = Math.floor(GRID / 2);
    snake = [
      { x: startX, y: midY },
      { x: startX - 1, y: midY },
      { x: startX - 2, y: midY },
    ];
    prevSnake = snake.map((s) => ({ ...s }));
    dir = DIRS.right;
    inputQueue = [];
    food = null;
    bonusFood = null;
    foodsEaten = 0;
    score = 0;
    beatBestThisRun = false;
    level = 1;
    particles = [];
    floatingTexts = [];
    tickAccum = 0;
    spawnFood();
    updateHud(false);
    updateBonusBar();
    boardWrap.classList.toggle("wrap-mode", borderMode === "wrap");
  }

  function startGame() {
    ensureAudio();
    playClickSound();
    resetGameState();
    mode = "playing";
    setOverlays(null);
    syncPauseButton();
  }

  function togglePause() {
    if (mode === "playing") {
      mode = "paused";
      setOverlays("paused");
      syncPauseButton();
      playClickSound();
    } else if (mode === "paused") {
      mode = "playing";
      setOverlays(null);
      syncPauseButton();
      playClickSound();
    }
  }

  function returnToMenu() {
    mode = "menu";
    resetGameState();
    setOverlays("menu");
    syncPauseButton();
  }

  function triggerGameOver(reasonText) {
    mode = "gameover";
    const isWin = reasonText === "BOARD CLEARED!";
    if (!isWin) playGameOverSound();
    else playEatSound(true);

    if (score > bestScore) {
      bestScore = score;
      saveBestScore(bestScore);
      beatBestThisRun = true;
    }

    updateHud(false);
    finalScoreEl.textContent = String(score);
    finalBestEl.textContent = String(bestScore);
    newBestBadge.classList.toggle("hidden", !beatBestThisRun);
    gameoverReasonEl.textContent = reasonText;
    gameoverReasonEl.classList.toggle("danger", !isWin);
    gameoverOverlay.querySelector("h2").textContent = isWin ? "You Win!" : "Game Over";

    boardShell.classList.remove("shake");
    void boardShell.offsetWidth;
    boardShell.classList.add("shake");

    bonusBar.classList.remove("visible");
    setOverlays("gameover");
    syncPauseButton();
  }

  function queueDirection(nextDir) {
    if (mode !== "playing") return;
    const reference = inputQueue.length > 0 ? inputQueue[inputQueue.length - 1] : dir;
    const isSame = nextDir.x === reference.x && nextDir.y === reference.y;
    const isOpposite = nextDir.x === -reference.x && nextDir.y === -reference.y;
    if (isSame || isOpposite) return;
    if (inputQueue.length < 3) {
      inputQueue.push(nextDir);
    }
  }

  function updateBonusBar() {
    if (!bonusFood || mode !== "playing") {
      bonusBar.classList.remove("visible");
      return;
    }
    bonusBar.classList.add("visible");
    const ratio = Math.max(0, bonusFood.remainingMs / bonusFood.maxMs);
    bonusBarFill.style.transform = `scaleX(${ratio})`;
  }

  function stepSimulation() {
    prevSnake = snake.map((s) => ({ ...s }));

    if (inputQueue.length > 0) {
      dir = inputQueue.shift();
    }

    let nextX = snake[0].x + dir.x;
    let nextY = snake[0].y + dir.y;

    if (borderMode === "wrap") {
      nextX = (nextX + GRID) % GRID;
      nextY = (nextY + GRID) % GRID;
    } else if (nextX < 0 || nextX >= GRID || nextY < 0 || nextY >= GRID) {
      triggerGameOver("WALL COLLISION");
      return;
    }

    const willEatFood = food && nextX === food.x && nextY === food.y;
    const willEatBonus = bonusFood && nextX === bonusFood.x && nextY === bonusFood.y;
    const grows = willEatFood || willEatBonus;

    // Tail moves away on non-growing ticks, so moving into current tail cell is safe
    const collisionBody = grows ? snake : snake.slice(0, -1);
    if (collisionBody.some((s) => s.x === nextX && s.y === nextY)) {
      triggerGameOver("SELF COLLISION");
      return;
    }

    snake.unshift({ x: nextX, y: nextY });

    if (willEatFood) {
      foodsEaten += 1;
      const points = 10 + (level - 1) * 2;
      score += points;
      level = 1 + Math.floor(foodsEaten / 5);
      if (score > bestScore) {
        bestScore = score;
        beatBestThisRun = true;
        saveBestScore(bestScore);
      }
      playEatSound(false);
      spawnParticles(food.x, food.y, "#fb7185", 14);
      spawnFloatingText(food.x, food.y, `+${points}`, "#f1f5f9");
      updateHud(true);

      // Spawn a fresh bonus apple every 5 regular apples if none exists
      if (!bonusFood && foodsEaten % 5 === 0) {
        spawnBonusFood();
      }
      spawnFood();
      if (!food) {
        triggerGameOver("BOARD CLEARED!");
        return;
      }
      prevSnake.push({ ...snake[snake.length - 1] });
    } else if (willEatBonus) {
      const bonusPoints = 30 + Math.round((bonusFood.remainingMs / bonusFood.maxMs) * 30);
      score += bonusPoints;
      if (score > bestScore) {
        bestScore = score;
        beatBestThisRun = true;
        saveBestScore(bestScore);
      }
      playEatSound(true);
      spawnParticles(bonusFood.x, bonusFood.y, "#fbbf24", 20);
      spawnFloatingText(bonusFood.x, bonusFood.y, `+${bonusPoints}`, "#fde047");
      bonusFood = null;
      updateBonusBar();
      updateHud(true);
      prevSnake.push({ ...snake[snake.length - 1] });
    } else {
      snake.pop();
    }
  }

  function updateEffects(dtSec) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dtSec;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dtSec;
      p.y += p.vy * dtSec;
      p.vx *= 0.94;
      p.vy *= 0.94;
    }

    for (let i = floatingTexts.length - 1; i >= 0; i--) {
      const t = floatingTexts[i];
      t.life -= dtSec;
      if (t.life <= 0) {
        floatingTexts.splice(i, 1);
        continue;
      }
      t.y -= 36 * dtSec;
    }
  }

  function drawBackground() {
    ctx.fillStyle = "#0a101d";
    ctx.fillRect(0, 0, boardPx, boardPx);

    // Subtle checkerboard cells for crisp spatial reading
    ctx.fillStyle = "rgba(30, 41, 59, 0.24)";
    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        if ((x + y) % 2 === 0) {
          ctx.fillRect(x * cellPx, y * cellPx, cellPx, cellPx);
        }
      }
    }
  }

  function drawApple(gridX, gridY, isBonus) {
    const cx = (gridX + 0.5) * cellPx;
    const cy = (gridY + 0.5) * cellPx;
    const pulse = 1 + Math.sin(animTime * (isBonus ? 9 : 4.8)) * (isBonus ? 0.13 : 0.08);
    const radius = cellPx * (isBonus ? 0.37 : 0.33) * pulse;

    ctx.save();
    ctx.shadowColor = isBonus ? "rgba(251, 191, 36, 0.78)" : "rgba(251, 113, 133, 0.72)";
    ctx.shadowBlur = cellPx * 0.55;

    const grad = ctx.createRadialGradient(
      cx - radius * 0.3,
      cy - radius * 0.3,
      radius * 0.15,
      cx,
      cy,
      radius
    );
    if (isBonus) {
      grad.addColorStop(0, "#fef08a");
      grad.addColorStop(0.55, "#fbbf24");
      grad.addColorStop(1, "#d97706");
    } else {
      grad.addColorStop(0, "#fda4af");
      grad.addColorStop(0.5, "#fb7185");
      grad.addColorStop(1, "#e11d48");
    }

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();

    // Specular shine
    ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(255, 255, 255, 0.45)";
    ctx.beginPath();
    ctx.arc(cx - radius * 0.3, cy - radius * 0.28, radius * 0.22, 0, Math.PI * 2);
    ctx.fill();

    // Little leaf
    ctx.fillStyle = "#4ade80";
    ctx.beginPath();
    ctx.ellipse(cx + radius * 0.25, cy - radius * 0.92, radius * 0.28, radius * 0.14, -0.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function lerpCoord(from, to, t) {
    if (Math.abs(to - from) > 1) return to; // Avoid streaking across board on wrap
    return from + (to - from) * t;
  }

  function drawSnake(alpha) {
    const len = snake.length;
    if (len === 0) return;

    const t = mode === "playing" ? Math.min(1, Math.max(0, alpha)) : 1;

    const centers = snake.map((seg, i) => {
      const prev = prevSnake[i] || seg;
      return {
        x: (lerpCoord(prev.x, seg.x, t) + 0.5) * cellPx,
        y: (lerpCoord(prev.y, seg.y, t) + 0.5) * cellPx,
      };
    });

    // Draw connecting capsule segments from tail to head
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    for (let i = len - 1; i >= 1; i--) {
      const a = centers[i];
      const b = centers[i - 1];
      const progress = 1 - i / Math.max(1, len);
      const width = cellPx * (0.58 + progress * 0.24);
      const hue = 152 + (1 - progress) * 20;
      const lightness = 42 + progress * 14;

      if (Math.hypot(a.x - b.x, a.y - b.y) > cellPx * 1.6) {
        // Wrapped across edge: draw rounded dot without connecting line
        ctx.fillStyle = `hsl(${hue}, 74%, ${lightness}%)`;
        ctx.beginPath();
        ctx.arc(a.x, a.y, width * 0.5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.strokeStyle = `hsl(${hue}, 74%, ${lightness}%)`;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }

    // Head with soft glow
    const head = centers[0];
    const headRadius = cellPx * 0.44;
    ctx.shadowColor = "rgba(52, 211, 153, 0.55)";
    ctx.shadowBlur = cellPx * 0.42;
    ctx.fillStyle = mode === "gameover" ? "#fb7185" : "#34d399";
    ctx.beginPath();
    ctx.arc(head.x, head.y, headRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    // Eyes oriented toward travel direction
    const ex = dir.x;
    const ey = dir.y;
    const px = -ey;
    const py = ex;
    const eyeOffsetFwd = headRadius * 0.34;
    const eyeOffsetSide = headRadius * 0.4;
    const eyeRadius = Math.max(2, cellPx * 0.095);
    const pupilRadius = eyeRadius * 0.52;

    for (const sign of [-1, 1]) {
      const ox = head.x + ex * eyeOffsetFwd + px * eyeOffsetSide * sign;
      const oy = head.y + ey * eyeOffsetFwd + py * eyeOffsetSide * sign;
      ctx.fillStyle = "#f8fafc";
      ctx.beginPath();
      ctx.arc(ox, oy, eyeRadius, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#0f172a";
      ctx.beginPath();
      ctx.arc(ox + ex * pupilRadius * 0.45, oy + ey * pupilRadius * 0.45, pupilRadius, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  function drawParticles() {
    for (const p of particles) {
      const alpha = Math.max(0, p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.5 + 0.5 * alpha), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    for (const t of floatingTexts) {
      const alpha = Math.max(0, t.life / t.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = `800 ${Math.round(cellPx * 0.55)}px ui-sans-serif, system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, t.x, t.y);
      ctx.restore();
    }
  }

  function render() {
    const tickMs = getTickMs();
    const alpha = tickAccum / tickMs;

    drawBackground();
    if (food) drawApple(food.x, food.y, false);
    if (bonusFood) drawApple(bonusFood.x, bonusFood.y, true);
    drawSnake(alpha);
    drawParticles();
  }

  function loop(now) {
    if (!lastFrame) lastFrame = now;
    const dtMs = Math.min(50, now - lastFrame);
    lastFrame = now;
    animTime += dtMs / 1000;

    if (mode === "playing") {
      tickAccum += dtMs;
      const tickMs = getTickMs();
      while (tickAccum >= tickMs && mode === "playing") {
        tickAccum -= tickMs;
        stepSimulation();
      }

      if (bonusFood) {
        bonusFood.remainingMs -= dtMs;
        if (bonusFood.remainingMs <= 0) {
          bonusFood = null;
        }
        updateBonusBar();
      }
    }

    updateEffects(dtMs / 1000);
    render();
    requestAnimationFrame(loop);
  }

  // Event handlers
  window.addEventListener("keydown", (e) => {
    const key = e.key.toLowerCase();

    if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(key)) {
      e.preventDefault();
    }

    if (key === "m") {
      toggleSound();
      return;
    }

    if (key === " " || key === "p") {
      if (mode === "playing" || mode === "paused") {
        togglePause();
      } else if (mode === "gameover" && key === " ") {
        startGame();
      } else if (mode === "menu" && key === " ") {
        startGame();
      }
      return;
    }

    if (key === "enter") {
      if (mode === "menu" || mode === "gameover") {
        startGame();
      } else if (mode === "paused") {
        togglePause();
      }
      return;
    }

    const keyDirMap = {
      arrowup: DIRS.up,
      w: DIRS.up,
      arrowdown: DIRS.down,
      s: DIRS.down,
      arrowleft: DIRS.left,
      a: DIRS.left,
      arrowright: DIRS.right,
      d: DIRS.right,
    };

    if (keyDirMap[key]) {
      queueDirection(keyDirMap[key]);
    }
  });

  // Touch swipe controls on the board
  let touchStartX = 0;
  let touchStartY = 0;
  boardWrap.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 1) return;
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    },
    { passive: true }
  );

  boardWrap.addEventListener(
    "touchmove",
    (e) => {
      if (mode === "playing") e.preventDefault();
    },
    { passive: false }
  );

  boardWrap.addEventListener(
    "touchend",
    (e) => {
      if (mode !== "playing" || e.changedTouches.length !== 1) return;
      const dx = e.changedTouches[0].clientX - touchStartX;
      const dy = e.changedTouches[0].clientY - touchStartY;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 22) return;
      if (Math.abs(dx) > Math.abs(dy)) {
        queueDirection(dx > 0 ? DIRS.right : DIRS.left);
      } else {
        queueDirection(dy > 0 ? DIRS.down : DIRS.up);
      }
    },
    { passive: true }
  );

  // On-screen D-pad
  document.querySelectorAll(".dpad-btn").forEach((btn) => {
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const d = btn.dataset.dir;
      if (DIRS[d]) queueDirection(DIRS[d]);
    });
  });

  // Settings segmented controls
  document.querySelectorAll("[data-speed]").forEach((btn) => {
    btn.addEventListener("click", () => {
      speedPreset = btn.dataset.speed;
      document.querySelectorAll("[data-speed]").forEach((b) => b.classList.toggle("active", b === btn));
    });
  });

  document.querySelectorAll("[data-border]").forEach((btn) => {
    btn.addEventListener("click", () => {
      borderMode = btn.dataset.border;
      document.querySelectorAll("[data-border]").forEach((b) => b.classList.toggle("active", b === btn));
      boardWrap.classList.toggle("wrap-mode", borderMode === "wrap");
    });
  });

  function toggleSound() {
    soundEnabled = !soundEnabled;
    soundOnIcon.classList.toggle("hidden", !soundEnabled);
    soundOffIcon.classList.toggle("hidden", soundEnabled);
    soundBtn.setAttribute("aria-pressed", String(soundEnabled));
    if (soundEnabled) {
      ensureAudio();
      playClickSound();
    }
  }

  startBtn.addEventListener("click", startGame);
  restartBtn.addEventListener("click", startGame);
  pauseRestartBtn.addEventListener("click", startGame);
  resumeBtn.addEventListener("click", togglePause);
  pauseBtn.addEventListener("click", togglePause);
  menuBtn.addEventListener("click", returnToMenu);
  soundBtn.addEventListener("click", toggleSound);

  window.addEventListener("resize", resizeCanvas);

  // Initialize
  resizeCanvas();
  resetGameState();
  syncPauseButton();
  requestAnimationFrame(loop);
})();
