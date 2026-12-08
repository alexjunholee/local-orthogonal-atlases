/* Minimal Nerfies-native interactive demonstrations for Local Orthogonal Atlases.
 * Pure vanilla JS + HTML5 Canvas (HiDPI), backed by precomputed real benchmark data.
 * Zero external JS frameworks, zero source code exposure.
 */
(function () {
  "use strict";

  const C_INK = "#111827";
  const C_MUTED = "#6b7280";
  const C_TEAL = "#007288";
  const C_STEEL = "#3b6e8c";
  const C_ORANGE = "#d95f02";
  const C_GREEN = "#1b7f5c";
  const C_RED = "#c0392b";
  const FONT_SANS = "'Inter', -apple-system, BlinkMacSystemFont, sans-serif";

  function setupHiDPI(canvas, logicalW, logicalH) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(logicalW * dpr);
    canvas.height = Math.round(logicalH * dpr);
    canvas.style.width = "100%";
    canvas.style.aspectRatio = logicalW + " / " + logicalH;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  }

  function project3D(p, yaw, pitch, cx, cy, scale) {
    const cyaw = Math.cos(yaw), syaw = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const x1 = cyaw * p[0] - syaw * p[1];
    const y1 = syaw * p[0] + cyaw * p[1];
    const z1 = p[2];
    // pitch = 0 -> pure side view (z vertical, x horizontal); pitch = pi/2 -> top-down
    const y2 = sp * y1 + cp * z1;
    const z2 = cp * y1 - sp * z1;
    const persp = 4.2 / (4.2 - z2 * 0.45);
    return [cx + x1 * scale * persp, cy - y2 * scale * persp, z2];
  }

  function attachOrbit(canvas, state, onRedraw, pitchMin, pitchMax) {
    const pMin = pitchMin !== undefined ? pitchMin : -1.25;
    const pMax = pitchMax !== undefined ? pitchMax : 1.25;
    let dragging = false, lx = 0, ly = 0;
    const start = (x, y) => { dragging = true; lx = x; ly = y; };
    const move = (x, y) => {
      if (!dragging) return;
      state.yaw += (x - lx) * 0.011;
      state.pitch = Math.max(pMin, Math.min(pMax, state.pitch + (y - ly) * 0.010));
      lx = x; ly = y;
      onRedraw();
    };
    const end = () => { dragging = false; };
    canvas.style.cursor = "grab";
    canvas.addEventListener("mousedown", (e) => { canvas.style.cursor = "grabbing"; start(e.clientX, e.clientY); });
    window.addEventListener("mousemove", (e) => move(e.clientX, e.clientY));
    window.addEventListener("mouseup", () => { canvas.style.cursor = "grab"; end(); });
    canvas.addEventListener("touchstart", (e) => { if (e.touches.length === 1) start(e.touches[0].clientX, e.touches[0].clientY); }, { passive: true });
    canvas.addEventListener("touchmove", (e) => { if (e.touches.length === 1) move(e.touches[0].clientX, e.touches[0].clientY); }, { passive: true });
    canvas.addEventListener("touchend", end);
  }

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function slerpPt3D(a, b, t) {
    const ra = Math.hypot(a[0], a[1], a[2]);
    const rb = Math.hypot(b[0], b[1], b[2]);
    if (ra < 1e-6 || rb < 1e-6) {
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    }
    const ua0 = a[0] / ra, ua1 = a[1] / ra, ua2 = a[2] / ra;
    const ub0 = b[0] / rb, ub1 = b[1] / rb, ub2 = b[2] / rb;
    const dot = Math.max(-1, Math.min(1, ua0 * ub0 + ua1 * ub1 + ua2 * ub2));
    const r = ra + (rb - ra) * t;
    if (dot > 0.9995) {
      const dx = ua0 + (ub0 - ua0) * t, dy = ua1 + (ub1 - ua1) * t, dz = ua2 + (ub2 - ua2) * t;
      const dn = Math.hypot(dx, dy, dz) || 1;
      return [(dx / dn) * r, (dy / dn) * r, (dz / dn) * r];
    }
    const omega = Math.acos(dot);
    const sinO = Math.sin(omega);
    if (sinO < 1e-5) {
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    }
    const w0 = Math.sin((1 - t) * omega) / sinO;
    const w1 = Math.sin(t * omega) / sinO;
    return [(w0 * ua0 + w1 * ub0) * r, (w0 * ua1 + w1 * ub1) * r, (w0 * ua2 + w1 * ub2) * r];
  }

  /* Dynamic single-row legend helper with exact measureText spacing (never collides) */
  function drawLegendRow(ctx, xStart, y, items) {
    ctx.save();
    ctx.font = "11px " + FONT_SANS;
    ctx.textAlign = "left";
    let x = xStart;
    for (const it of items) {
      ctx.fillStyle = it.color;
      ctx.fillText("● " + it.label, x, y);
      x += ctx.measureText("● " + it.label).width + 14;
    }
    ctx.restore();
  }

  /* Typographic subscript/superscript canvas text helper (avoids raw M_A / L_c underscores) */
  function drawRichText(ctx, parts, x, y, opts) {
    const size = (opts && opts.size) || 12;
    const weight = (opts && opts.weight) || "600";
    const align = (opts && opts.align) || "left";
    const color = (opts && opts.color) || C_INK;
    const subSize = Math.round(size * 0.72);
    ctx.save();
    ctx.fillStyle = color;
    ctx.textAlign = "left";
    let totalW = 0;
    const widths = parts.map((p) => {
      ctx.font = (p.sub || p.sup ? "500 " + subSize : weight + " " + size) + "px " + FONT_SANS;
      const w = ctx.measureText(p.t).width;
      totalW += w;
      return w;
    });
    let cx = align === "center" ? x - totalW * 0.5 : (align === "right" ? x - totalW : x);
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      ctx.font = (p.sub || p.sup ? "500 " + subSize : weight + " " + size) + "px " + FONT_SANS;
      const dy = p.sub ? Math.round(size * 0.25) : (p.sup ? -Math.round(size * 0.30) : 0);
      ctx.fillText(p.t, cx, y + dy);
      cx += widths[i];
    }
    ctx.restore();
  }

  function drawUnitSphereWireframe(ctx, yaw, pitch, cx, cy, scale) {
    ctx.save();
    ctx.strokeStyle = "#eceff3";
    ctx.lineWidth = 0.85;
    const rings = [
      (a) => [Math.cos(a), Math.sin(a), 0],
      (a) => [Math.cos(a), 0, Math.sin(a)],
      (a) => [0, Math.cos(a), Math.sin(a)],
    ];
    for (const fn of rings) {
      ctx.beginPath();
      for (let i = 0; i <= 64; i++) {
        const a = (i / 64) * Math.PI * 2;
        const [px, py] = project3D(fn(a), yaw, pitch, cx, cy, scale);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  /* =========================================================================
   * DEMO 1: Shaded Side-Oblique 3D Dome Holonomy & Coherence Scale L_c
   * ========================================================================= */
  function initHolonomyDemo() {
    const canvas = document.getElementById("holonomy-canvas");
    if (!canvas) return;
    const kSlider = document.getElementById("hol-kappa");
    const tSlider = document.getElementById("hol-progress");
    const kVal = document.getElementById("hol-kappa-val");
    const tVal = document.getElementById("hol-progress-val");
    const playBtn = document.getElementById("hol-play");
    const readout = document.getElementById("hol-readout");
    const viewBtns = Array.from(document.querySelectorAll("[data-hol-view]"));

    const W = 740, H = 330;
    const ctx = setupHiDPI(canvas, W, H);
    // Default side-oblique view (pitch=0.34 rad ≈ 19°) makes 3D dome curvature unmistakably visible!
    const orbit = { yaw: 0.56, pitch: 0.34 };
    let playing = false, lastTs = 0;

    /* Exact smooth spherical cap of Gaussian curvature K = kappa (radius R_sphere = 1 / sqrt(kappa)),
     * so kappa = 0 is a flat plane and kappa = 1.5 forms a pronounced 3D dome matching Gauss-Bonnet. */
    function domePt(u, v, kappa) {
      const r = Math.hypot(u, v);
      if (kappa < 1e-4) return [u, v, -0.08];
      const invR = Math.sqrt(kappa);
      const rs = 1.0 / invR;
      const th = Math.min(r * invR, 1.38);
      const thMax = Math.min(1.0 * invR, 1.38);
      const rho = r > 1e-6 ? (rs * Math.sin(th)) / r : 1.0;
      const z = rs * (Math.cos(th) - Math.cos(thMax)) - 0.14;
      return [u * rho, v * rho, z];
    }

    function exactHolonomyRad(kappa, R) {
      if (kappa < 1e-4) return 0.0;
      return 2.0 * Math.PI * (1.0 - Math.cos(R * Math.sqrt(kappa)));
    }

    function drawArrow2D(x0, y0, dx, dy, color, lw) {
      const len = Math.hypot(dx, dy);
      if (len < 1e-3) return;
      const ux = dx / len, uy = dy / len;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x0 + dx, y0 + dy);
      ctx.stroke();
      const ah = 6.5, aw = 3.2;
      ctx.beginPath();
      ctx.moveTo(x0 + dx, y0 + dy);
      ctx.lineTo(x0 + dx - ah * ux + aw * uy, y0 + dy - ah * uy - aw * ux);
      ctx.lineTo(x0 + dx - ah * ux - aw * uy, y0 + dy - ah * uy + aw * ux);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    /* Small face-on 2D tangent-plane compass T_{x0} so angle drift is razor-clear even in side view */
    function drawTangentCompass(cx, cy, holAngleRad, vecColor, showWedge) {
      const r = 24;
      ctx.save();
      ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
      ctx.strokeStyle = "#d1d5db";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Shaded holonomy sector wedge between 0 and holAngleRad
      if (showWedge && Math.abs(holAngleRad) > 0.015) {
        ctx.fillStyle = "rgba(217, 95, 2, 0.18)";
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, r - 4, 0, -holAngleRad, true);
        ctx.closePath();
        ctx.fill();
      }

      // Initial reference vector e1(0) along +x (dashed slate)
      ctx.strokeStyle = "#94a3b8";
      ctx.lineWidth = 1.3;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + r - 4, cy);
      ctx.stroke();
      ctx.setLineDash([]);

      // Transported vector e1(t)
      const dx = (r - 4) * Math.cos(-holAngleRad);
      const dy = (r - 4) * Math.sin(-holAngleRad);
      drawArrow2D(cx, cy, dx, dy, vecColor, 1.9);

      ctx.fillStyle = C_MUTED;
      ctx.font = "10px " + FONT_SANS;
      ctx.textAlign = "center";
      ctx.fillText("T(x₀)", cx, cy + r + 11);
      ctx.restore();
    }

    function drawShadedSurface(cx, cy, kappa, progress, titleParts, isCurved) {
      const yaw = orbit.yaw, pitch = orbit.pitch, scale = 122;
      const U = 0.92;
      const R = 0.62;
      const holRad = exactHolonomyRad(kappa, R);
      const curAngle = progress * holRad;
      const isFlatTarget = isCurved && kappa < 0.005;
      const Lc = isCurved ? (kappa > 1e-4 ? 0.36 / Math.sqrt(kappa) : Infinity) : 0;
      const fullGreen = isCurved && Lc >= Math.SQRT2 * U - 1e-4;
      const accentColor = !isCurved ? C_TEAL : (isFlatTarget ? C_GREEN : C_ORANGE);

      drawRichText(ctx, titleParts, cx, 22, { size: 12.5, weight: "600", align: "center", color: C_INK });

      // Build painter-sorted shaded surface quads over [-U, U]^2
      const N = 14;
      const quads = [];
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N; j++) {
          const u0 = -U + (i / N) * (2 * U), u1 = -U + ((i + 1) / N) * (2 * U);
          const v0 = -U + (j / N) * (2 * U), v1 = -U + ((j + 1) / N) * (2 * U);
          const p00 = domePt(u0, v0, kappa), p10 = domePt(u1, v0, kappa);
          const p11 = domePt(u1, v1, kappa), p01 = domePt(u0, v1, kappa);
          const q00 = project3D(p00, yaw, pitch, cx, cy, scale);
          const q10 = project3D(p10, yaw, pitch, cx, cy, scale);
          const q11 = project3D(p11, yaw, pitch, cx, cy, scale);
          const q01 = project3D(p01, yaw, pitch, cx, cy, scale);
          // Approximate surface normal for gentle Lambertian shading
          const ex = p10[0] - p00[0], ey = p10[1] - p00[1], ez = p10[2] - p00[2];
          const fx = p01[0] - p00[0], fy = p01[1] - p00[1], fz = p01[2] - p00[2];
          let nx = ey * fz - ez * fy, ny = ez * fx - ex * fz, nz = ex * fy - ey * fx;
          const nn = Math.hypot(nx, ny, nz) || 1;
          nx /= nn; ny /= nn; nz /= nn;
          const ndl = Math.max(0.25, Math.min(1.0, 0.35 * nx - 0.35 * ny + 0.86 * nz));
          quads.push({
            pts: [q00, q10, q11, q01],
            z: (q00[2] + q10[2] + q11[2] + q01[2]) * 0.25,
            shade: ndl,
          });
        }
      }
      quads.sort((a, b) => a.z - b.z);

      const gMix = isCurved ? Math.max(0, Math.min(1, 1 - kappa / 0.12)) : 0;
      for (const q of quads) {
        const lum = Math.round(220 + q.shade * 30);
        let rC, gC, bC, strokeCol;
        if (isCurved) {
          rC = Math.min(252, Math.round(lum + 3 - 9 * gMix));
          gC = Math.min(254, Math.round(lum - 3 + 6 * gMix));
          bC = Math.min(250, Math.round(lum - 8 + 5 * gMix));
          const sr = Math.round(180 + (27 - 180) * gMix);
          const sg = Math.round(145 + (127 - 145) * gMix);
          const sb = Math.round(120 + (92 - 120) * gMix);
          strokeCol = "rgba(" + sr + "," + sg + "," + sb + ",0.27)";
        } else {
          rC = Math.min(250, lum - 2);
          gC = Math.min(252, lum + 2);
          bC = Math.min(254, lum + 5);
          strokeCol = "rgba(100, 140, 155, 0.25)";
        }
        ctx.fillStyle = "rgb(" + rC + "," + gC + "," + bC + ")";
        ctx.strokeStyle = strokeCol;
        ctx.lineWidth = 0.65;
        ctx.beginPath();
        ctx.moveTo(q.pts[0][0], q.pts[0][1]);
        ctx.lineTo(q.pts[1][0], q.pts[1][1]);
        ctx.lineTo(q.pts[2][0], q.pts[2][1]);
        ctx.lineTo(q.pts[3][0], q.pts[3][1]);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }

      // Coherence region D(L_c) = { (u,v) in [-U, U]^2 : r <= L_c }, smoothly filling the entire manifold as kappa -> 0
      if (isCurved) {
        const angles = [];
        const samples = 96;
        for (let i = 0; i < samples; i++) angles.push((i / samples) * Math.PI * 2);
        // Exact square corners
        angles.push(Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75);
        // Exact circle-box intersection angles when U < L_c < sqrt(2)*U
        if (Lc > U && Lc < Math.SQRT2 * U) {
          const alpha = Math.acos(Math.min(1, U / Lc));
          angles.push(
            alpha, Math.PI * 0.5 - alpha, Math.PI * 0.5 + alpha, Math.PI - alpha,
            Math.PI + alpha, Math.PI * 1.5 - alpha, Math.PI * 1.5 + alpha, Math.PI * 2 - alpha
          );
        }
        angles.sort((a, b) => a - b);
        const uniq = [];
        for (const a of angles) {
          if (uniq.length === 0 || a - uniq[uniq.length - 1] > 1e-4) uniq.push(a);
        }

        const rBox = (ang) => U / Math.max(Math.abs(Math.cos(ang)), Math.abs(Math.sin(ang)));
        const polyPts = uniq.map((ang) => {
          const r = Math.min(Lc, rBox(ang));
          return project3D(domePt(r * Math.cos(ang), r * Math.sin(ang), kappa), yaw, pitch, cx, cy, scale);
        });

        ctx.save();
        ctx.fillStyle = "rgba(27, 127, 92, 0.22)";
        ctx.beginPath();
        for (let i = 0; i < polyPts.length; i++) {
          if (i === 0) ctx.moveTo(polyPts[i][0], polyPts[i][1]);
          else ctx.lineTo(polyPts[i][0], polyPts[i][1]);
        }
        ctx.closePath();
        ctx.fill();

        // Stroke dashed circular frontier where L_c lies inside the manifold, or subtle green perimeter when global
        ctx.strokeStyle = fullGreen ? "rgba(27, 127, 92, 0.65)" : C_GREEN;
        ctx.lineWidth = fullGreen ? 1.4 : 1.65;
        ctx.setLineDash([4, 3]);
        if (fullGreen) {
          ctx.stroke();
        } else {
          ctx.beginPath();
          let penDown = false;
          for (let i = 0; i < uniq.length; i++) {
            const j = (i + 1) % uniq.length;
            const a0 = uniq[i], a1 = j === 0 ? uniq[0] + Math.PI * 2 : uniq[j];
            const mid = 0.5 * (a0 + a1);
            if (Lc <= U + 1e-6 || Lc < rBox(mid) - 1e-5) {
              if (!penDown) { ctx.moveTo(polyPts[i][0], polyPts[i][1]); penDown = true; }
              ctx.lineTo(polyPts[j][0], polyPts[j][1]);
            } else {
              penDown = false;
            }
          }
          ctx.stroke();
        }
        ctx.restore();
      }

      // Closed loop gamma (full subtle track + traversed solid arc)
      ctx.save();
      ctx.strokeStyle = "rgba(54, 54, 54, 0.25)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let i = 0; i <= 72; i++) {
        const a = (i / 72) * Math.PI * 2;
        const [px, py] = project3D(domePt(R * Math.cos(a), R * Math.sin(a), kappa), yaw, pitch, cx, cy, scale);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();

      const steps = Math.max(1, Math.round(progress * 72));
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const a = (i / 72) * Math.PI * 2;
        const [px, py] = project3D(domePt(R * Math.cos(a), R * Math.sin(a), kappa), yaw, pitch, cx, cy, scale);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.restore();

      const drawFrameOnDome = (u, v, rotAng, col1, col2, alpha) => {
        const eps = 0.25;
        const [px, py] = project3D(domePt(u, v, kappa), yaw, pitch, cx, cy, scale);
        const du1 = eps * Math.cos(rotAng), dv1 = eps * Math.sin(rotAng);
        const du2 = -eps * Math.sin(rotAng), dv2 = eps * Math.cos(rotAng);
        const [px1, py1] = project3D(domePt(u + du1, v + dv1, kappa), yaw, pitch, cx, cy, scale);
        const [px2, py2] = project3D(domePt(u + du2, v + dv2, kappa), yaw, pitch, cx, cy, scale);
        ctx.save();
        ctx.globalAlpha = alpha;
        drawArrow2D(px, py, px1 - px, py1 - py, col1, alpha < 0.7 ? 1.5 : 2.3);
        drawArrow2D(px, py, px2 - px, py2 - py, col2, alpha < 0.7 ? 1.5 : 2.1);
        ctx.restore();
      };

      // Ghost initial frame at x0 = (R, 0)
      drawFrameOnDome(R, 0, 0.0, "#64748b", "#94a3b8", 0.55);

      // Moving parallel-transported frame
      const curA = progress * Math.PI * 2;
      const curU = R * Math.cos(curA), curV = R * Math.sin(curA);
      drawFrameOnDome(curU, curV, curAngle, accentColor, C_INK, 1.0);

      // Basepoint x0 and moving dot
      const [x0, y0] = project3D(domePt(R, 0, kappa), yaw, pitch, cx, cy, scale);
      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = C_INK;
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(x0, y0, 3.8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

      const [mx, my] = project3D(domePt(curU, curV, kappa), yaw, pitch, cx, cy, scale);
      ctx.fillStyle = accentColor;
      ctx.beginPath(); ctx.arc(mx, my, 4.4, 0, Math.PI * 2); ctx.fill();

      // Face-on tangent compass in top-right of each panel
      drawTangentCompass(cx + 144, 62, curAngle, accentColor, isCurved && !isFlatTarget);

      // Concise single-line panel caption with typographic subscripts
      if (!isCurved) {
        drawRichText(ctx, [{ t: "Closed-loop drift: 0.0° (flat reference)" }], cx, H - 12, { size: 11, weight: "400", align: "center", color: C_MUTED });
      } else if (isFlatTarget) {
        drawRichText(ctx, [
          { t: "Holonomy |θ| = 0.00 rad (0.0°)   |   L" }, { t: "c", sub: true }, { t: " = ∞ (global)" }
        ], cx, H - 12, { size: 11, weight: "400", align: "center", color: C_MUTED });
      } else {
        const deg = (curAngle * 180 / Math.PI).toFixed(1);
        drawRichText(ctx, [
          { t: "Holonomy |θ| = " + curAngle.toFixed(2) + " rad (" + deg + "°)   |   L" }, { t: "c", sub: true }, { t: " ≈ " + Lc.toFixed(2) }
        ], cx, H - 12, { size: 11, weight: "400", align: "center", color: C_MUTED });
      }
    }

    function render() {
      const kappa = parseFloat(kSlider.value);
      const prog = parseFloat(tSlider.value);
      kVal.textContent = kappa.toFixed(2);
      tVal.textContent = Math.round(prog * 100) + "%";

      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, W, H);

      ctx.strokeStyle = "#eceff3";
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(W / 2, 16); ctx.lineTo(W / 2, H - 16); ctx.stroke();

      const leftTitle = [{ t: "Flat Reference M" }, { t: "A", sub: true }, { t: " (κ = 0)" }];
      const rightTitle = kappa < 0.005
        ? [{ t: "Congruent Manifold M" }, { t: "B", sub: true }, { t: " (κ = 0.00)" }]
        : [{ t: "Curved Manifold M" }, { t: "B", sub: true }, { t: " (κ = " + kappa.toFixed(2) + ")" }];
      drawShadedSurface(W * 0.24, H * 0.60, 0.0, prog, leftTitle, false);
      drawShadedSurface(W * 0.74, H * 0.60, kappa, prog, rightTitle, true);

      const deg = (exactHolonomyRad(kappa, 0.62) * 180 / Math.PI).toFixed(1);
      const lc = kappa >= 0.005 ? (0.36 / Math.sqrt(kappa)).toFixed(2) : "∞";
      if (readout) {
        readout.innerHTML = kappa < 0.005
          ? "<strong>Regime 1 (Flat / Congruent):</strong> |Δκ| = 0 &nbsp;|&nbsp; Frame drift: <strong>0.0°</strong> &nbsp;|&nbsp; Safe single-rotation zone: <strong>L<sub>c</sub><sup>rel</sup> = ∞ (M = 1)</strong>."
          : "<strong>Regime 4 (Intrinsic Curvature, Δκ ≠ 0):</strong> Spherical-cap Gauss–Bonnet drift: <strong>" + deg + "°</strong> &nbsp;|&nbsp; Green safe zone: <strong>L<sub>c</sub><sup>rel</sup> ≈ " + lc + "</strong> &nbsp;|&nbsp; Drag to orbit.";
      }
    }

    function tick(ts) {
      if (!playing) return;
      if (!lastTs) lastTs = ts;
      const dt = (ts - lastTs) / 1000;
      lastTs = ts;
      let next = parseFloat(tSlider.value) + dt * 0.34;
      if (next >= 1.0) {
        next = 1.0;
        playing = false;
        playBtn.innerHTML = '<span class="icon is-small"><i class="fas fa-play"></i></span><span>Walk</span>';
      }
      tSlider.value = next.toFixed(3);
      render();
      if (playing) requestAnimationFrame(tick);
    }

    viewBtns.forEach((b) => {
      b.addEventListener("click", () => {
        const v = b.dataset.holView;
        if (v === "side") { orbit.yaw = 0.56; orbit.pitch = 0.34; }
        else { orbit.yaw = 0.52; orbit.pitch = 1.08; }
        viewBtns.forEach((x) => {
          x.classList.toggle("is-dark", x === b);
          x.classList.toggle("is-light", x !== b);
        });
        render();
      });
    });

    kSlider.addEventListener("input", render);
    tSlider.addEventListener("input", () => { playing = false; render(); });
    playBtn.addEventListener("click", () => {
      if (playing) {
        playing = false;
        playBtn.innerHTML = '<span class="icon is-small"><i class="fas fa-play"></i></span><span>Walk</span>';
      } else {
        if (parseFloat(tSlider.value) >= 0.99) tSlider.value = "0";
        playing = true;
        lastTs = 0;
        playBtn.innerHTML = '<span class="icon is-small"><i class="fas fa-pause"></i></span><span>Pause</span>';
        requestAnimationFrame(tick);
      }
    });

    attachOrbit(canvas, orbit, render, 0.12, 1.38);
    render();
  }

  /* =========================================================================
   * DEMO 2: Live 3D Piecewise Rotation & Unseen-Region Estimation (West -> East)
   * ========================================================================= */
  function initFGWRotationDemo(fgw) {
    const c3d = document.getElementById("fgw-3d-canvas");
    const cmap = document.getElementById("fgw-map-canvas");
    if (!c3d || !cmap || !fgw) return;

    const btns = Array.from(document.querySelectorAll("[data-fgw-stage]"));
    const playBtn = document.getElementById("fgw-play");
    const statsEl = document.getElementById("fgw-stats");

    // Exact 7:5 logical ratio matching the is-7 / is-5 grid so bottom borders align pixel-for-pixel
    const W3 = 434, H3 = 310;
    const WM = 310, HM = 310;
    const ctx3 = setupHiDPI(c3d, W3, H3);
    const ctxM = setupHiDPI(cmap, WM, HM);

    const stageKeys = ["raw", "global", "fgw4", "fgw64", "pg64"];
    const stageLabels = [
      "Raw Unaligned",
      "West Prior R₀ (Global-SO, M = 1)",
      "Sinkhorn-EM / FGW (M = 4, SO)",
      "Sinkhorn-EM / FGW (M = 64, SO)",
      "Sinkhorn-EM / FGW (M = 64, Polar-Geodesic)"
    ];

    const orbit = { yaw: 0.65, pitch: 0.42 };
    let curPos = 1.0;
    let targetPos = 1.0;
    let animStart = null, animFrom = 1.0, animDur = 750;
    let autoPlay = false;

    // Warm ochre/terracotta tone-on-tone palette (never collides with target teal #007288)
    const chartPalette = [
      "#d95f02", "#b85014", "#e07a38", "#9e472a", "#c97a2b", "#d46a43"
    ];

    function interpPts(pos) {
      const i0 = Math.max(0, Math.min(stageKeys.length - 1, Math.floor(pos)));
      const i1 = Math.max(0, Math.min(stageKeys.length - 1, Math.ceil(pos)));
      const a = easeInOutCubic(pos - i0);
      const p0 = fgw.pts3d[stageKeys[i0]];
      const p1 = fgw.pts3d[stageKeys[i1]];
      const out = new Array(p0.length);
      for (let i = 0; i < p0.length; i++) out[i] = slerpPt3D(p0[i], p1[i], a);
      return out;
    }

    function draw3D() {
      ctx3.clearRect(0, 0, W3, H3);
      ctx3.fillStyle = "#ffffff";
      ctx3.fillRect(0, 0, W3, H3);

      const cx = W3 * 0.5, cy = H3 * 0.53, scale = 112;
      drawUnitSphereWireframe(ctx3, orbit.yaw, orbit.pitch, cx, cy, scale);

      const tgt = fgw.pts3d.target;
      const cur = interpPts(curPos);

      ctx3.save();
      ctx3.lineWidth = 0.85;
      for (let i = 0; i < tgt.length; i += 2) {
        const a = project3D(cur[i], orbit.yaw, orbit.pitch, cx, cy, scale);
        const b = project3D(tgt[i], orbit.yaw, orbit.pitch, cx, cy, scale);
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        ctx3.strokeStyle = d > 22 ? "rgba(192, 57, 43, 0.28)" : "rgba(27, 127, 92, 0.22)";
        ctx3.beginPath(); ctx3.moveTo(a[0], a[1]); ctx3.lineTo(b[0], b[1]); ctx3.stroke();
      }
      ctx3.restore();

      const items = [];
      for (let i = 0; i < tgt.length; i++) {
        const pt = project3D(tgt[i], orbit.yaw, orbit.pitch, cx, cy, scale);
        items.push({ x: pt[0], y: pt[1], z: pt[2], col: C_TEAL, r: 2.3, kind: "t" });
        const ps = project3D(cur[i], orbit.yaw, orbit.pitch, cx, cy, scale);
        const cCol = curPos >= 1.6 ? chartPalette[fgw.charts[i] % chartPalette.length] : C_ORANGE;
        items.push({ x: ps[0], y: ps[1], z: ps[2], col: cCol, r: 2.7, kind: "s" });
      }
      items.sort((u, v) => u.z - v.z);
      for (const it of items) {
        ctx3.fillStyle = it.col;
        ctx3.globalAlpha = it.kind === "t" ? 0.55 : 0.92;
        ctx3.beginPath(); ctx3.arc(it.x, it.y, it.r, 0, Math.PI * 2); ctx3.fill();
      }
      ctx3.globalAlpha = 1.0;

      ctx3.fillStyle = C_INK;
      ctx3.font = "600 12px " + FONT_SANS;
      ctx3.textAlign = "left";
      ctx3.fillText("Unseen East 3D Manifold (Drag to Orbit)", 10, 20);
      drawLegendRow(ctx3, 10, H3 - 10, [
        { color: C_TEAL, label: "Target DINOv2-L (East)" },
        { color: C_ORANGE, label: "Aligned DINOv3-L Charts" }
      ]);
    }

    function drawMap() {
      ctxM.clearRect(0, 0, WM, HM);
      ctxM.fillStyle = "#ffffff";
      ctxM.fillRect(0, 0, WM, HM);

      const allXY = fgw.xy_west.concat(fgw.xy_east);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const p of allXY) {
        if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
        if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
      }
      let maxWestX = -Infinity, minEastX = Infinity;
      for (const p of fgw.xy_west) if (p[0] > maxWestX) maxWestX = p[0];
      for (const p of fgw.xy_east) if (p[0] < minEastX) minEastX = p[0];
      const splitWorldX = 0.5 * (maxWestX + minEastX);

      const pad = 28;
      const sx = (WM - 2 * pad) / Math.max(maxX - minX, 1);
      const sy = (HM - 2 * pad - 24) / Math.max(maxY - minY, 1);
      const sc = Math.min(sx, sy);
      const ox = WM * 0.5 - ((minX + maxX) * 0.5) * sc;
      const oy = HM * 0.54 + ((minY + maxY) * 0.5) * sc;
      const toXY = (p) => [ox + p[0] * sc, oy - p[1] * sc];
      const splitPx = ox + splitWorldX * sc;

      ctxM.save();
      ctxM.strokeStyle = "#cbd5e1";
      ctxM.setLineDash([4, 3]);
      ctxM.lineWidth = 1;
      ctxM.beginPath(); ctxM.moveTo(splitPx, 30); ctxM.lineTo(splitPx, HM - 26); ctxM.stroke();
      ctxM.restore();

      ctxM.fillStyle = "#cbd5e1";
      for (const p of fgw.xy_west) {
        const [x, y] = toXY(p);
        ctxM.beginPath(); ctxM.arc(x, y, 2.2, 0, Math.PI * 2); ctxM.fill();
      }

      const sIdx = Math.round(curPos);
      const hits = fgw.hits[stageKeys[sIdx]];
      for (let i = 0; i < fgw.xy_east.length; i++) {
        const [x, y] = toXY(fgw.xy_east[i]);
        ctxM.fillStyle = hits[i] ? C_GREEN : C_RED;
        ctxM.beginPath(); ctxM.arc(x, y, 2.8, 0, Math.PI * 2); ctxM.fill();
      }

      ctxM.fillStyle = C_INK;
      ctxM.font = "600 12px " + FONT_SANS;
      ctxM.textAlign = "center";
      ctxM.fillText("3.6 km Loop (West → Unseen East)", WM * 0.5, 20);
      ctxM.font = "10.5px " + FONT_SANS;
      ctxM.fillStyle = C_MUTED; ctxM.fillText("West (Prior R₀)", Math.max(54, splitPx - 54), 42);
      ctxM.fillStyle = C_INK;   ctxM.fillText("East (0 Pairs)", Math.min(WM - 54, splitPx + 54), 42);
      drawLegendRow(ctxM, 14, HM - 10, [
        { color: C_GREEN, label: "Hit (<10 m)" },
        { color: C_RED, label: "Miss" }
      ]);
    }

    function updateUI() {
      const sIdx = Math.round(curPos);
      const key = stageKeys[sIdx];
      btns.forEach((b, idx) => {
        b.classList.toggle("is-dark", idx === sIdx);
        b.classList.toggle("is-light", idx !== sIdx);
      });
      if (statsEl) {
        statsEl.innerHTML =
          "<strong>" + stageLabels[sIdx] + "</strong>" +
          " &nbsp;|&nbsp; Unseen East R@1: <strong style='color:" + (fgw.r1[key] >= 80 ? C_GREEN : C_RED) + ";'>" + fgw.r1[key].toFixed(1) + "%</strong>" +
          " &nbsp;|&nbsp; East calibration pairs: <strong>0</strong>";
      }
    }

    function renderAll() { draw3D(); drawMap(); updateUI(); }

    function animateTo(idx) {
      animFrom = curPos;
      targetPos = idx;
      animStart = performance.now();
      function step(now) {
        const t = Math.min(1, (now - animStart) / animDur);
        curPos = animFrom + (targetPos - animFrom) * t;
        renderAll();
        if (t < 1) {
          requestAnimationFrame(step);
        } else if (autoPlay) {
          if (targetPos < stageKeys.length - 1) {
            setTimeout(() => { if (autoPlay) animateTo(targetPos + 1); }, 600);
          } else {
            autoPlay = false;
            playBtn.innerHTML = '<span class="icon is-small"><i class="fas fa-play"></i></span><span>Play</span>';
          }
        }
      }
      requestAnimationFrame(step);
    }

    btns.forEach((b) => {
      b.addEventListener("click", () => {
        autoPlay = false;
        playBtn.innerHTML = '<span class="icon is-small"><i class="fas fa-play"></i></span><span>Play</span>';
        animateTo(parseInt(b.dataset.fgwStage, 10));
      });
    });

    playBtn.addEventListener("click", () => {
      if (autoPlay) {
        autoPlay = false;
        playBtn.innerHTML = '<span class="icon is-small"><i class="fas fa-play"></i></span><span>Play</span>';
      } else {
        autoPlay = true;
        playBtn.innerHTML = '<span class="icon is-small"><i class="fas fa-pause"></i></span><span>Pause</span>';
        curPos = 0;
        renderAll();
        setTimeout(() => { if (autoPlay) animateTo(1); }, 300);
      }
    });

    attachOrbit(c3d, orbit, renderAll);
    renderAll();
  }

  /* =========================================================================
   * DEMO 3: Interactive 6x6 Hub Matrix + Live 3D Hub Rotation + Night Slider
   * ========================================================================= */
  function initHubRotationDemo(hub, atten) {
    const matEl = document.getElementById("hub-matrix-container");
    const c3d = document.getElementById("hub-3d-canvas");
    const tSlider = document.getElementById("hub-rot-slider");
    const animBtn = document.getElementById("hub-rot-play");
    const infoEl = document.getElementById("hub-pair-info");
    if (!matEl || !c3d || !hub) return;

    const W = 400, H = 305;
    const ctx = setupHiDPI(c3d, W, H);
    const orbit = { yaw: 0.72, pitch: 0.36 };
    let selA = 4, selB = 1; // Mink3D -> DINOv2 (91.6%, 0 direct pairs)
    let rotT = 1.0;

    const names = hub.names;
    const tbl = document.createElement("table");
    tbl.className = "hub-mat";
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    hr.innerHTML = "<th>Q\\DB</th>" + names.map((n) => "<th>" + n + "</th>").join("");
    thead.appendChild(hr);
    tbl.appendChild(thead);

    const tbody = document.createElement("tbody");
    const cells = [];
    for (let i = 0; i < names.length; i++) {
      const tr = document.createElement("tr");
      const th = document.createElement("th");
      th.textContent = names[i];
      tr.appendChild(th);
      cells[i] = [];
      for (let j = 0; j < names.length; j++) {
        const td = document.createElement("td");
        const val = hub.matrix[i][j];
        td.textContent = val.toFixed(1);
        const norm = Math.max(0, Math.min(1, (val - 55) / 45));
        // Harmonized brand Teal ramp matching fig1/fig4 and site data bars
        const r = Math.round(242 - norm * (242 - 0));
        const g = Math.round(248 - norm * (248 - 104));
        const b = Math.round(250 - norm * (250 - 126));
        td.style.background = "rgb(" + r + "," + g + "," + b + ")";
        td.style.color = val >= 78 ? "#ffffff" : "#111827";
        if (i === 1 && j >= 1) td.style.borderTop = "2px dashed #d95f02";
        if (j === 1 && i >= 1) td.style.borderLeft = "2px dashed #d95f02";
        td.title = names[i] + " → " + names[j] + " (" + val.toFixed(1) + "% R@1)";
        td.addEventListener("click", () => { selA = i; selB = j; triggerHubAnimation(); });
        tr.appendChild(td);
        cells[i][j] = td;
      }
      tbody.appendChild(tr);
    }
    tbl.appendChild(tbody);
    matEl.innerHTML = "";
    matEl.appendChild(tbl);

    function lerpCloud(nat, al, t) {
      const a = easeInOutCubic(t);
      const out = new Array(nat.length);
      for (let i = 0; i < nat.length; i++) out[i] = slerpPt3D(nat[i], al[i], a);
      return out;
    }

    function renderHub() {
      for (let i = 0; i < names.length; i++) {
        for (let j = 0; j < names.length; j++) {
          cells[i][j].classList.toggle("is-selected", i === selA && j === selB);
        }
      }

      const nameA = names[selA], nameB = names[selB];
      const val = hub.matrix[selA][selB];
      const zeroDirect = (selA > 0 && selB > 0 && selA !== selB);

      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, W, H);

      const cx = W * 0.5, cy = H * 0.53, scale = 108;
      drawUnitSphereWireframe(ctx, orbit.yaw, orbit.pitch, cx, cy, scale);

      const hubPts = hub.encoders["DINOv3*"].aligned3d;
      ctx.save();
      ctx.fillStyle = "#d1d5db";
      for (let i = 0; i < hubPts.length; i++) {
        const [x, y] = project3D(hubPts[i], orbit.yaw, orbit.pitch, cx, cy, scale);
        ctx.beginPath(); ctx.arc(x, y, 1.8, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();

      const encA = hub.encoders[nameA];
      const encB = hub.encoders[nameB];
      const ptsA = lerpCloud(encA.native3d, encA.aligned3d, rotT);
      const ptsB = lerpCloud(encB.native3d, encB.aligned3d, rotT);

      ctx.save();
      ctx.lineWidth = 0.75;
      for (let i = 0; i < ptsA.length; i += 2) {
        const pa = project3D(ptsA[i], orbit.yaw, orbit.pitch, cx, cy, scale);
        const pb = project3D(ptsB[i], orbit.yaw, orbit.pitch, cx, cy, scale);
        ctx.strokeStyle = rotT > 0.75 ? "rgba(27, 127, 92, 0.22)" : "rgba(148, 163, 184, 0.24)";
        ctx.beginPath(); ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pb[0], pb[1]); ctx.stroke();
      }
      ctx.restore();

      const items = [];
      for (let i = 0; i < ptsA.length; i++) {
        const pa = project3D(ptsA[i], orbit.yaw, orbit.pitch, cx, cy, scale);
        items.push({ x: pa[0], y: pa[1], z: pa[2], col: C_TEAL, r: 2.6 });
        if (selA !== selB) {
          const pb = project3D(ptsB[i], orbit.yaw, orbit.pitch, cx, cy, scale);
          items.push({ x: pb[0], y: pb[1], z: pb[2], col: C_ORANGE, r: 2.6 });
        }
      }
      items.sort((u, v) => u.z - v.z);
      for (const it of items) {
        ctx.fillStyle = it.col;
        ctx.beginPath(); ctx.arc(it.x, it.y, it.r, 0, Math.PI * 2); ctx.fill();
      }

      drawRichText(ctx, [
        { t: nameA + " → " + nameB + " on Hub M" }, { t: "*", sup: true }, { t: " (Drag to Orbit)" }
      ], 10, 20, { size: 12, weight: "600", align: "left", color: C_INK });

      const leg = [{ color: C_TEAL, label: nameA }];
      if (selA !== selB) leg.push({ color: C_ORANGE, label: nameB });
      leg.push({ color: "#9ca3af", label: "Hub M*" });
      drawLegendRow(ctx, 10, H - 10, leg);

      if (infoEl) {
        const pairTag = zeroDirect
          ? "<strong style='color:" + C_ORANGE + ";'>0 direct pairs</strong> (via hub chart composition)"
          : (selA === selB ? "Same-encoder on M<sup>*</sup>" : "Hub-paired atlas (N−1)");
        const valCol = val >= 75 ? C_GREEN : C_INK;
        infoEl.innerHTML =
          "<strong>" + nameA + " → " + nameB + ":</strong> " +
          "<strong style='color:" + valCol + ";'>" + val.toFixed(1) + "% R@1</strong>" +
          " &nbsp;|&nbsp; " + pairTag +
          " &nbsp;|&nbsp; cond = <strong>1.0</strong> (Latent-SO)";
      }
    }

    function triggerHubAnimation() {
      const start = performance.now(), dur = 1050;
      rotT = 0;
      tSlider.value = "0";
      renderHub();
      function step(now) {
        rotT = Math.min(1, (now - start) / dur);
        tSlider.value = rotT.toFixed(3);
        renderHub();
        if (rotT < 1) requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    }

    tSlider.addEventListener("input", () => { rotT = parseFloat(tSlider.value); renderHub(); });
    animBtn.addEventListener("click", triggerHubAnimation);
    attachOrbit(c3d, orbit, renderHub);
    renderHub();

    /* Part B: Real Photometric Attenuation Slider (Raw vs. 1/β Gain, λ_d = 0.05) */
    const aSlider = document.getElementById("atten-slider");
    const aImg = document.getElementById("atten-img");
    const aLabel = document.getElementById("atten-label");
    const aBars = document.getElementById("atten-bars");
    const aModeBtns = Array.from(document.querySelectorAll("[data-atten-mode]"));
    let attenMode = "raw";
    if (aSlider && aImg && atten) {
      function renderAtten() {
        const idx = parseInt(aSlider.value, 10);
        const beta = atten.betas[idx];
        const isGC = attenMode === "gc";
        const ent = isGC ? atten.entropy_gc[idx] : atten.entropy_raw[idx];
        aImg.src = "./static/images/atten_" + idx + ".jpg";
        aImg.style.filter = isGC && beta < 1.0
          ? "brightness(" + Math.min(3.2, 1.0 / Math.sqrt(beta)).toFixed(2) + ") contrast(1.12)"
          : "none";
        let regime;
        if (beta <= 0.015) {
          regime = "<strong style='color:" + C_RED + ";'>Physical null-space</strong> (collapses even with 1/β gain)";
        } else if (beta <= 0.085) {
          regime = "<strong style='color:" + C_ORANGE + ";'>Exposure-limited</strong> (1/β gain restores DINOv3 & HOG)";
        } else {
          regime = "<strong style='color:" + C_TEAL + ";'>Daylight (encoder-limited)</strong>";
        }
        aLabel.innerHTML =
          "β = <strong>" + beta.toFixed(2) + "</strong> &nbsp;|&nbsp; " +
          (isGC ? "1/β Gain Entropy" : "Raw Entropy") + ": <strong>" + ent.toFixed(2) + " b/px</strong> &nbsp;|&nbsp; " + regime;

        const mlArr = isGC ? atten.megaloc_gc : atten.megaloc_raw;
        const dnArr = isGC ? atten.dinov3_gc : atten.dinov3_raw;
        const hgArr = isGC ? atten.hog_gc : atten.hog_raw;
        const rows = [
          { name: "MegaLoc → 3D", val: mlArr[idx], col: C_TEAL },
          { name: "DINOv3-L → 3D", val: dnArr[idx], col: C_STEEL },
          { name: "HOG-Color → 3D", val: hgArr[idx], col: C_ORANGE },
          { name: "Night 3D (SC-FFT)", val: atten.night_3d_scfft, col: C_GREEN },
        ];
        aBars.innerHTML = rows.map((r) =>
          '<div class="atten-row">' +
            '<div class="atten-name">' + r.name + '</div>' +
            '<div class="atten-track"><div class="atten-fill" style="width:' + Math.max(1, r.val) + '%; background:' + r.col + ';"></div></div>' +
            '<div class="atten-num">' + r.val.toFixed(1) + '%</div>' +
          '</div>'
        ).join("");
      }
      aModeBtns.forEach((b) => {
        b.addEventListener("click", () => {
          attenMode = b.dataset.attenMode;
          aModeBtns.forEach((x) => {
            x.classList.toggle("is-dark", x === b);
            x.classList.toggle("is-light", x !== b);
          });
          renderAtten();
        });
      });
      aSlider.addEventListener("input", renderAtten);
      renderAtten();
    }
  }

  /* =========================================================================
   * GEOMETRIC AUDIT WIDGETS: 12-FM Viewpoint Leaderboard & 3-Way Error Decomp
   * ========================================================================= */
  function initInsightWidgets() {
    const lbEl = document.getElementById("fm-leaderboard");
    const legEl = document.getElementById("fm-lb-legend");
    const readEl = document.getElementById("fm-lb-readout");
    const metricBtns = Array.from(document.querySelectorAll("[data-fm-metric]"));

    const FAM_COL = {
      ssl: C_TEAL,
      depth: C_STEEL,
      contr: C_ORANGE,
      masked: "#64748b",
      rescue: C_GREEN,
    };

    // Exact padding-free 14x14 S1 Courtyard audit (Supplementary Table S2d)
    const FM_DATA = [
      { name: "DINOv2-B",          fam: "ssl",    kappa: 4.31,  area: 0.831, rough: 0.0258, note: "Flattest & widest FM (96× depth expansion)" },
      { name: "DINOv2-S",          fam: "ssl",    kappa: 5.28,  area: 0.731, rough: 0.0226, note: "Compact SSL ViT (+1 model in Table S2d)" },
      { name: "ConvNeXt-L-DINOv3", fam: "ssl",    kappa: 6.93,  area: 0.816, rough: 0.0396, note: "2.2× wider feature-surface area than ConvNeXt-CLIP" },
      { name: "DINOv3-B",          fam: "ssl",    kappa: 7.13,  area: 0.611, rough: 0.0268, note: "SSL ViT" },
      { name: "DepthAnythingV2-B", fam: "depth",  kappa: 7.55,  area: 0.348, rough: 0.0177, note: "Second-smoothest local cell roughness" },
      { name: "DINOv2-L",          fam: "ssl",    kappa: 7.93,  area: 0.604, rough: 0.0291, note: "SSL ViT-Large" },
      { name: "DINOv3-L",          fam: "ssl",    kappa: 9.62,  area: 0.378, rough: 0.0268, note: "6-modality Canonical-Hub anchor" },
      { name: "ConvNeXt-L-CLIP",   fam: "contr",  kappa: 10.76, area: 0.375, rough: 0.0247, note: "Identical ConvNeXt-L backbone, CLIP loss" },
      { name: "MAE-ViT-L",         fam: "masked", kappa: 12.20, area: 0.166, rough: 0.0171, note: "Post-LN patch_mean 12.20 (pre-LN L24 spikes to 47.65)" },
      { name: "CLIP-ViT-L",        fam: "contr",  kappa: 22.29, area: 0.237, rough: 0.0352, note: "Contrastive projection head" },
      { name: "SigLIP-SO400M",     fam: "contr",  kappa: 42.45, area: 0.122, rough: 0.0311, note: "Recovered +53.2 pp (<5° ResMLP) at L9" },
      { name: "SigLIP2-SO400M",    fam: "contr",  kappa: 56.74, area: 0.107, rough: 0.0445, note: "13.2× curvier than DINOv2-B at pooler" },
    ];

    // Exact Table S2e test-free Q1-Q3 layer selection -> unseen Q4 (<5 deg, K=16 ResMLP, N_q=169)
    const RESCUE_DATA = [
      { name: "CNX-DN3 → CLIP-L",   defV: 22.5, selV: 82.8, layers: "stage1 / L8" },
      { name: "MAE-L → SigLIP2",    defV: 33.7, selV: 88.2, layers: "L16 / L9" },
      { name: "DINOv2-B → SigLIP",  defV: 38.5, selV: 91.7, layers: "L8 / L9" },
      { name: "DINOv3-B → SigLIP",  defV: 35.5, selV: 71.0, layers: "L4 / L9" },
      { name: "CNX-CLIP → DINOv3",  defV: 45.6, selV: 45.6, layers: "kept default" },
    ];

    function renderFMLeaderboard(mode) {
      if (!lbEl) return;
      lbEl.classList.toggle("is-rescue", mode === "rescue");
      if (mode === "rescue") {
        lbEl.innerHTML = RESCUE_DATA.map((r) => {
          const gain = r.selV - r.defV;
          const sign = gain > 0 ? "+" + gain.toFixed(1) + " pp" : "0.0 pp";
          return (
            '<div class="lb-row">' +
              '<div class="lb-name" title="' + r.name + ' (' + r.layers + ')"><span class="lb-dot" style="background:' + FAM_COL.rescue + ';"></span>' + r.name + '</div>' +
              '<div class="lb-track">' +
                '<div class="lb-fill" style="width:' + r.selV.toFixed(1) + '%; background:rgba(27,127,92,0.82); position:relative;">' +
                  '<div style="position:absolute;left:0;top:0;bottom:0;width:' + ((r.defV / Math.max(r.selV, 1)) * 100).toFixed(1) + '%;background:#94a3b8;"></div>' +
                '</div>' +
              '</div>' +
              '<div class="lb-val">' + r.defV.toFixed(1) + '→' + r.selV.toFixed(1) + '% <span class="lb-sub">(' + sign + ')</span></div>' +
            '</div>'
          );
        }).join("");
        if (legEl) {
          legEl.innerHTML =
            '<span><span class="lb-dot" style="background:#94a3b8;"></span>Default head</span>' +
            '<span><span class="lb-dot" style="background:' + C_GREEN + ';"></span>Selected low-holonomy block (0 test views, &lt;5° ResMLP)</span>';
        }
        if (readEl) {
          readEl.innerHTML = "Unseen-Q<sub>4</sub> &lt;5° viewpoint accuracy (K=16 ResMLP, N<sub>q</sub>=169) rises <strong>+35.5 to +60.3 pp</strong> via intermediate blocks (<code>stage1</code>/<code>L8</code>/<code>L9</code>/<code>L16</code>; exact R@1 rises 4.7%→24.3% on CNX-DN3→CLIP-L).";
        }
        return;
      }

      const sorted = FM_DATA.slice();
      if (mode === "kappa") sorted.sort((a, b) => a.kappa - b.kappa);
      else if (mode === "area") sorted.sort((a, b) => b.area - a.area);
      else sorted.sort((a, b) => a.rough - b.rough);

      const maxVal = mode === "kappa" ? 60.0 : (mode === "area" ? 0.88 : 0.048);
      lbEl.innerHTML = sorted.map((m, idx) => {
        const val = mode === "kappa" ? m.kappa : (mode === "area" ? m.area : m.rough);
        const pct = Math.max(3, Math.min(100, (val / maxVal) * 100));
        const txt = mode === "kappa"
          ? m.kappa.toFixed(2)
          : (mode === "area" ? m.area.toFixed(3) : m.rough.toFixed(4) + ' rad');
        return (
          '<div class="lb-row" data-fm-idx="' + idx + '" style="cursor:pointer;">' +
            '<div class="lb-name"><span class="lb-dot" style="background:' + FAM_COL[m.fam] + ';"></span>' + m.name + '</div>' +
            '<div class="lb-track"><div class="lb-fill" style="width:' + pct.toFixed(1) + '%; background:' + FAM_COL[m.fam] + ';"></div></div>' +
            '<div class="lb-val">' + txt + '</div>' +
          '</div>'
        );
      }).join("");

      const defaultSummary = mode === "kappa"
        ? "Lower is flatter among trained FMs (<strong>DINOv2-B: 4.31</strong> vs. contrastive heads up to <strong>56.74</strong>; random-init ViTs: <strong>77.6–126.7</strong>). Click or hover any model to inspect its note."
        : (mode === "area"
            ? "Higher separates nearby viewpoints further on the unit sphere (<strong>DINOv2-B: 0.831</strong>, <strong>ConvNeXt-DINOv3: 0.816</strong> vs. <strong>SigLIP2: 0.107</strong>). Click or hover any model."
            : "Lower cell turning angle |θ| indicates smoother local neighborhoods: <strong>MAE-L</strong> (0.0171 rad) and <strong>DepthAnythingV2-B</strong> (0.0177 rad) lead. Click or hover any model.");

      if (readEl) {
        readEl.innerHTML = defaultSummary;
        lbEl.querySelectorAll("[data-fm-idx]").forEach((row) => {
          const m = sorted[parseInt(row.dataset.fmIdx, 10)];
          const showNote = () => {
            readEl.innerHTML = "<strong>" + m.name + ":</strong> " + m.note +
              " &nbsp;|&nbsp; med|κ| = <strong>" + m.kappa.toFixed(2) + "</strong>, area = <strong>" + m.area.toFixed(3) + "</strong>, |θ| = <strong>" + m.rough.toFixed(4) + " rad</strong>.";
          };
          row.addEventListener("mouseenter", showNote);
          row.addEventListener("click", showNote);
        });
      }

      if (legEl) {
        legEl.innerHTML =
          '<span><span class="lb-dot" style="background:' + FAM_COL.ssl + ';"></span>Self-Supervised (DINOv2/v3)</span>' +
          '<span><span class="lb-dot" style="background:' + FAM_COL.depth + ';"></span>Depth SSL (DA2-B)</span>' +
          '<span><span class="lb-dot" style="background:' + FAM_COL.masked + ';"></span>Masked (MAE)</span>' +
          '<span><span class="lb-dot" style="background:' + FAM_COL.contr + ';"></span>Contrastive (CLIP/SigLIP/SigLIP2)</span>';
      }
    }

    metricBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        metricBtns.forEach((b) => {
          b.classList.toggle("is-dark", b === btn);
          b.classList.toggle("is-light", b !== btn);
        });
        renderFMLeaderboard(btn.dataset.fmMetric);
      });
    });
    renderFMLeaderboard("kappa");

    // Exact 8-Scenario 3-Way Error Decomposition (Supplementary Table S5, Half-DB, Coord-SO Oracle)
    const decompEl = document.getElementById("decomp-bars");
    if (decompEl) {
      const DECOMP = [
        { name: "Night 3D → Day VPR",    r1: 96.4, info: 0.6,  cond: 4.6,  align: -1.6 },
        { name: "City VPR → 3D",         r1: 88.6, info: 6.7,  cond: 3.7,  align: 1.0 },
        { name: "City 3D (clean) → VPR", r1: 72.2, info: 8.9,  cond: 15.4, align: 3.4 },
        { name: "Night VPR → CosPlace",  r1: 63.6, info: 0.0,  cond: 37.6, align: -1.2 },
        { name: "Night VPR → Day 3D",    r1: 57.0, info: 0.0,  cond: 41.8, align: 1.2 },
        { name: "City 3D (contam) → VPR",r1: 52.3, info: 10.3, cond: 41.6, align: -4.3 },
        { name: "Night DINOv3 → RGB",    r1: 26.7, info: 0.9,  cond: 72.1, align: 0.3 },
        { name: "Night Event → RGB",     r1: 10.3, info: 16.3, cond: 75.4, align: -2.0 },
      ];
      decompEl.innerHTML = DECOMP.map((d) => {
        // Negative Δ_align means aligning to a cleaner daytime DB outperforms same-modality retrieval; clipped to 0 in width
        const posAlign = Math.max(0, d.align);
        const tot = d.r1 + posAlign + d.cond + d.info;
        const wR1 = (d.r1 / tot) * 100;
        const wAl = (posAlign / tot) * 100;
        const wCo = (d.cond / tot) * 100;
        const wIn = (d.info / tot) * 100;
        const alSign = d.align >= 0 ? "+" + d.align.toFixed(1) : "−" + Math.abs(d.align).toFixed(1);
        return (
          '<div class="decomp-row">' +
            '<div class="lb-name" title="Coord-SO Oracle | Δ_info=' + d.info + ', Δ_cond=' + d.cond + ', Δ_align=' + alSign + '">' + d.name + '</div>' +
            '<div class="decomp-bar">' +
              '<div class="decomp-seg" style="width:' + wR1.toFixed(1) + '%;background:' + C_TEAL + ';" title="R@1: ' + d.r1 + '%"></div>' +
              '<div class="decomp-seg" style="width:' + wAl.toFixed(1) + '%;background:' + C_ORANGE + ';" title="Δ_align: ' + alSign + ' pp"></div>' +
              '<div class="decomp-seg" style="width:' + wCo.toFixed(1) + '%;background:' + C_RED + ';" title="Δ_cond: +' + d.cond + ' pp"></div>' +
              '<div class="decomp-seg" style="width:' + wIn.toFixed(1) + '%;background:#94a3b8;" title="Δ_info: +' + d.info + ' pp"></div>' +
            '</div>' +
            '<div class="lb-val">' + d.r1.toFixed(1) + '% <span class="lb-sub">(Δ<sub>a</sub> ' + alSign + ')</span></div>' +
          '</div>'
        );
      }).join("");
    }
  }

  function initMediaShowcases() {
    // 1. Live Cross-Modal Matrix Demos
    const LIVE_DEMOS = {
      seoul: {
        src: "./static/videos/live_seoul_citygrid.mp4",
        poster: "./static/images/posters/live_seoul.jpg",
        badge: "16:9 Matrix Replay · 30 s",
        stats: [
          { num: "86.0% R@1", label: "<code>&lt;25 m</code> over 6,497 Seoul Street View views (<strong>98.0%</strong> with 3-scan NMS; <strong>84.9%</strong> live online)." },
          { num: "8.7&times; fewer", label: "Off-route snaps suppressed across 1,847 2D city nodes without road-mask heuristics." },
          { num: "5-Year Gap", label: "2023 HeLiPR Ouster 3D LiDAR localized directly against ~2018 public Street View RGB." },
        ],
        caption: "<strong>Seoul 2D City-Grid (<code>HeLiPR</code>):</strong> Starting from a 5% seed prior (<code>M=4</code>, 23.6% off-route snaps), online local chart growth unzips the similarity diagonal across 1,847 downtown Seochon/Jongno nodes (<code>M=86</code>), turning off-route confusion blocks dark with zero neural retraining.",
      },
      toronto: {
        src: "./static/videos/live_toronto_citygrid.mp4",
        poster: "./static/images/posters/live_toronto.jpg",
        badge: "16:9 Matrix Replay · 30 s",
        stats: [
          { num: "78.5% R@1", label: "<code>&lt;25 m</code> on held-out Summer LiDAR across 8,768 public views (<strong>98.9%</strong> with 3-scan NMS)." },
          { num: "4.5&ndash;8.9&times;", label: "Fewer off-route snaps across 2,918 2D Toronto city nodes (2.1 &times; 2.7 km grid)." },
          { num: "Winter &rarr; Summer", label: "Calibrated strictly on snow-covered Winter pairs (0% Summer, 0% off-route labels)." },
        ],
        caption: "<strong>Toronto 2D City-Grid (<code>Boreas</code>):</strong> Fit on Winter LiDAR &harr; public Street View pairs and evaluated on unseen Summer drives against 2,918 GSV+Mapillary nodes; online exploration grows charts from 5% seed (<code>M=4</code>, 4.2% &lt;15 m) to <strong>77.4%</strong> (&lt;25 m live; <strong>78.5%</strong> batch / <strong>98.9%</strong> NMS).",
      },
      vivid: {
        src: "./static/videos/live_vivid_night.mp4",
        poster: "./static/images/posters/live_vivid_night.jpg",
        badge: "16:9 Matrix Replay · 30 s",
        stats: [
          { num: "4.1% &rarr; 95.1%", label: "Unseen pitch-black Night 3D LiDAR &rarr; Day RGB <code>R@1 (&lt;10 m)</code> during exploration." },
          { num: "0.33 &rarr; 4.13", label: "Diagonal signal-to-noise ratio (SNR) sharpening across frozen <code>DINOv3-L</code> day map." },
          { num: "0% Night Pairs", label: "Growing local orthogonal charts from a 5% seed prior (<code>M: 3 &rarr; 64</code>) restores dark relocalization." },
        ],
        caption: "<strong>ViViD Night LiDAR &rarr; Day RGB (<code>ViViD-Campus</code>):</strong> Even when query LiDAR operates in pitch-black night against a frozen daytime <code>DINOv3-L</code> map, growing 64 local charts unzips the cross-modal similarity diagonal cleanly without any nighttime calibration.",
      },
    };

    const liveVideo = document.getElementById("live-demo-video");
    const liveBadge = document.getElementById("live-demo-badge");
    const liveStats = document.getElementById("live-demo-stats");
    const liveCaption = document.getElementById("live-demo-caption");
    const liveBtns = Array.from(document.querySelectorAll("[data-live-demo]"));
    if (liveVideo && liveStats && liveCaption && liveBtns.length) {
      liveBtns.forEach((btn) => {
        btn.addEventListener("click", () => {
          const key = btn.getAttribute("data-live-demo");
          const cfg = LIVE_DEMOS[key];
          if (!cfg) return;
          liveBtns.forEach((b) => {
            b.classList.toggle("is-active", b === btn);
          });
          if (liveBadge) liveBadge.textContent = cfg.badge;
          liveStats.innerHTML = cfg.stats.map((s) =>
            '<div class="stat-item"><div class="stat-num">' + s.num + '</div><div class="stat-label">' + s.label + '</div></div>'
          ).join("");
          liveCaption.innerHTML = cfg.caption;
          liveVideo.poster = cfg.poster;
          liveVideo.src = cfg.src;
          liveVideo.load();
          liveVideo.play().catch(() => {});
        });
      });
    }

    // 2. 7-Clip Visual Walkthrough
    const WALKTHROUGH = [
      {
        src: "./static/videos/exp01_manifold_holonomy.mp4",
        poster: "./static/images/posters/exp01.jpg",
        eyebrow: "Clip 1 / 7 · Curvature Obstruction",
        title: "Why One Global Rotation Breaks Beyond <i>L</i><sub>c</sub>",
        desc: "Different training objectives curve frozen feature manifolds differently: contrastive models (<code>SigLIP2</code>, med |&kappa;|=56.7) bend far more sharply than self-supervised encoders (<code>ConvNeXt-DN3</code>, med |&kappa;|=6.9). Transporting an alignment frame along a closed 625-view loop leaves a nonzero holonomy twist, so one fixed rotation fails away from x<sub>1</sub> while local rotations track the manifold.",
        metrics: [
          ["<i>L</i><sub>c</sub> &prop; |&Delta;&kappa;|<sup>&minus;1/2</sup>", "Curvature radius law"],
          ["0.78 &rarr; 0.96+", "Global vs. local cosine"],
          ["6.9 vs. 56.7", "Median |&kappa;| gap"],
        ],
        jump: "#curvature-demo",
        jumpLabel: "Explore in Interactive Lab 1 &rarr;",
      },
      {
        src: "./static/videos/exp02_curvature_regimes.mp4",
        poster: "./static/images/posters/exp02.jpg",
        eyebrow: "Clip 2 / 7 · Extrinsic vs. Intrinsic",
        title: "Extrinsic Bending Unrolls; Intrinsic Curvature Does Not",
        desc: "Rolling a sheet into a cylinder introduces zero Gaussian curvature (&Delta;&kappa;=0), so a single global map can unroll it. Bending it into a dome (&Delta;&kappa;&ne;0) creates irreducible geodesic distortion. Across 92 frozen encoder pairs from 11 foundation models, interior holonomy explains OOD alignment error (+&Delta;<i>R</i><sup>2</sup>=+0.355, <i>p</i><sub>QAP</sub>=0.0002) far better than raw metric distortion (0.058/0.063).",
        metrics: [
          ["+&Delta;<i>R</i><sup>2</sup> = +0.355", "Holonomy explains OOD err"],
          ["<i>p</i><sub>QAP</sub> = 0.0002", "92 foundation-model pairs"],
          ["<i>R</i><sup>2</sup><sub>met</sub> = 0.058", "Raw metric correlation"],
        ],
        jump: "#viewpoint-geometry",
        jumpLabel: "Inspect all 12 models in Lab 2 &rarr;",
      },
      {
        src: "./static/videos/exp03_voronoi_atlas.mp4",
        poster: "./static/images/posters/exp03.jpg",
        eyebrow: "Clip 3 / 7 · Spherical Voronoi Atlas",
        title: "Tiling the Feature Sphere into Coordinate-Free Charts",
        desc: "Since one flat map cannot cover a curved manifold without distortion, we partition the unit sphere into <i>M</i> intrinsic Voronoi charts below coherence scale <i>L</i><sub>c</sub> and fit a local rotation per chart. Database descriptors are pre-rotated offline (&tilde;<i>z</i><sub><i>B,j</i></sub> = <i>R</i><sub><i>c</i>(<i>j</i>)</sub><sup>&top;</sup><i>z</i><sub><i>B,j</i></sub>), eliminating test-time routing while matching Theorem 1 power laws (<i>R</i><sup>2</sup>&ge;0.9997).",
        metrics: [
          ["<i>R</i><sup>2</sup> &ge; 0.9997", "Exact power-law slopes"],
          ["0% routing", "Offline DB pre-rotation"],
          ["&sigma; = 1.25", "Padding-free holonomy"],
        ],
        jump: "#curvature-demo",
        jumpLabel: "Compare local safe zones in Lab 1 &rarr;",
      },
      {
        src: "./static/videos/exp04_latent_pg_scaling.mp4",
        poster: "./static/images/posters/exp04.jpg",
        eyebrow: "Clip 4 / 7 · Polar-Geodesic Conditioning",
        title: "Bounding Anisotropy Without Null-Space Collapse",
        desc: "Unconstrained local affine maps explode in condition number on unobserved directions (up to cond=5,910 on ScanNet++), ruining round-trip inversion. Taking the matrix polar midpoint <i>T</i><sub><i>m</i></sub>(&gamma;=1/2)=<i>Q</i><sub><i>m</i></sub><i>P</i><sub><i>m</i></sub><sup>1/2</sup> toward the shrunk rotation anchor keeps condition numbers at 3.1&ndash;7.2 and guarantees 100% orientation-preserving invertibility.",
        metrics: [
          ["cond = 5.0", "vs. 5,910 (ScanNet++)"],
          ["6,400 / 6,400", "100% det(<i>W</i><sub><i>m</i></sub>) &gt; 0"],
          ["0.019 ms/q", "Single-core search (0.0054 batched)"],
        ],
        jump: "#hub-demo",
        jumpLabel: "See hub inversion stats in Lab 3 &rarr;",
      },
      {
        src: "./static/videos/exp05_seoul_citygrid.mp4",
        poster: "./static/images/posters/exp05.jpg",
        eyebrow: "Clip 5 / 7 · 2D City-Grid Localization",
        title: "LiDAR-to-Street-View Across a 5-Year Urban Gap",
        desc: "We localize 2023 HeLiPR 3D Ouster LiDAR scans inside a 1.31 &times; 1.60 km grid of 6,497 public ~2018 Street View images (1,847 nodes) and Boreas Summer LiDAR across 8,768 Toronto Street View images (2,918 nodes). Local atlases suppress off-route city blocks by 4.5&ndash;8.9&times; with zero training.",
        metrics: [
          ["86.0% (Seoul)", "98.0% w/ 3-scan NMS (85.0% Table 7c)"],
          ["78.5% (Toronto)", "98.9% w/ 3-scan NMS (75.1% Table 7c)"],
          ["0.1% / 1.1%", "Z-Gate off-route rate"],
        ],
        jump: "#live-city-demos",
        jumpLabel: "Watch full 16:9 City Demos above &uarr;",
      },
      {
        src: "./static/videos/exp06_multimodal_starhub.mp4",
        poster: "./static/images/posters/exp06.jpg",
        eyebrow: "Clip 6 / 7 · Canonical-Hub Fusion",
        title: "Connecting <i>N</i><sub>enc</sub> Modalities in <i>O</i>(<i>N</i><sub>enc</sub>) Effort",
        desc: "Aligning each frozen encoder (vision SSL, VLM/depth, 3D LiDAR, event camera) once onto a shared <code>DINOv3*</code> reference hub enables zero-direct-pair transitive retrieval (e.g., <code>Mink3D &rarr; DINOv2</code> 91.6% in the 6&times;6 hub; 98.1% in 4-route PG) and lifts Night RGB retrieval from 53.4% to 95.8% via 3D hub fusion.",
        metrics: [
          ["91.6% (0 pairs)", "Mink3D &rarr; DINOv2 via hub"],
          ["95.8% (+42.4 pp)", "Night RGB+3D hub fusion"],
          ["97.4% / 96.1%", "Forward / round-trip inv."],
        ],
        jump: "#hub-demo",
        jumpLabel: "Rotate embeddings onto the Hub in Lab 3 &rarr;",
      },
      {
        src: "./static/videos/exp07_handcrafted_fgw.mp4",
        poster: "./static/images/posters/exp07.jpg",
        eyebrow: "Clip 7 / 7 · Handcrafted & Unpaired Bootstrapping",
        title: "Classical Geometry &amp; Unpaired Scene Adaptation",
        desc: "Any encoder preserving local state neighborhoods obeys the same local-atlas geometry, even non-learned handcrafted descriptors (<code>Scan Context</code> 100.0%, <code>M2DP</code> 84.0%, <code>HOG-Color</code> 72.3% aligned to <code>DINOv3-L</code>). On brand-new sectors with 0% target coordinates, FGW/Sinkhorn-EM bootstrapping recovers up to 95.4%.",
        metrics: [
          ["100.0% / 84.0%", "SC-Raw / M2DP &rarr; DINOv3-L"],
          ["95.4% (0 pairs)", "Regime A Sinkhorn-EM"],
          ["59.9% (5% seeds)", "Regime B 3D &rarr; DINOv3-L"],
        ],
        jump: "#zero-pair-demo",
        jumpLabel: "Replay West &rarr; East 0% Pair Adaptation in Lab 5 &rarr;",
      },
    ];

    const wtVideo = document.getElementById("wt-video");
    const wtEyebrow = document.getElementById("wt-eyebrow");
    const wtTitle = document.getElementById("wt-title");
    const wtDesc = document.getElementById("wt-desc");
    const wtMetrics = document.getElementById("wt-metrics");
    const wtJump = document.getElementById("wt-jump");
    const wtCounter = document.getElementById("wt-counter");
    const wtPrev = document.getElementById("wt-prev");
    const wtNext = document.getElementById("wt-next");
    const wtBtns = Array.from(document.querySelectorAll("[data-wt-step]"));
    const wtSection = document.getElementById("visual-walkthrough");
    let wtIdx = 0;

    function setWalkthroughStep(idx, autoplay) {
      wtIdx = ((idx % WALKTHROUGH.length) + WALKTHROUGH.length) % WALKTHROUGH.length;
      const s = WALKTHROUGH[wtIdx];
      wtBtns.forEach((b, k) => {
        b.classList.toggle("is-active", k === wtIdx);
      });
      if (wtCounter) wtCounter.textContent = (wtIdx + 1) + " / " + WALKTHROUGH.length;
      if (wtEyebrow) wtEyebrow.innerHTML = s.eyebrow;
      if (wtTitle) wtTitle.innerHTML = s.title;
      if (wtDesc) wtDesc.innerHTML = s.desc;
      if (wtMetrics) {
        wtMetrics.innerHTML = s.metrics.map((m) =>
          '<div class="wt-metric-item"><div class="wt-metric-val">' + m[0] + '</div><div class="wt-metric-label">' + m[1] + '</div></div>'
        ).join("");
      }
      if (wtJump) {
        wtJump.setAttribute("href", s.jump);
        wtJump.innerHTML = s.jumpLabel;
      }
      if (wtVideo) {
        wtVideo.poster = s.poster;
        wtVideo.src = s.src;
        wtVideo.load();
        if (autoplay !== false) wtVideo.play().catch(() => {});
      }
    }

    if (wtVideo && wtBtns.length) {
      wtBtns.forEach((btn) => {
        btn.addEventListener("click", () => {
          setWalkthroughStep(parseInt(btn.getAttribute("data-wt-step"), 10) || 0, true);
        });
      });
      if (wtPrev) wtPrev.addEventListener("click", () => setWalkthroughStep(wtIdx - 1, true));
      if (wtNext) wtNext.addEventListener("click", () => setWalkthroughStep(wtIdx + 1, true));
      if (wtSection) {
        wtSection.setAttribute("tabindex", "-1");
        wtSection.addEventListener("keydown", (e) => {
          if (e.key === "ArrowLeft") setWalkthroughStep(wtIdx - 1, true);
          if (e.key === "ArrowRight") setWalkthroughStep(wtIdx + 1, true);
        });
      }
    }

    // 3. Copy BibTeX button
    const copyBtn = document.getElementById("copy-bibtex-btn");
    const bibCode = document.querySelector("#BibTeX pre code");
    if (copyBtn && bibCode) {
      copyBtn.addEventListener("click", () => {
        const text = bibCode.textContent || "";
        const done = () => {
          const orig = copyBtn.innerHTML;
          copyBtn.innerHTML = '<span class="icon is-small"><i class="fas fa-check"></i></span><span>Copied</span>';
          setTimeout(() => { copyBtn.innerHTML = orig; }, 1600);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done).catch(() => {});
        }
      });
    }
  }

  document.addEventListener("DOMContentLoaded", function () {
    initMediaShowcases();
    initInsightWidgets();
    initHolonomyDemo();
    fetch("./static/data/demo_data.json")
      .then((r) => r.json())
      .then((data) => {
        initFGWRotationDemo(data.fgw_west_east);
        initHubRotationDemo(data.hub, data.attenuation);
      })
      .catch((err) => console.error("Failed to load demo_data.json:", err));
  });
})();
