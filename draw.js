
if (!window.penInjected) {
  window.penInjected = true;

  // ===================== CANVAS SETUP =====================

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
    cursor: "default"
  });

  document.body.appendChild(canvas);

  const ctx = canvas.getContext("2d");

  function resizeCanvas() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }

  resizeCanvas();

  // ===================== CONFIGURATION =====================

  const HOLD_MS = 300;
  const FADE_MS = 500;
  const BLINK_INTERVAL_MS = 300;

  // ===================== STATE =====================

  let mode = "pen";
  let permanent = false;
  let highlight = false;
  let drawing = false;

  let startPt = null;
  let currentPath = [];

  const items = [];

  let pointer = null;
  let textInput = null;

  let penWidth = 4;
  let penColor = [255, 0, 0];

  let lastDrawingActivity = Date.now();

  // ===================== FADE LOGIC =====================

  function fadeOpacity(timestamp, now) {
    if (drawing || textInput) return 1;

    const idle = now - timestamp;

    if (idle <= HOLD_MS) return 1;

    return Math.max(
      0,
      1 - (idle - HOLD_MS) / FADE_MS
    );
  }

  // ===================== MOUSE TRACKING =====================

  // Keep the original system mouse cursor.
  // Track its position without replacing its appearance.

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

  window.addEventListener("pointermove", updatePointer);
  window.addEventListener("pointerout", onPointerLeave);

  // ===================== SHAPE GENERATOR =====================

  function shapePath(type, p0, p1) {
    const pts = [];

    const lerp = (a, b, n) => {
      for (let i = 0; i <= n; i++) {
        pts.push({
          x: a.x + ((b.x - a.x) * i) / n,
          y: a.y + ((b.y - a.y) * i) / n
        });
      }
    };

    if (type === "line") {
      lerp(p0, p1, 20);

    } else if (type === "rect") {
      const corners = [
        p0,
        { x: p1.x, y: p0.y },
        p1,
        { x: p0.x, y: p1.y },
        p0
      ];

      for (let i = 0; i < 4; i++) {
        lerp(corners[i], corners[i + 1], 12);
      }

    } else if (type === "ellipse") {
      const cx = (p0.x + p1.x) / 2;
      const cy = (p0.y + p1.y) / 2;

      const rx = Math.abs(p1.x - p0.x) / 2;
      const ry = Math.abs(p1.y - p0.y) / 2;

      for (let i = 0; i <= 72; i++) {
        const t = (i / 72) * Math.PI * 2;

        pts.push({
          x: cx + rx * Math.cos(t),
          y: cy + ry * Math.sin(t)
        });
      }
    }

    return pts;
  }

  function currentShapePath() {
    if (!drawing) return [];

    if (mode === "pen") return currentPath;

    if (
      ["line", "rect", "ellipse"].includes(mode) &&
      startPt &&
      currentPath.length
    ) {
      return shapePath(
        mode,
        startPt,
        currentPath[currentPath.length - 1]
      );
    }

    return [];
  }

  // ===================== SAVE DRAWINGS =====================

  function commitItem(item) {
    item.permanent = permanent;
    item.timestamp = Date.now();
    item.color = [...penColor];
    item.width = penWidth;

    items.push(item);
  }

  // ===================== MOUSE EVENTS =====================

  const onMouseDown = (e) => {
    updatePointer(e);

    if (mode === "laser") return;

    if (mode === "text") {
      e.preventDefault();
      startTextInput(e.clientX, e.clientY);
      return;
    }

    drawing = true;
    lastDrawingActivity = Date.now();

    startPt = {
      x: e.clientX,
      y: e.clientY
    };

    currentPath = [startPt];
  };

  const onMouseMove = (e) => {
    if (!drawing) return;

    lastDrawingActivity = Date.now();

    currentPath.push({
      x: e.clientX,
      y: e.clientY
    });
  };

  const onMouseUp = () => {
    if (!drawing) return;

    drawing = false;
    lastDrawingActivity = Date.now();

    if (pointer) {
      pointer.timestamp = Date.now();
    }

    if (mode === "pen") {
      if (currentPath.length > 0) {
        commitItem({
          type: "path",
          path: [...currentPath]
        });
      }

    } else if (currentPath.length > 1) {
      const path = shapePath(
        mode,
        startPt,
        currentPath[currentPath.length - 1]
      );

      if (path.length) {
        commitItem({
          type: "path",
          path
        });
      }
    }

    currentPath = [];
    startPt = null;
  };

  // ===================== TEXT TOOL =====================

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

  // ===================== CANVAS EVENTS =====================

  canvas.addEventListener("mousedown", onMouseDown);
  canvas.addEventListener("mousemove", onMouseMove);

  window.addEventListener("mouseup", onMouseUp);
  window.addEventListener("resize", resizeCanvas);

  // ===================== TEXT DRAWING =====================

  
function drawGlowText(text, x, y, opacity, color, width) {
    const [r, g, b] = color;
    const size = 16 + width * 3;

    ctx.save();

    ctx.font = `bold ${size}px sans-serif`;
    ctx.textBaseline = "middle";

    // Remove glow completely
    ctx.shadowBlur = 0;
    ctx.shadowColor = "transparent";

    // Use selected color only
    ctx.fillStyle = `rgba(${r},${g},${b},${opacity})`;
    ctx.fillText(text, x, y);

    ctx.restore();
}


  // ===================== STROKE DRAWING =====================

  function drawLayeredStroke(path, opacity, color, width) {
    if (!path || path.length === 0) return;

    const [r, g, b] = color;

    const glowLayers = [
      { width: width + 5, blur: 40 },
      { width: width + 8, blur: 20 },
      { width: width + 8, blur: 80 },
      { width: width + 8, blur: 40 }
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

        ctx.lineTo(
          path[1]?.x ?? path[0].x + 0.1,
          path[1]?.y ?? path[0].y + 0.1
        );

      } else {
        ctx.moveTo(path[0].x, path[0].y);

        for (let i = 1; i < path.length - 2; i++) {
          const xc = (path[i].x + path[i + 1].x) / 2;
          const yc = (path[i].y + path[i + 1].y) / 2;

          ctx.quadraticCurveTo(
            path[i].x,
            path[i].y,
            xc,
            yc
          );
        }

        const n = path.length;

        ctx.quadraticCurveTo(
          path[n - 2].x,
          path[n - 2].y,
          path[n - 1].x,
          path[n - 1].y
        );
      }

      ctx.stroke();
      ctx.restore();
    }

    // White inner core
    ctx.save();

    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    ctx.strokeStyle = `rgba(255,255,255,${opacity})`;
    ctx.lineWidth = width;
    ctx.globalAlpha = opacity;

    ctx.beginPath();

    if (path.length < 3) {
      ctx.moveTo(path[0].x, path[0].y);

      ctx.lineTo(
        path[1]?.x ?? path[0].x + 0.1,
        path[1]?.y ?? path[0].y + 0.1
      );

    } else {
      const prevMid = {
        x: (path[0].x + path[1].x) / 2,
        y: (path[0].y + path[1].y) / 2
      };

      ctx.moveTo(prevMid.x, prevMid.y);

      for (let i = 1; i < path.length - 1; i++) {
        const mid = {
          x: (path[i].x + path[i + 1].x) / 2,
          y: (path[i].y + path[i + 1].y) / 2
        };

        ctx.quadraticCurveTo(
          path[i].x,
          path[i].y,
          mid.x,
          mid.y
        );
      }

      const last = path[path.length - 1];

      ctx.lineTo(last.x, last.y);
    }

    ctx.stroke();
    ctx.restore();
  }

  // ===================== LASER EFFECT =====================

  function drawPointer(now) {
    // Laser glow only. Native mouse cursor stays unchanged.
    if (!pointer || mode !== "laser") return;

    const opacity = permanent
      ? 1
      : fadeOpacity(pointer.timestamp, now);

    if (opacity <= 0) return;

    const [r, g, b] = penColor;

    const radius = 5;

    ctx.save();

    ctx.globalAlpha = opacity;

    // Soft outer red glow.
    ctx.shadowColor = `rgb(${r},${g},${b})`;
    ctx.shadowBlur = 32;

    ctx.beginPath();
    ctx.arc(
      pointer.x,
      pointer.y,
      radius,
      0,
      Math.PI * 2
    );

    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fill();

    // Inner glow.
    ctx.shadowBlur = 16;

    ctx.beginPath();
    ctx.arc(
      pointer.x,
      pointer.y,
      3,
      0,
      Math.PI * 2
    );

    ctx.fillStyle = `rgba(${r},${g},${b},0.95)`;
    ctx.fill();

    // Tiny white highlight.
    ctx.shadowBlur = 8;

    ctx.beginPath();
    ctx.arc(
      pointer.x,
      pointer.y,
      3,
      0,
      Math.PI * 2
    );

    ctx.fillStyle = "#ffffff";
    ctx.fill();

    ctx.restore();
  }

  // ===================== RENDER LOOP =====================

  let animationFrameId;

  function render() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const now = Date.now();

    // Remove expired temporary drawings.
    // Highlight mode prevents automatic removal.
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i];

      const opacity = (item.permanent || highlight)
        ? 1
        : fadeOpacity(lastDrawingActivity, now);

      if (opacity <= 0) {
        items.splice(i, 1);
      }
    }

    // Render completed drawings.
    // Each drawing blinks independently after completion.
    for (const item of items) {
      const opacity = (item.permanent || highlight)
        ? 1
        : fadeOpacity(lastDrawingActivity, now);

      if (opacity <= 0) continue;

      const blinkVisible =
        !highlight ||
        Math.floor(
          (now - item.timestamp) / BLINK_INTERVAL_MS
        ) % 2 === 0;

      if (!blinkVisible) continue;

      if (item.type === "text") {
        drawGlowText(
          item.text,
          item.x,
          item.y,
          opacity,
          item.color,
          item.width
        );

      } else {
        drawLayeredStroke(
          item.path,
          opacity,
          item.color,
          item.width
        );
      }
    }

    // Current drawing always stays visible.
    // Blinking starts only after mouse release.
    const live = currentShapePath();

    if (live.length > 1) {
      drawLayeredStroke(
        live,
        1,
        penColor,
        penWidth
      );
    }

    // Laser effect remains independent of Highlight.
    drawPointer(now);

    animationFrameId = requestAnimationFrame(render);
  }

  render();

  // ===================== UI CONTROLS =====================

  const panel = document.createElement("div");

  
panel.innerHTML = `
    <style>
      #penPanel {
        position: fixed;
        top: 20px;
        right: 20px;
        background: rgba(0, 0, 0, 0.92);
        color: white;
        padding: 10px 12px;
        border-radius: 10px;
        z-index: 999999;
        font-family: sans-serif;
        box-shadow: 0 0 12px rgba(0,0,0,0.3);
        user-select: none;
        min-width: 220px;
        text-align: center;
        box-sizing: border-box;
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

      #penPanel .option {
        display: flex;
        align-items: center;
        justify-content: flex-start;
        width: 175px;
        margin: 8px auto 0;
        gap: 9px;
        cursor: pointer;
        font-size: 13px;
        box-sizing: border-box;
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

      /* Dark tool dropdown */
      #penPanel select {
        background: #222 !important;
        color: #fff !important;
        border: 1px solid #555 !important;
        border-radius: 5px;
        padding: 5px 8px;
        color-scheme: dark;
        outline: none;
      }

      #penPanel select option {
        background: #222;
        color: #fff;
      }

      /* Center tool row */
      #penPanel .tool-row {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
      }

      /* Center width row */
      #penPanel .width-row {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
      }

      /* Center color row */
      #penPanel .color-row {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 12px;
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

      /* Button row */
      #penPanel .button-row {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
      }
    </style>

    <div id="penPanel">

      <div class="tool-row">
        <label>Tool:</label>

        <select id="modeSelect">
          <option value="laser">Laser Pointer</option>
          <option value="pen" selected>Pen</option>
          <option value="line">Line</option>
          <option value="rect">Rectangle</option>
          <option value="ellipse">Ellipse</option>
          <option value="text">Text</option>
        </select>
      </div>

      <label class="option">
        <input
          type="checkbox"
          id="permanentToggle"
        >
        <span>Keep it permanent</span>
      </label>

      <label class="option">
        <input
          type="checkbox"
          id="highlightToggle"
        >
        <span>Highlight (Blink)</span>
      </label>

      <div class="width-row" style="margin-top:8px;">
        <label>Width:</label>

        <input
          type="range"
          id="widthSlider"
          min="1"
          max="20"
          value="${penWidth}"
        >
      </div>

      <div class="color-row" style="margin-top:8px;">
        <label>Color:</label>

        <input
          type="color"
          id="colorPicker"
          value="#ff0000"
        >
      </div>

      <div class="button-row" style="margin-top:6px;">
        <button id="clearCanvas">Clear</button>
        <button id="exitBtn">Exit</button>
      </div>

      <div style="
        margin-top:6px;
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

  // ===================== UI EVENT LISTENERS =====================

  const widthSlider = document.getElementById("widthSlider");
  const colorPicker = document.getElementById("colorPicker");
  const clearBtn = document.getElementById("clearCanvas");
  const exitBtn = document.getElementById("exitBtn");
  const permanentToggle = document.getElementById("permanentToggle");
  const highlightToggle = document.getElementById("highlightToggle");

  // Tool selection.
  document.getElementById("modeSelect").addEventListener(
    "change",
    (e) => {
      finishTextInput();

      mode = e.target.value;

      drawing = false;
      currentPath = [];
      startPt = null;

      lastDrawingActivity = Date.now();

      // Keep normal browser mouse cursor in every tool.
      canvas.style.cursor = "default";
    }
  );

  // Permanent / temporary option.
  permanentToggle.addEventListener("change", (e) => {
    permanent = e.target.checked;

    if (pointer) {
      pointer.timestamp = Date.now();
    }

    lastDrawingActivity = Date.now();
  });

  // Highlight blink option.
  highlightToggle.addEventListener("change", (e) => {
    highlight = e.target.checked;

    // Reset fade timer when Highlight is disabled.
    if (!highlight) {
      lastDrawingActivity = Date.now();
    }
  });

  // Width.
  widthSlider.addEventListener("input", () => {
    penWidth = parseInt(widthSlider.value, 10);
  });

  // Color.
  colorPicker.addEventListener("input", () => {
    const hex = colorPicker.value;

    penColor = [
      parseInt(hex.substr(1, 2), 16),
      parseInt(hex.substr(3, 2), 16),
      parseInt(hex.substr(5, 2), 16)
    ];
  });

  // Clear all drawings.
  clearBtn.addEventListener("click", () => {
    items.length = 0;
    pointer = null;

    lastDrawingActivity = Date.now();

    ctx.clearRect(
      0,
      0,
      canvas.width,
      canvas.height
    );
  });

  // ===================== EXIT / CLEANUP =====================

  exitBtn.addEventListener("click", () => {
    cancelAnimationFrame(animationFrameId);

    if (textInput) {
      textInput.remove();
      textInput = null;
    }

    window.removeEventListener("pointermove", updatePointer);
    window.removeEventListener("pointerout", onPointerLeave);
    window.removeEventListener("mouseup", onMouseUp);
    window.removeEventListener("resize", resizeCanvas);

    canvas.removeEventListener("mousedown", onMouseDown);
    canvas.removeEventListener("mousemove", onMouseMove);

    canvas.remove();
    panel.remove();

    window.penInjected = false;
  });
}
