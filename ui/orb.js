// @ts-check
/**
 * Zero-dependency 7-state 3D Canvas Particle Orb for Codex Conductor.
 * States: idle | connecting | thinking | coding | executing | completed | failed
 * Automatically pauses rendering when the iframe is hidden (0% background CPU).
 */
(function () {
  "use strict";

  const STATE_PALETTES = {
    idle: { primary: "#64748b", secondary: "#94a3b8", speed: 0.45 },
    queued: { primary: "#94a3b8", secondary: "#64748b", speed: 0.6 },
    connecting: { primary: "#38bdf8", secondary: "#818cf8", speed: 1.15 },
    thinking: { primary: "#818cf8", secondary: "#c084fc", speed: 1.45 },
    coding: { primary: "#38bdf8", secondary: "#34d399", speed: 1.8 },
    executing: { primary: "#f59e0b", secondary: "#38bdf8", speed: 2.3 },
    completed: { primary: "#10b981", secondary: "#34d399", speed: 0.65 },
    failed: { primary: "#f87171", secondary: "#fb7185", speed: 0.5 },
    cancelled: { primary: "#fbbf24", secondary: "#94a3b8", speed: 0.4 },
    interrupted: { primary: "#fbbf24", secondary: "#94a3b8", speed: 0.4 },
  };

  /** @type {Map<string, { canvas: HTMLCanvasElement, state: string, raf: number, t: number, pts: Array<{ theta: number, phi: number, r: number, v: number }> }>} */
  const instances = new Map();

  function buildPoints(count) {
    const pts = [];
    for (let i = 0; i < count; i += 1) {
      pts.push({
        theta: (i / count) * Math.PI * 2,
        phi: Math.acos(1 - (2 * (i + 0.5)) / count),
        r: 0.72 + (i % 5) * 0.06,
        v: 0.6 + (i % 4) * 0.25,
      });
    }
    return pts;
  }

  function drawOrb(inst) {
    const canvas = inst.canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const cssSize = canvas.clientWidth || Number(canvas.getAttribute("width")) || 36;
    const px = Math.round(cssSize * dpr);
    if (canvas.width !== px || canvas.height !== px) {
      canvas.width = px;
      canvas.height = px;
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssSize, cssSize);

    const cx = cssSize / 2;
    const cy = cssSize / 2;
    const radius = cssSize * 0.36;
    const pal = STATE_PALETTES[inst.state] || STATE_PALETTES.idle;
    const t = inst.t;

    // Ambient outer halo
    const grad = ctx.createRadialGradient(cx, cy, radius * 0.15, cx, cy, radius * 1.25);
    grad.addColorStop(0, pal.primary + "38");
    grad.addColorStop(1, "transparent");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 1.25, 0, Math.PI * 2);
    ctx.fill();

    if (inst.state === "completed") {
      ctx.strokeStyle = pal.primary;
      ctx.lineWidth = Math.max(1.6, cssSize * 0.055);
      ctx.setLineDash([3, 2.5]);
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 0.92, t * 0.5, t * 0.5 + Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.strokeStyle = pal.secondary;
      ctx.lineWidth = Math.max(2, cssSize * 0.075);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(cx - radius * 0.36, cy + radius * 0.03);
      ctx.lineTo(cx - radius * 0.08, cy + radius * 0.32);
      ctx.lineTo(cx + radius * 0.42, cy - radius * 0.28);
      ctx.stroke();
      ctx.restore();
      return;
    }

    if (inst.state === "failed") {
      const shake = Math.sin(t * 18) * 0.6;
      ctx.strokeStyle = pal.primary;
      ctx.lineWidth = Math.max(1.6, cssSize * 0.055);
      ctx.beginPath();
      ctx.arc(cx + shake, cy, radius * 0.9, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = pal.secondary;
      ctx.lineWidth = Math.max(2, cssSize * 0.075);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(cx - radius * 0.3 + shake, cy - radius * 0.3);
      ctx.lineTo(cx + radius * 0.3 + shake, cy + radius * 0.3);
      ctx.moveTo(cx + radius * 0.3 + shake, cy - radius * 0.3);
      ctx.lineTo(cx - radius * 0.3 + shake, cy + radius * 0.3);
      ctx.stroke();
      ctx.restore();
      return;
    }

    if (inst.state === "connecting") {
      const ripple = (t * 0.7) % 1;
      ctx.strokeStyle = pal.primary;
      ctx.globalAlpha = Math.max(0.1, 1 - ripple);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * (0.35 + ripple * 0.75), 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Project 3D orbital nodes
    const proj = [];
    for (let i = 0; i < inst.pts.length; i += 1) {
      const p = inst.pts[i];
      const ang = p.theta + t * p.v;
      const tilt = p.phi + Math.sin(t * 0.5 + i) * 0.15;
      const x3 = Math.sin(tilt) * Math.cos(ang) * radius * p.r;
      const y3 = Math.cos(tilt) * radius * p.r;
      const z3 = Math.sin(tilt) * Math.sin(ang);
      proj.push({ x: cx + x3, y: cy + y3, z: z3, idx: i });
    }

    // Neural mesh / dual rail links
    if (inst.state === "thinking" || inst.state === "coding" || inst.state === "executing") {
      ctx.lineWidth = 0.9;
      for (let i = 0; i < proj.length; i += 1) {
        const next = proj[(i + 1) % proj.length];
        ctx.strokeStyle = i % 2 === 0 ? pal.primary + "66" : pal.secondary + "55";
        ctx.beginPath();
        ctx.moveTo(proj[i].x, proj[i].y);
        ctx.lineTo(next.x, next.y);
        ctx.stroke();
      }
    }

    // Nodes sorted back-to-front
    proj.sort((a, b) => a.z - b.z);
    for (const pt of proj) {
      const depth = (pt.z + 1) * 0.5;
      const rDot = Math.max(1.1, (cssSize * 0.045) * (0.55 + depth * 0.75));
      ctx.fillStyle = pt.idx % 2 === 0 ? pal.primary : pal.secondary;
      ctx.globalAlpha = 0.4 + depth * 0.6;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, rDot, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Core dot
    ctx.fillStyle = pal.primary;
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(1.8, cssSize * 0.08), 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function tick(inst) {
    if (document.visibilityState === "hidden") {
      inst.raf = 0;
      return;
    }
    const pal = STATE_PALETTES[inst.state] || STATE_PALETTES.idle;
    inst.t += 0.028 * pal.speed;
    drawOrb(inst);
    inst.raf = window.requestAnimationFrame(() => tick(inst));
  }

  function mount(canvasId, state) {
    const el = document.getElementById(canvasId);
    if (!el || !(el instanceof HTMLCanvasElement)) return;
    let inst = instances.get(canvasId);
    if (!inst || inst.canvas !== el) {
      if (inst && inst.raf) window.cancelAnimationFrame(inst.raf);
      inst = {
        canvas: el,
        state: String(state || "idle"),
        raf: 0,
        t: inst ? inst.t : 0,
        pts: buildPoints(14),
      };
      instances.set(canvasId, inst);
    } else {
      inst.state = String(state || "idle");
    }
    drawOrb(inst);
    if (!inst.raf && document.visibilityState !== "hidden") {
      inst.raf = window.requestAnimationFrame(() => tick(inst));
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "hidden") {
      for (const inst of instances.values()) {
        if (document.body.contains(inst.canvas) && !inst.raf) {
          inst.raf = window.requestAnimationFrame(() => tick(inst));
        }
      }
    }
  });

  /** @type {any} */ (window).CodexConductorOrb = {
    mount,
  };
})();
