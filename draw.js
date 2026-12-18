if (!window.penInjected) {
  window.penInjected = true;

  // ----------------------- Canvas Setup -----------------------
  const canvas = document.createElement("canvas");
  canvas.id = "glowCanvas";

  Object.assign(canvas.style, {
    position: "fixed",
    top: "0",
    left: "0",
    width: "100vw",
    height: "100vh",
    zIndex: "999998",
    pointerEvents: "auto",
    cursor: "default", // normal arrow for every tool
    touchAction: "none" // let stylus/touch draw instead of scrolling
  });

  document.body.appendChild(canvas);

  const ctx = canvas.getContext("2d");

  function resizeCanvas() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }

  resizeCanvas();

  // ----------------------- Configuration -----------------------
  const HOLD_MS = 2000; // fading starts 2s after the last activity
  const FADE_MS = 1000;

  // Pen feel
  const POSITION_SMOOTHING = 0.55; // 0..1, lower = smoother but more lag
  const WIDTH_SMOOTHING = 0.25; // how quickly width follows pressure/speed
  const MIN_POINT_DISTANCE = 1.5; // px between recorded points

  const GLOW_LAYERS = [
    { extra: 5, blur: 40 },
    { extra: 8, blur: 20 },
    { extra: 8, blur: 80 },
    { extra: 8, blur: 40 }
  ];

  // ----------------------- State -----------------------
  let mode = "laser";
  let permanent = false;

  let drawing = false;
  let startPt = null;
  let shapeEnd = null;
  let currentPath = [];
  let lastPointTime = 0;

  const items = [];

  let lastDrawingActivity = Date.now();
  let textInput = null;

  let penWidth = 4;
  let penColor = [255, 0, 0];

  // One live pointer for ALL tools.
  let pointer = null;

  // ----------------------- Shared Fade Logic -----------------------
  function fadeOpacity(timestamp, now) {
    if (drawing || textInput) return 1;

    const idle = now - timestamp;

    if (idle <= HOLD_MS) return 1;

    return Math.max(0, 1 - (idle - HOLD_MS) / FADE_MS);
  }

  // ----------------------- Pointer Tracking -----------------------
  function updatePointer(e) {
    pointer = {
      x: e.clientX,
      y: e.clientY,
      timestamp: Date.now()
    };
  }

  function onPointerLeave(e) {
    if (!e.relatedTarget) {
      pointer = null;
    }
  }

  // Track pointer independently of selected tool.
  window.addEventListener("pointermove", updatePointer);
  window.addEventListener("pointerout", onPointerLeave);

  // ----------------------- Pressure / Speed -----------------------
  // Returns a width multiplier (about 0.4 to 1.6).
  // Stylus: real pressure. Mouse/touch without pressure: slower = thicker.
  function hasRealPressure(e) {
    return (
      e.pointerType === "pen" ||
      (e.pointerType === "touch" && e.pressure > 0 && e.pressure !== 0.5)
    );
  }

  function targetWidthFactor(e, dist, dt) {
    if (hasRealPressure(e)) {
      return 0.3 + e.pressure * 1.3;
    }

    const speed = dist / Math.max(1, dt); // px per ms
    return Math.min(1.25, Math.max(0.45, 1.25 - speed * 0.3));
  }

  function addPenPoint(e) {
    const last = currentPath[currentPath.length - 1];
    const dist = Math.hypot(e.clientX - last.x, e.clientY - last.y);

    if (dist < MIN_POINT_DISTANCE) return;

    const now = e.timeStamp;
    const target = targetWidthFactor(e, dist, now - lastPointTime);
    lastPointTime = now;

    currentPath.push({
      x: last.x + (e.clientX - last.x) * POSITION_SMOOTHING,
      y: last.y + (e.clientY - last.y) * POSITION_SMOOTHING,
      w: last.w + (target - last.w) * WIDTH_SMOOTHING
    });
  }

  // Chaikin corner cutting: turns the point list into smooth curves.
  function smoothPath(pts, iterations = 2) {
    let out = pts;

    for (let k = 0; k < iterations && out.length > 2; k++) {
      const next = [out[0]];

      for (let i = 0; i < out.length - 1; i++) {
        const a = out[i];
        const b = out[i + 1];

        next.push({
          x: a.x * 0.75 + b.x * 0.25,
          y: a.y * 0.75 + b.y * 0.25,
          w: a.w * 0.75 + b.w * 0.25
        });
        next.push({
          x: a.x * 0.25 + b.x * 0.75,
          y: a.y * 0.25 + b.y * 0.75,
          w: a.w * 0.25 + b.w * 0.75
        });
      }

      next.push(out[out.length - 1]);
      out = next;
    }

    return out;
  }

  // ----------------------- Save Drawing -----------------------
  function commitItem(item) {
    item.permanent = permanent;
    item.timestamp = Date.now();
    item.color = [...penColor];
    item.width = penWidth;

    items.push(item);
  }

  // ----------------------- Pointer Events (drawing) -----------------------
  const onPointerDown = (e) => {
    if (e.button !== 0) return;

    updatePointer(e);

    if (mode === "laser") return;

    if (mode === "text") {
      e.preventDefault();
      startTextInput(e.clientX, e.clientY);
      return;
    }

    try {
      canvas.setPointerCapture(e.pointerId); // keep drawing if the pointer leaves the canvas
    } catch (_) {
      // Pointer no longer active; drawing still works without capture.
    }

    drawing = true;
    lastDrawingActivity = Date.now();
    lastPointTime = e.timeStamp;

    startPt = { x: e.clientX, y: e.clientY };
    shapeEnd = startPt;

    currentPath = [
      {
        x: e.clientX,
        y: e.clientY,
        w: hasRealPressure(e) ? 0.3 + e.pressure * 1.3 : 0.8
      }
    ];
  };

  // Stop the canvas mousedown from stealing focus from the text input.
  const onMouseDown = (e) => {
    if (mode === "text") e.preventDefault();
  };

  const onPointerMove = (e) => {
    if (!drawing) return;

    lastDrawingActivity = Date.now();

    if (mode === "pen") {
      // Coalesced events give every sample between frames: smoother curves.
      const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
      for (const ev of events.length ? events : [e]) {
        addPenPoint(ev);
      }
    } else {
      shapeEnd = { x: e.clientX, y: e.clientY };
    }
  };

  const onPointerUp = (e) => {
    if (!drawing) return;

    drawing = false;
    lastDrawingActivity = Date.now();

    if (pointer) {
      pointer.timestamp = Date.now();
    }

    if (mode === "pen") {
      // Finish exactly where the pointer was released.
      const last = currentPath[currentPath.length - 1];
      if (e && e.clientX !== undefined &&
          Math.hypot(e.clientX - last.x, e.clientY - last.y) > 0.5) {
        currentPath.push({ x: e.clientX, y: e.clientY, w: last.w });
      }

      commitItem({
        type: "path",
        path: smoothPath(currentPath)
      });

    } else if (
      startPt && shapeEnd &&
      Math.hypot(shapeEnd.x - startPt.x, shapeEnd.y - startPt.y) > 2
    ) {
      commitItem({
        type: "shape",
        shape: mode,
        p0: { ...startPt },
        p1: { ...shapeEnd }
      });
    }

    currentPath = [];
    startPt = null;
    shapeEnd = null;
  };

  // ----------------------- Text Tool -----------------------
  function startTextInput(x, y) {
    if (textInput) finishTextInput();

    const input = document.createElement("input");

    input.type = "text";

    Object.assign(input.style, {
      position: "fixed",
      left: x + "px",
      top: y - 14 + "px",
      zIndex: "1000000",
      font: "bold 28px sans-serif",
      color: `rgb(${penColor.join(",")})`,
      background: "rgba(0,0,0,0.25)",
      border: "1px dashed #fff",
      outline: "none",
      padding: "2px 4px",
      minWidth: "120px"
    });

    input.addEventListener("input", () => {
      lastDrawingActivity = Date.now();
    });

    input.addEventListener("keydown", (ev) => {
      ev.stopPropagation();

      if (ev.key === "Enter") {
        finishTextInput();
      } else if (ev.key === "Escape") {
        input.value = "";
        finishTextInput();
      }
    });

    input.addEventListener("keyup", (ev) => {
      ev.stopPropagation();
    });

    input.addEventListener("blur", () => {
      finishTextInput();
    });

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

    if (text) {
      lastDrawingActivity = Date.now();

      commitItem({
        type: "text",
        text,
        x,
        y
      });
    }

    if (pointer) {
      pointer.timestamp = Date.now();
    }
  }

  // ----------------------- Canvas Event Listeners -----------------------
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("mousedown", onMouseDown);
  canvas.addEventListener("pointermove", onPointerMove);

  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);
  window.addEventListener("resize", resizeCanvas);

  // ----------------------- Drawing Functions -----------------------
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

  // Builds a filled outline around the centre line whose half-width can
  // change per point, with round caps at both ends.
  function traceVariableOutline(pts, halfWidth) {
    ctx.beginPath();

    if (pts.length === 1) {
      ctx.arc(pts[0].x, pts[0].y, halfWidth(0), 0, Math.PI * 2);
      return;
    }

    const n = pts.length;
    const normals = new Array(n);
    let prev = { x: 0, y: -1 };

    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)];
      const b = pts[Math.min(n - 1, i + 1)];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);

      prev = len > 0 ? { x: -dy / len, y: dx / len } : prev;
      normals[i] = prev;
    }

    const left = (i) => ({
      x: pts[i].x + normals[i].x * halfWidth(i),
      y: pts[i].y + normals[i].y * halfWidth(i)
    });
    const right = (i) => ({
      x: pts[i].x - normals[i].x * halfWidth(i),
      y: pts[i].y - normals[i].y * halfWidth(i)
    });

    const l0 = left(0);
    ctx.moveTo(l0.x, l0.y);

    for (let i = 1; i < n; i++) {
      const p = left(i);
      ctx.lineTo(p.x, p.y);
    }

    // End cap
    const aEnd = Math.atan2(normals[n - 1].y, normals[n - 1].x);
    ctx.arc(pts[n - 1].x, pts[n - 1].y, halfWidth(n - 1), aEnd, aEnd - Math.PI, true);

    for (let i = n - 1; i >= 0; i--) {
      const p = right(i);
      ctx.lineTo(p.x, p.y);
    }

    // Start cap
    const aStart = Math.atan2(normals[0].y, normals[0].x);
    ctx.arc(pts[0].x, pts[0].y, halfWidth(0), aStart + Math.PI, aStart, true);

    ctx.closePath();
  }

  // Pen stroke: width follows pressure (or speed) at every point.
  function drawPenStroke(pts, opacity, color, width) {
    if (!pts || pts.length === 0) return;

    const [r, g, b] = color;

    for (const layer of GLOW_LAYERS) {
      ctx.save();

      ctx.fillStyle = `rgba(${r},${g},${b},${opacity})`;
      ctx.shadowColor = `rgba(${r},${g},${b},${opacity})`;
      ctx.shadowBlur = layer.blur;

      traceVariableOutline(pts, (i) => (width * pts[i].w + layer.extra) / 2);
      ctx.fill();

      ctx.restore();
    }

    // White core
    ctx.save();
    ctx.fillStyle = `rgba(255,255,255,${opacity})`;
    traceVariableOutline(pts, (i) => Math.max(0.5, (width * pts[i].w) / 2));
    ctx.fill();
    ctx.restore();
  }

  // Line / rectangle / ellipse drawn from exact geometry, so the glow and
  // the white core follow the same outline (no stretched core at corners).
  function traceShape(shape, p0, p1) {
    ctx.beginPath();

    if (shape === "line") {
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);

    } else if (shape === "rect") {
      ctx.rect(
        Math.min(p0.x, p1.x),
        Math.min(p0.y, p1.y),
        Math.abs(p1.x - p0.x),
        Math.abs(p1.y - p0.y)
      );

    } else if (shape === "ellipse") {
      ctx.ellipse(
        (p0.x + p1.x) / 2,
        (p0.y + p1.y) / 2,
        Math.abs(p1.x - p0.x) / 2,
        Math.abs(p1.y - p0.y) / 2,
        0,
        0,
        Math.PI * 2
      );
    }
  }

  function drawShape(shape, p0, p1, opacity, color, width) {
    const [r, g, b] = color;

    for (const layer of GLOW_LAYERS) {
      ctx.save();

      ctx.lineJoin = "round";
      ctx.lineCap = "round";

      ctx.strokeStyle = `rgba(${r},${g},${b},${opacity})`;
      ctx.lineWidth = width + layer.extra;

      ctx.shadowColor = `rgba(${r},${g},${b},${opacity})`;
      ctx.shadowBlur = layer.blur;

      traceShape(shape, p0, p1);
      ctx.stroke();

      ctx.restore();
    }

    // White core
    ctx.save();

    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    ctx.strokeStyle = `rgba(255,255,255,${opacity})`;
    ctx.lineWidth = width;

    traceShape(shape, p0, p1);
    ctx.stroke();

    ctx.restore();
  }

  // ----------------------- Laser Pointer -----------------------
  // Small bright dot with a soft glow around it.
  function drawPointer(now) {
    if (!pointer) return;

    const opacity = permanent
      ? 1
      : fadeOpacity(pointer.timestamp, now);

    if (opacity <= 0) return;

    const [r, g, b] = penColor;

    const radius = 3 + penWidth * 0.35;
    const haloRadius = radius * 6;

    ctx.save();

    ctx.globalAlpha = opacity;

    // Soft halo
    const halo = ctx.createRadialGradient(
      pointer.x, pointer.y, 0,
      pointer.x, pointer.y, haloRadius
    );
    halo.addColorStop(0, `rgba(${r},${g},${b},0.55)`);
    halo.addColorStop(0.3, `rgba(${r},${g},${b},0.25)`);
    halo.addColorStop(1, `rgba(${r},${g},${b},0)`);

    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(pointer.x, pointer.y, haloRadius, 0, Math.PI * 2);
    ctx.fill();

    // Glowing coloured dot
    ctx.shadowColor = `rgb(${r},${g},${b})`;
    ctx.shadowBlur = 18;

    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.beginPath();
    ctx.arc(pointer.x, pointer.y, radius, 0, Math.PI * 2);
    ctx.fill();

    // Hot white centre
    ctx.shadowBlur = 6;
    ctx.shadowColor = "#ffffff";

    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(pointer.x, pointer.y, radius * 0.45, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  // ----------------------- Render Loop -----------------------
  let animationFrameId;

  function drawItem(item, opacity) {
    if (item.type === "text") {
      drawGlowText(item.text, item.x, item.y, opacity, item.color, item.width);
    } else if (item.type === "shape") {
      drawShape(item.shape, item.p0, item.p1, opacity, item.color, item.width);
    } else {
      drawPenStroke(item.path, opacity, item.color, item.width);
    }
  }

  function render() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const now = Date.now();

    // Remove expired temporary drawings.
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i];

      const opacity = item.permanent
        ? 1
        : fadeOpacity(lastDrawingActivity, now);

      if (opacity <= 0) {
        items.splice(i, 1);
      }
    }

    // Render saved drawings.
    for (const item of items) {
      const opacity = item.permanent
        ? 1
        : fadeOpacity(lastDrawingActivity, now);

      drawItem(item, opacity);
    }

    // Current drawing stays fully visible.
    if (drawing) {
      if (mode === "pen" && currentPath.length) {
        drawPenStroke(smoothPath(currentPath), 1, penColor, penWidth);
      } else if (startPt && shapeEnd) {
        drawShape(mode, startPt, shapeEnd, 1, penColor, penWidth);
      }
    }

    // Draw pointer LAST so it stays above all drawings.
    // This runs in every tool selection.
    drawPointer(now);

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
        background: rgba(30,30,30,0.95);
        color: white;
        padding: 14px 16px;
        border-radius: 12px;
        z-index: 999999;
        font-family: sans-serif;
        box-shadow: 0 0 12px rgba(0,0,0,0.3);
        user-select: none;
        min-width: 230px;
      }

      #penPanel input[type=range] {
        width: 110px;
        cursor: pointer;
      }

      #penPanel label {
        font-size: 13px;
        margin-right: 8px;
      }

      #penPanel input[type=color] {
        border: none;
        width: 34px;
        height: 34px;
        padding: 0;
        border-radius: 6px;
        cursor: pointer;
      }

      /* Clearly visible permanent checkbox */
      #penPanel .permanent-option {
        display: flex;
        align-items: center;
        gap: 9px;
        margin-top: 14px;
        cursor: pointer;
        font-size: 13px;
      }

      #penPanel input[type=checkbox] {
        appearance: auto !important;
        -webkit-appearance: checkbox !important;
        display: inline-block !important;
        visibility: visible !important;
        opacity: 1 !important;
        width: 19px !important;
        height: 19px !important;
        min-width: 19px;
        accent-color: #ff4444;
        cursor: pointer;
        margin: 0;
        flex-shrink: 0;
      }

      #penPanel select {
        background: #fff;
        color: #222;
        border: 1px solid #888;
        border-radius: 5px;
        padding: 5px;
      }

      #penPanel button {
        background: #ff4444;
        color: white;
        border: none;
        border-radius: 7px;
        padding: 8px 15px;
        margin-top: 12px;
        margin-right: 7px;
        cursor: pointer;
        font-size: 14px;
      }

      #penPanel button:hover {
        background: #dd2222;
      }

      #exitBtn {
        background: #444 !important;
      }

      #exitBtn:hover {
        background: #222 !important;
      }
    </style>

    <div id="penPanel">

      <div>
        <label>Tool:</label>

        <select id="modeSelect">
          <option value="laser">Laser Pointer</option>
          <option value="pen">Pen</option>
          <option value="line">Line</option>
          <option value="rect">Rectangle</option>
          <option value="ellipse">Ellipse</option>
          <option value="text">Text</option>
        </select>
      </div>

      <label class="permanent-option">
        <input
          type="checkbox"
          id="permanentToggle"
        >
        <span>Keep pointer & drawings permanent</span>
      </label>

      <div style="margin-top:14px;">
        <label>Width:</label>

        <input
          type="range"
          id="widthSlider"
          min="1"
          max="20"
          value="${penWidth}"
        >
      </div>

      <div style="
        margin-top:12px;
        display:flex;
        align-items:center;
        gap:12px;
      ">
        <label>Color:</label>

        <input
          type="color"
          id="colorPicker"
          value="#ff0000"
        >
      </div>

      <div style="margin-top:8px;">
        <button id="clearCanvas">Clear</button>
        <button id="exitBtn">Exit</button>
      </div>

      <div style="
        margin-top:12px;
        text-align:center;
        font-size:12px;
        color:#777;
        font-weight:bold;
        letter-spacing:2px;
      ">
        © YUJIT
      </div>

    </div>
  `;

  document.body.appendChild(panel);

  // ----------------------- UI Event Listeners -----------------------
  const widthSlider = document.getElementById("widthSlider");
  const colorPicker = document.getElementById("colorPicker");
  const clearBtn = document.getElementById("clearCanvas");
  const exitBtn = document.getElementById("exitBtn");
  const permanentToggle = document.getElementById("permanentToggle");

  // Tool selection (cursor stays the normal arrow for every tool)
  document.getElementById("modeSelect").addEventListener(
    "change",
    (e) => {
      finishTextInput();

      mode = e.target.value;

      drawing = false;
      currentPath = [];
      startPt = null;
      shapeEnd = null;

      lastDrawingActivity = Date.now();
    }
  );

  // Permanent / Temporary option
  permanentToggle.addEventListener("change", (e) => {
    permanent = e.target.checked;

    // Reset pointer inactivity timer when enabling permanence.
    if (pointer) {
      pointer.timestamp = Date.now();
    }

    lastDrawingActivity = Date.now();
  });

  // Width
  widthSlider.addEventListener("input", () => {
    penWidth = parseInt(widthSlider.value, 10);
  });

  // Color
  colorPicker.addEventListener("input", () => {
    const hex = colorPicker.value;

    penColor = [
      parseInt(hex.substr(1, 2), 16),
      parseInt(hex.substr(3, 2), 16),
      parseInt(hex.substr(5, 2), 16)
    ];
  });

  // Clear
  clearBtn.addEventListener("click", () => {
    items.length = 0;
    pointer = null;

    lastDrawingActivity = Date.now();

    ctx.clearRect(0, 0, canvas.width, canvas.height);
  });

  // ----------------------- Exit / Cleanup -----------------------
  exitBtn.addEventListener("click", () => {
    cancelAnimationFrame(animationFrameId);

    if (textInput) {
      textInput.remove();
      textInput = null;
    }

    window.removeEventListener("pointermove", updatePointer);
    window.removeEventListener("pointerout", onPointerLeave);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerUp);
    window.removeEventListener("resize", resizeCanvas);

    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("mousedown", onMouseDown);
    canvas.removeEventListener("pointermove", onPointerMove);

    canvas.remove();
    panel.remove();

    window.penInjected = false;
  });
}
