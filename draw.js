if (!window.penInjected) {
  window.penInjected = true;

  // ----------------------- Canvas Setup -----------------------
  const canvas = document.createElement("canvas");
  canvas.id = "glowCanvas";
  Object.assign(canvas.style, {
    position: "fixed",
    top: 0,
    left: 0,
    width: "100vw",
    height: "100vh",
    zIndex: 999998,
    pointerEvents: "auto", // Important: allow mouse input
  });
  document.body.appendChild(canvas);

  const ctx = canvas.getContext("2d");
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;

  const HOLD_MS = 3000; // visible time before fading starts
  const FADE_MS = 1000; // fade-out duration
  const SEGMENT_GAP_MS = 300; // pause that starts a new laser segment

  let mode = "laser"; // laser | pen | line | rect | ellipse | text
  let permanent = false; // applies to pen / shapes / text
  let drawing = false;
  let startPt = null;
  let currentPath = [];
  const items = []; // pen strokes, shapes, texts
  let laserSegments = []; // hover history
  let laserLastActivity = 0;
  let lastMoveTime = 0;
  let textInput = null;

  let penWidth = 4;
  let penColor = [255, 0, 0]; // Default red

  // Opacity for something last "active" at time t: full for HOLD_MS, then linear fade.
  function fadeOpacity(t, now) {
    const idle = now - t;
    if (idle <= HOLD_MS) return 1;
    return Math.max(0, 1 - (idle - HOLD_MS) / FADE_MS);
  }

  function shapePath(type, p0, p1) {
    const pts = [];
    const lerp = (a, b, n) => {
      for (let i = 0; i <= n; i++) {
        pts.push({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n });
      }
    };
    if (type === "line") {
      lerp(p0, p1, 20);
    } else if (type === "rect") {
      const c = [p0, { x: p1.x, y: p0.y }, p1, { x: p0.x, y: p1.y }, p0];
      for (let i = 0; i < 4; i++) lerp(c[i], c[i + 1], 12);
    } else if (type === "ellipse") {
      const cx = (p0.x + p1.x) / 2, cy = (p0.y + p1.y) / 2;
      const rx = Math.abs(p1.x - p0.x) / 2, ry = Math.abs(p1.y - p0.y) / 2;
      for (let i = 0; i <= 72; i++) {
        const t = (i / 72) * Math.PI * 2;
        pts.push({ x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) });
      }
    }
    return pts;
  }

  function currentShapePath() {
    if (!drawing) return [];
    if (mode === "pen") return currentPath;
    if (["line", "rect", "ellipse"].includes(mode) && startPt && currentPath.length) {
      return shapePath(mode, startPt, currentPath[currentPath.length - 1]);
    }
    return [];
  }

  function commitItem(item) {
    item.permanent = permanent;
    item.timestamp = Date.now();
    item.color = [...penColor];
    item.width = penWidth;
    items.push(item);
  }

  const onMouseDown = (e) => {
    if (mode === "laser") return;
    if (mode === "text") {
      // Stop the canvas mousedown from stealing focus back from the new input.
      e.preventDefault();
      startTextInput(e.clientX, e.clientY);
      return;
    }
    drawing = true;
    startPt = { x: e.clientX, y: e.clientY };
    currentPath = [startPt];
  };

  const onMouseMove = (e) => {
    const pt = { x: e.clientX, y: e.clientY };
    if (mode === "laser") {
      // Hover history: record without needing a click.
      const now = Date.now();
      if (!laserSegments.length || now - lastMoveTime > SEGMENT_GAP_MS) {
        laserSegments.push({ path: [pt], color: [...penColor], width: penWidth });
      } else {
        laserSegments[laserSegments.length - 1].path.push(pt);
      }
      lastMoveTime = now;
      laserLastActivity = now; // moving again (even mid-fade) restores full opacity
      return;
    }
    if (!drawing) return;
    currentPath.push(pt);
  };

  const onMouseUp = () => {
    if (!drawing) return;
    drawing = false;
    if (mode === "pen") {
      if (currentPath.length > 0) commitItem({ type: "path", path: [...currentPath] });
    } else if (currentPath.length > 1) {
      const path = shapePath(mode, startPt, currentPath[currentPath.length - 1]);
      if (path.length) commitItem({ type: "path", path });
    }
    currentPath = [];
    startPt = null;
  };

  function startTextInput(x, y) {
    if (textInput) finishTextInput();
    const input = document.createElement("input");
    input.type = "text";
    Object.assign(input.style, {
      position: "fixed",
      left: x + "px",
      top: y - 14 + "px",
      zIndex: 1000000,
      font: "bold 28px sans-serif",
      color: `rgb(${penColor.join(",")})`,
      background: "rgba(0,0,0,0.25)",
      border: "1px dashed #fff",
      outline: "none",
      padding: "2px 4px",
      minWidth: "120px",
    });
    input.addEventListener("keydown", (ev) => {
      ev.stopPropagation();
      if (ev.key === "Enter") finishTextInput();
      else if (ev.key === "Escape") {
        input.value = "";
        finishTextInput();
      }
    });
    input.addEventListener("keyup", (ev) => ev.stopPropagation());
    input.addEventListener("blur", () => finishTextInput());
    document.body.appendChild(input);
    input.dataset.x = x;
    input.dataset.y = y;
    textInput = input;
    input.focus();
  }

  function finishTextInput() {
    const input = textInput;
    if (!input) return;
    textInput = null;
    const text = input.value.trim();
    const x = parseFloat(input.dataset.x);
    const y = parseFloat(input.dataset.y);
    input.remove();
    if (text) commitItem({ type: "text", text, x, y });
  }

  canvas.addEventListener("mousedown", onMouseDown);
  canvas.addEventListener("mousemove", onMouseMove);
  window.addEventListener("mouseup", onMouseUp);

  function drawGlowText(text, x, y, opacity, color, width) {
    const [r, g, b] = color;
    const size = 16 + width * 3;
    ctx.save();
    ctx.font = `bold ${size}px sans-serif`;
    ctx.textBaseline = "middle";
    ctx.shadowColor = `rgba(${r},${g},${b},${opacity})`;
    ctx.shadowBlur = 20;
    ctx.fillStyle = `rgba(${r},${g},${b},${opacity})`;
    ctx.fillText(text, x, y);
    ctx.shadowBlur = 0;
    ctx.fillStyle = `rgba(255,255,255,${opacity * 0.9})`;
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  function drawLayeredStroke(path, opacity, color, width) {
    const [r, g, b] = color;
    const glowLayers = [
      { width: width + 5, blur: 40 },
      { width: width + 8, blur: 20 },
      { width: width + 8, blur: 80 },
      { width: width + 8, blur: 40 },
    ];

    for (const layer of glowLayers) {
      ctx.save();
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.strokeStyle = `rgba(${r},${g},${b},${opacity})`;
      ctx.lineWidth = layer.width;
      ctx.shadowColor = `rgba(${r},${g},${b},${opacity})`;
      ctx.shadowBlur = layer.blur;

      ctx.beginPath();
      if (path.length < 3) {
        ctx.moveTo(path[0].x, path[0].y);
        ctx.lineTo(path[1]?.x || path[0].x + 0.1, path[1]?.y || path[0].y + 0.1);
      } else {
        ctx.moveTo(path[0].x, path[0].y);
        for (let i = 1; i < path.length - 2; i++) {
          const xc = (path[i].x + path[i + 1].x) / 2;
          const yc = (path[i].y + path[i + 1].y) / 2;
          ctx.quadraticCurveTo(path[i].x, path[i].y, xc, yc);
        }
        const n = path.length;
        ctx.quadraticCurveTo(path[n - 2].x, path[n - 2].y, path[n - 1].x, path[n - 1].y);
      }
      ctx.stroke();
      ctx.restore();
    }

    // White core
    ctx.save();
ctx.lineJoin = "round";
ctx.lineCap = "round";
ctx.strokeStyle = `rgba(255,255,255,${opacity})`;
ctx.lineWidth = width;
ctx.globalAlpha = opacity; // subtle smoothing
ctx.beginPath();

if (path.length < 3) {
  // fallback: draw minimal line if not enough points
  ctx.moveTo(path[0].x, path[0].y);
  ctx.lineTo(path[1]?.x || path[0].x + 0.1, path[1]?.y || path[0].y + 0.1);
} else {
  let prevMid = {
    x: (path[0].x + path[1].x) / 2,
    y: (path[0].y + path[1].y) / 2,
  };

  ctx.moveTo(prevMid.x, prevMid.y);

  for (let i = 1; i < path.length - 1; i++) {
    const mid = {
      x: (path[i].x + path[i + 1].x) / 2,
      y: (path[i].y + path[i + 1].y) / 2,
    };

    ctx.quadraticCurveTo(path[i].x, path[i].y, mid.x, mid.y);
    prevMid = mid;
  }

  // ensure final segment is drawn
  const last = path[path.length - 1];
  ctx.lineTo(last.x, last.y);
}

ctx.stroke();
ctx.restore();

  }

  let animationFrameId;
  function render() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const now = Date.now();

    // Laser hover history: cleared only once the fade fully completes.
    if (laserSegments.length) {
      const opacity = fadeOpacity(laserLastActivity, now);
      if (opacity <= 0) {
        laserSegments = [];
      } else {
        for (const seg of laserSegments) {
          drawLayeredStroke(seg.path, opacity, seg.color, seg.width);
        }
      }
    }

    // Pen strokes, shapes and text: permanent or fading.
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i];
      const opacity = item.permanent ? 1 : fadeOpacity(item.timestamp, now);
      if (opacity <= 0) {
        items.splice(i, 1);
      }
    }
    for (const item of items) {
      const opacity = item.permanent ? 1 : fadeOpacity(item.timestamp, now);
      if (item.type === "text") {
        drawGlowText(item.text, item.x, item.y, opacity, item.color, item.width);
      } else {
        drawLayeredStroke(item.path, opacity, item.color, item.width);
      }
    }

    const live = currentShapePath();
    if (live.length > 1) {
      drawLayeredStroke(live, 1, penColor, penWidth);
    }

    animationFrameId = requestAnimationFrame(render);
  }

  render();

  // ----------------------- UI Controls -----------------------
  const panel = document.createElement("div");
  panel.innerHTML = `
    <style>
      #penPanel {
        position: fixed;
        top: 20px;
        right: 20px;
        background: rgba(30,30,30,0.9);
        color: white;
        padding: 12px 16px;
        border-radius: 12px;
        z-index: 999999;
        font-family: sans-serif;
        box-shadow: 0 0 12px rgba(0,0,0,0.3);
        user-select: none;
      }
      #penPanel input[type=range] {
        width: 100px;
      }
      #penPanel label {
        font-size: 12px;
        margin-right: 8px;
      }
      #penPanel input[type=color] {
        border: none;
        width: 30px;
        height: 30px;
        padding: 0;
        border-radius: 6px;
      }
      #penPanel button {
        background: #ff4444;
        color: white;
        border: none;
        border-radius: 6px;
        padding: 6px 12px;
        margin-top: 10px;
        margin-right: 6px;
        cursor: pointer;
      }
      #penPanel button:hover {
        background: #dd2222;
      }
      #exitBtn {
        background: #444;
      }
      #exitBtn:hover {
        background: #222;
      }
    </style>
    <div id="penPanel">
  <div>
    <label>Tool:</label>
    <select id="modeSelect">
      <option value="laser">Laser (hover)</option>
      <option value="pen">Pen</option>
      <option value="line">Line</option>
      <option value="rect">Rectangle</option>
      <option value="ellipse">Ellipse</option>
      <option value="text">Text</option>
    </select>
  </div>

  <div style="margin-top:8px;">
    <label><input type="checkbox" id="permanentToggle"> Permanent (pen/shapes/text)</label>
  </div>

  <div style="margin-top:8px;">
    <label>Width:</label>
    <input type="range" id="widthSlider" min="1" max="20" value="${penWidth}">
  </div>

  <div style="margin-top:8px;">
    <label>Color:</label>
    <input type="color" id="colorPicker" value="#ff0000">
  </div>

  <div style="margin-top:8px;">
    <button id="clearCanvas">Clear</button>
    <button id="exitBtn">Exit</button>
  </div>

  <!-- Bottom Center Tag -->
  <div
    style="
      margin-top:12px;
      text-align:center;
      font-size:12px;
      color:#666;
      font-weight:bold;
      letter-spacing:2px;
    "
  >
    © YUJIT
  </div>
</div>
  `;
  document.body.appendChild(panel);

  const widthSlider = document.getElementById("widthSlider");
  const colorPicker = document.getElementById("colorPicker");
  const clearBtn = document.getElementById("clearCanvas");
  const exitBtn = document.getElementById("exitBtn");

  document.getElementById("modeSelect").addEventListener("change", (e) => {
    finishTextInput();
    mode = e.target.value;
    drawing = false;
    currentPath = [];
    canvas.style.cursor = mode === "text" ? "text" : "crosshair";
  });
  document.getElementById("permanentToggle").addEventListener("change", (e) => {
    permanent = e.target.checked;
  });
  canvas.style.cursor = "crosshair";

  widthSlider.addEventListener("input", () => {
    penWidth = parseInt(widthSlider.value);
  });

  colorPicker.addEventListener("input", () => {
    const hex = colorPicker.value;
    penColor = [
      parseInt(hex.substr(1, 2), 16),
      parseInt(hex.substr(3, 2), 16),
      parseInt(hex.substr(5, 2), 16),
    ];
  });

  clearBtn.addEventListener("click", () => {
    items.length = 0;
    laserSegments = [];
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  });

  exitBtn.addEventListener("click", () => {
    cancelAnimationFrame(animationFrameId);
    if (textInput) { textInput.remove(); textInput = null; }
    window.removeEventListener("mouseup", onMouseUp);
    canvas.remove();
    panel.remove();
    canvas.removeEventListener("mousedown", onMouseDown);
    canvas.removeEventListener("mousemove", onMouseMove);
    window.penInjected = false;
  });
}
