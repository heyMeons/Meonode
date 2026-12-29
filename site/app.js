/* ==========================================================================
   Meon Studio Product Site v2 — Motion & Interaction Engine
   Zero external CDN dependencies. 100% offline-capable native JavaScript.
   100% Redacted Fixture Dataset.
   ========================================================================== */
(function () {
  "use strict";

  /* ------------------------------------------------------------------------
     1. Centralized Config, Links & Copy Buttons
     ------------------------------------------------------------------------ */
  const SITE_CONFIG = Object.freeze({
    downloadUrl: "https://github.com/heyMeons/meon-studio/releases",
    repoUrl: "https://github.com/heyMeons/meon-studio",
    skillRepoUrl: "https://github.com/heyMeons/meon-portfolio-case",
  });

  const reducedMotionQuery =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;

  let prefersReducedMotion = Boolean(reducedMotionQuery && reducedMotionQuery.matches);

  function clamp(value, min, max) {
    return value < min ? min : value > max ? max : value;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function setHidden(el, shouldHide) {
    if (!el) return;
    if (shouldHide) {
      el.setAttribute("hidden", "");
    } else {
      el.removeAttribute("hidden");
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function syncExternalLinks() {
    document.querySelectorAll("[data-download-link]").forEach(function (el) {
      el.setAttribute("href", SITE_CONFIG.downloadUrl);
      if (el.tagName === "A") {
        el.setAttribute("target", "_blank");
        el.setAttribute("rel", "noopener noreferrer");
      }
    });

    document.querySelectorAll("[data-repo-link]").forEach(function (el) {
      el.setAttribute("href", SITE_CONFIG.repoUrl);
      if (el.tagName === "A") {
        el.setAttribute("target", "_blank");
        el.setAttribute("rel", "noopener noreferrer");
      }
    });

    document.querySelectorAll("[data-skill-repo-link]").forEach(function (el) {
      el.setAttribute("href", SITE_CONFIG.skillRepoUrl);
      if (el.tagName === "A") {
        el.setAttribute("target", "_blank");
        el.setAttribute("rel", "noopener noreferrer");
      }
    });
  }

  function copyToClipboard(text) {
    if (
      window.isSecureContext &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === "function"
    ) {
      return navigator.clipboard.writeText(text).catch(function () {
        return fallbackCopyText(text);
      });
    }
    return fallbackCopyText(text);
  }

  function fallbackCopyText(text) {
    return new Promise(function (resolve, reject) {
      try {
        const activeEl = document.activeElement;
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        ta.style.top = "0";
        ta.style.opacity = "0";
        ta.style.pointerEvents = "none";
        document.body.appendChild(ta);
        ta.focus({ preventScroll: true });
        ta.select();
        ta.setSelectionRange(0, text.length);
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        if (activeEl && typeof activeEl.focus === "function") {
          activeEl.focus({ preventScroll: true });
        }
        if (ok) resolve();
        else reject(new Error("execCommand copy failed"));
      } catch (err) {
        reject(err);
      }
    });
  }

  function initCopyButtons() {
    document.querySelectorAll("[data-copy]").forEach(function (btn) {
      let resetTimer = null;
      const origHtml = btn.innerHTML;
      const origAria = btn.getAttribute("aria-label") || "";

      btn.addEventListener("click", function (e) {
        e.preventDefault();
        const cmd = btn.getAttribute("data-copy") || "";
        if (!cmd) return;

        copyToClipboard(cmd)
          .then(function () {
            btn.classList.add("is-copied");
            btn.setAttribute("data-copied", "true");
            btn.setAttribute("aria-label", "已复制命令");

            if (!btn.querySelector("svg")) {
              btn.textContent = "已复制";
            } else {
              btn.innerHTML =
                '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
                '<path d="M3.2 8.4L6.4 11.6L12.8 4.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
                "</svg>" +
                "<span>已复制</span>";
            }

            window.clearTimeout(resetTimer);
            resetTimer = window.setTimeout(function () {
              btn.classList.remove("is-copied");
              btn.removeAttribute("data-copied");
              if (origAria) btn.setAttribute("aria-label", origAria);
              else btn.removeAttribute("aria-label");
              btn.innerHTML = origHtml;
            }, 1800);
          })
          .catch(function () {});
      });
    });
  }

  /* ------------------------------------------------------------------------
     Exact Cubic-Bezier Solver (Newton-Raphson + Bisection fallback)
     ------------------------------------------------------------------------ */
  function createCubicBezier(x1, y1, x2, y2) {
    const cx = 3 * x1;
    const bx = 3 * (x2 - x1) - cx;
    const ax = 1 - cx - bx;

    const cy = 3 * y1;
    const by = 3 * (y2 - y1) - cy;
    const ay = 1 - cy - by;

    function sampleX(t) {
      return ((ax * t + bx) * t + cx) * t;
    }

    function sampleY(t) {
      return ((ay * t + by) * t + cy) * t;
    }

    function sampleDerivX(t) {
      return (3 * ax * t + 2 * bx) * t + cx;
    }

    function solveT(x) {
      let t = x;
      for (let i = 0; i < 6; i++) {
        const err = sampleX(t) - x;
        if (Math.abs(err) < 1e-6) return t;
        const d = sampleDerivX(t);
        if (Math.abs(d) < 1e-6) break;
        t -= err / d;
      }
      let lo = 0;
      let hi = 1;
      t = x;
      for (let i = 0; i < 16; i++) {
        const val = sampleX(t);
        if (Math.abs(val - x) < 1e-6) return t;
        if (x > val) lo = t;
        else hi = t;
        t = 0.5 * (lo + hi);
      }
      return t;
    }

    return function ease(x) {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      return sampleY(clamp(solveT(x), 0, 1));
    };
  }

  /* ------------------------------------------------------------------------
     2. Figma Continuous-Curvature Squircle Engine ([data-squircle])
     Exact G2-continuous smooth corners with cornerSmoothing = 0.6
     ------------------------------------------------------------------------ */
  const FIGMA_SMOOTHING = 0.6;

  function fmt(n) {
    return n.toFixed(2);
  }

  function computeCornerMetrics(w, h, radius, smoothing) {
    const cr = Math.min(radius, w * 0.5, h * 0.5);
    const maxP = Math.min(w * 0.5, h * 0.5);
    if (cr <= 0.5) {
      return { cr: 0, s: 0, p: 0, cp1: 0, cp2: 0, xArc: 0, yArc: 0, hasArc: false };
    }
    const s = clamp(Math.min(smoothing, maxP / cr - 1), 0, 1);
    const p = (1 + s) * cr;
    const alpha = (Math.PI * 0.25) * s;
    const tanHalf = Math.tan(alpha * 0.5);
    const t = cr * tanHalf;
    // Exact G2 curvature match into circular arc: kappa(1) = 1 / cr
    const b = cr * 0.75 * tanHalf * (1 + tanHalf * tanHalf);
    const cp1 = cr - t + b;
    const cp2 = cr - t;
    const xArc = cr * (1 - Math.sin(alpha));
    const yArc = cr * (1 - Math.cos(alpha));
    return {
      cr: cr,
      s: s,
      p: p,
      cp1: cp1,
      cp2: cp2,
      xArc: xArc,
      yArc: yArc,
      hasArc: s < 0.999,
    };
  }

  function buildSquirclePath(w, h, radius, smoothing) {
    const m = computeCornerMetrics(w, h, radius, smoothing);
    if (m.cr <= 0.5) {
      return "M 0 0 H " + fmt(w) + " V " + fmt(h) + " H 0 Z";
    }

    const p = m.p;
    const cr = m.cr;
    const cp1 = m.cp1;
    const cp2 = m.cp2;
    const xA = m.xArc;
    const yA = m.yArc;
    const arc = m.hasArc;

    let d = "M " + fmt(p) + " 0 ";
    // Top edge -> Top-Right corner
    d += "L " + fmt(w - p) + " 0 ";
    d += "C " + fmt(w - cp1) + " 0 " + fmt(w - cp2) + " 0 " + fmt(w - xA) + " " + fmt(yA) + " ";
    if (arc) {
      d += "A " + fmt(cr) + " " + fmt(cr) + " 0 0 1 " + fmt(w - yA) + " " + fmt(xA) + " ";
    }
    d += "C " + fmt(w) + " " + fmt(cp2) + " " + fmt(w) + " " + fmt(cp1) + " " + fmt(w) + " " + fmt(p) + " ";

    // Right edge -> Bottom-Right corner
    d += "L " + fmt(w) + " " + fmt(h - p) + " ";
    d += "C " + fmt(w) + " " + fmt(h - cp1) + " " + fmt(w) + " " + fmt(h - cp2) + " " + fmt(w - yA) + " " + fmt(h - xA) + " ";
    if (arc) {
      d += "A " + fmt(cr) + " " + fmt(cr) + " 0 0 1 " + fmt(w - xA) + " " + fmt(h - yA) + " ";
    }
    d += "C " + fmt(w - cp2) + " " + fmt(h) + " " + fmt(w - cp1) + " " + fmt(h) + " " + fmt(w - p) + " " + fmt(h) + " ";

    // Bottom edge -> Bottom-Left corner
    d += "L " + fmt(p) + " " + fmt(h) + " ";
    d += "C " + fmt(cp1) + " " + fmt(h) + " " + fmt(cp2) + " " + fmt(h) + " " + fmt(xA) + " " + fmt(h - yA) + " ";
    if (arc) {
      d += "A " + fmt(cr) + " " + fmt(cr) + " 0 0 1 " + fmt(yA) + " " + fmt(h - xA) + " ";
    }
    d += "C 0 " + fmt(h - cp2) + " 0 " + fmt(h - cp1) + " 0 " + fmt(h - p) + " ";

    // Left edge -> Top-Left corner
    d += "L 0 " + fmt(p) + " ";
    d += "C 0 " + fmt(cp1) + " 0 " + fmt(cp2) + " " + fmt(yA) + " " + fmt(xA) + " ";
    if (arc) {
      d += "A " + fmt(cr) + " " + fmt(cr) + " 0 0 1 " + fmt(xA) + " " + fmt(yA) + " ";
    }
    d += "C " + fmt(cp2) + " 0 " + fmt(cp1) + " 0 " + fmt(p) + " 0 Z";

    return d;
  }

  function createSquircleEngine() {
    const cache = new WeakMap();
    const observed = new WeakSet();
    const dirty = new Set();
    let rafId = 0;

    function isEligible(el) {
      return Boolean(el && !el.hasAttribute("data-bookmark"));
    }

    function applyOne(el) {
      if (!isEligible(el)) return;
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      if (w < 2 || h < 2) {
        if (cache.has(el)) {
          cache.delete(el);
          el.style.clipPath = "";
        }
        return;
      }

      const rawRadius = parseFloat(el.getAttribute("data-squircle"));
      const radius = Number.isFinite(rawRadius) && rawRadius >= 0 ? rawRadius : 20;
      const rawSmooth = parseFloat(el.getAttribute("data-squircle-smooth"));
      const smoothing = Number.isFinite(rawSmooth) ? clamp(rawSmooth, 0, 1) : FIGMA_SMOOTHING;

      const key = w + "|" + h + "|" + radius + "|" + smoothing;
      if (cache.get(el) === key) return;
      cache.set(el, key);

      const path = buildSquirclePath(w, h, radius, smoothing);
      el.style.clipPath = 'path("' + path + '")';
    }

    function flushDirty() {
      rafId = 0;
      if (!dirty.size) return;
      const batch = Array.from(dirty);
      dirty.clear();
      for (let i = 0; i < batch.length; i++) {
        applyOne(batch[i]);
      }
    }

    function schedule(el) {
      if (!isEligible(el)) return;
      dirty.add(el);
      if (!rafId) {
        rafId = window.requestAnimationFrame(flushDirty);
      }
    }

    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(function (entries) {
            for (let i = 0; i < entries.length; i++) {
              schedule(entries[i].target);
            }
          })
        : null;

    function observeAll(root) {
      const scope = root || document;
      const els = scope.querySelectorAll("[data-squircle]");
      for (let i = 0; i < els.length; i++) {
        const el = els[i];
        if (!isEligible(el)) continue;
        if (ro && !observed.has(el)) {
          observed.add(el);
          ro.observe(el);
        }
        applyOne(el);
      }
    }

    function refreshAll(root) {
      const scope = root || document;
      const els = scope.querySelectorAll("[data-squircle]");
      for (let i = 0; i < els.length; i++) {
        schedule(els[i]);
      }
      if (root && root.hasAttribute && root.hasAttribute("data-squircle")) {
        schedule(root);
      }
    }

    // Track continuously during CSS linear() spring transitions (FAQ / Triptych)
    function trackFor(elements, durationMs) {
      const list = Array.isArray(elements)
        ? elements.filter(isEligible)
        : Array.from(elements || []).filter(isEligible);
      if (!list.length) return;
      const start = performance.now();
      const total = Math.max(120, durationMs || 760);

      function step(now) {
        for (let i = 0; i < list.length; i++) {
          applyOne(list[i]);
        }
        if (now - start < total) {
          window.requestAnimationFrame(step);
        }
      }
      window.requestAnimationFrame(step);
    }

    observeAll(document);

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(function () {
        refreshAll(document);
      });
    }

    window.addEventListener(
      "resize",
      function () {
        refreshAll(document);
      },
      { passive: true }
    );

    window.addEventListener("load", function () {
      refreshAll(document);
    });

    return {
      observeAll: observeAll,
      refreshAll: refreshAll,
      trackFor: trackFor,
      applyOne: applyOne,
    };
  }

  /* ------------------------------------------------------------------------
     3. Floating Shrinking Nav ([data-nav] / [data-nav-bar]) & Smooth Anchors
     ------------------------------------------------------------------------ */
  function initNavigation() {
    const navEl = document.querySelector("[data-nav]");
    const navBarEl = document.querySelector("[data-nav-bar]");
    let isStuck = null;
    let navRaf = 0;

    function updateNav() {
      navRaf = 0;
      const nextStuck = window.scrollY > 36;
      if (nextStuck === isStuck) return;
      isStuck = nextStuck;
      if (navEl) navEl.classList.toggle("is-stuck", nextStuck);
      if (navBarEl) navBarEl.classList.toggle("is-stuck", nextStuck);
    }

    function onScroll() {
      if (!navRaf) {
        navRaf = window.requestAnimationFrame(updateNav);
      }
    }

    updateNav();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });

    // Smooth anchor navigation with -96px top offset
    document.addEventListener("click", function (e) {
      const link = e.target && e.target.closest ? e.target.closest('a[href^="#"]') : null;
      if (!link) return;
      const href = link.getAttribute("href");
      if (!href || href.length < 1) return;

      if (href === "#" || href === "#top") {
        e.preventDefault();
        window.scrollTo({
          top: 0,
          behavior: prefersReducedMotion ? "auto" : "smooth",
        });
        return;
      }

      const target = document.querySelector(href);
      if (!target) return;
      e.preventDefault();
      const targetTop = Math.max(
        0,
        Math.round(target.getBoundingClientRect().top + window.scrollY - 96)
      );
      window.scrollTo({
        top: targetTop,
        behavior: prefersReducedMotion ? "auto" : "smooth",
      });
    });
  }

  /* ------------------------------------------------------------------------
     4. Scroll-Driven SVG Funnel Morph + 12 Real 2D Capsule Rigid Bodies
     Zero CDN. True oriented capsule collision + rotational impulses +
     dynamic funnel walls + Shelf-style antigravity upward ejection.
     ------------------------------------------------------------------------ */
  function closestPointsBetweenSegments(ax1, ay1, bx1, by1, ax2, ay2, bx2, by2) {
    const d1x = bx1 - ax1;
    const d1y = by1 - ay1;
    const d2x = bx2 - ax2;
    const d2y = by2 - ay2;
    const rx = ax1 - ax2;
    const ry = ay1 - ay2;

    const a = d1x * d1x + d1y * d1y;
    const e = d2x * d2x + d2y * d2y;
    const f = d2x * rx + d2y * ry;
    const EPS = 1e-6;

    let s = 0;
    let t = 0;

    if (a <= EPS && e <= EPS) {
      s = 0;
      t = 0;
    } else if (a <= EPS) {
      s = 0;
      t = clamp(f / e, 0, 1);
    } else {
      const c = d1x * rx + d1y * ry;
      if (e <= EPS) {
        t = 0;
        s = clamp(-c / a, 0, 1);
      } else {
        const b = d1x * d2x + d1y * d2y;
        const denom = a * e - b * b;

        if (denom < 1e-4 * a * e) {
          // Near-parallel capsules: pick midpoint of overlap interval for stable horizontal stacking
          const sA2 = ((ax2 - ax1) * d1x + (ay2 - ay1) * d1y) / a;
          const sB2 = ((bx2 - ax1) * d1x + (by2 - ay1) * d1y) / a;
          const lo = Math.max(0, Math.min(sA2, sB2));
          const hi = Math.min(1, Math.max(sA2, sB2));
          s = lo <= hi ? 0.5 * (lo + hi) : clamp(-c / a, 0, 1);
          t = clamp((b * s + f) / e, 0, 1);
        } else {
          s = clamp((b * f - c * e) / denom, 0, 1);
          t = (b * s + f) / e;
          if (t < 0) {
            t = 0;
            s = clamp(-c / a, 0, 1);
          } else if (t > 1) {
            t = 1;
            s = clamp((b - c) / a, 0, 1);
          }
        }
      }
    }

    return {
      x1: ax1 + d1x * s,
      y1: ay1 + d1y * s,
      x2: ax2 + d2x * t,
      y2: ay2 + d2y * t,
    };
  }

  function buildBookmarkFunnelPath(w, h, topRadius, sideY, tipY, eased) {
    const m = computeCornerMetrics(w, h, topRadius, FIGMA_SMOOTHING);
    const p = m.p;
    const cr = m.cr;
    const cp1 = m.cp1;
    const cp2 = m.cp2;
    const xA = m.xArc;
    const yA = m.yArc;
    const arc = m.hasArc;

    const halfW = w * 0.5;
    const dy = tipY - sideY;
    const slopeLen = Math.hypot(halfW, dy);
    const shoulderFrac = Math.min(0.11, 44 / Math.max(1, halfW));
    const tipFrac = lerp(0.28, 0.045, eased);

    const maxShoulderY = Math.max(0, sideY - Math.max(p + 8, 24));
    const rawShoulderY =
      dy >= 0
        ? Math.min(38, Math.max(14, slopeLen * shoulderFrac))
        : Math.min(28, Math.abs(dy) * 0.55);
    const shoulderY = Math.min(maxShoulderY, rawShoulderY);

    const rightStartX = w - halfW * shoulderFrac;
    const rightStartY = sideY + dy * shoulderFrac;
    const tipRightX = halfW + halfW * tipFrac;
    const tipRightY = tipY - dy * tipFrac;
    const tipLeftX = halfW - halfW * tipFrac;
    const tipLeftY = tipRightY;
    const leftEndX = halfW * shoulderFrac;
    const leftEndY = rightStartY;

    let d = "";
    if (cr > 0.5) {
      d += "M " + fmt(p) + " 0 ";
      d += "L " + fmt(w - p) + " 0 ";
      d += "C " + fmt(w - cp1) + " 0 " + fmt(w - cp2) + " 0 " + fmt(w - xA) + " " + fmt(yA) + " ";
      if (arc) {
        d += "A " + fmt(cr) + " " + fmt(cr) + " 0 0 1 " + fmt(w - yA) + " " + fmt(xA) + " ";
      }
      d += "C " + fmt(w) + " " + fmt(cp2) + " " + fmt(w) + " " + fmt(cp1) + " " + fmt(w) + " " + fmt(p) + " ";
    } else {
      d += "M 0 0 L " + fmt(w) + " 0 ";
    }

    // Right wall -> right funnel shoulder -> right slope -> center tip -> left slope -> left shoulder
    d += "L " + fmt(w) + " " + fmt(sideY - shoulderY) + " ";
    d += "Q " + fmt(w) + " " + fmt(sideY) + " " + fmt(rightStartX) + " " + fmt(rightStartY) + " ";
    d += "L " + fmt(tipRightX) + " " + fmt(tipRightY) + " ";
    d += "Q " + fmt(halfW) + " " + fmt(tipY) + " " + fmt(tipLeftX) + " " + fmt(tipLeftY) + " ";
    d += "L " + fmt(leftEndX) + " " + fmt(leftEndY) + " ";
    d += "Q 0 " + fmt(sideY) + " 0 " + fmt(sideY - shoulderY) + " ";

    if (cr > 0.5) {
      d += "L 0 " + fmt(p) + " ";
      d += "C 0 " + fmt(cp1) + " 0 " + fmt(cp2) + " " + fmt(yA) + " " + fmt(xA) + " ";
      if (arc) {
        d += "A " + fmt(cr) + " " + fmt(cr) + " 0 0 1 " + fmt(xA) + " " + fmt(yA) + " ";
      }
      d += "C " + fmt(cp2) + " 0 " + fmt(cp1) + " 0 " + fmt(p) + " 0 Z";
    } else {
      d += "L 0 0 Z";
    }

    return d;
  }

  function initFunnelAndPhysics() {
    const headerEl =
      document.querySelector("header[data-bookmark]") ||
      document.querySelector("[data-bookmark]");
    const funnelEl =
      document.querySelector("[data-funnel]") ||
      document.querySelector(".funnel");
    const tagsEl = document.querySelector("[data-tags]");
    if (!headerEl) return null;

    const pillEls = tagsEl
      ? Array.from(tagsEl.querySelectorAll(".tag-pill[data-tag]"))
      : [];
    if (tagsEl && !pillEls.length) {
      pillEls.push.apply(pillEls, Array.from(tagsEl.querySelectorAll("[data-tag]")));
    }

    const funnelEase = createCubicBezier(0.45, 0, 0.55, 1);

    // Deterministic seeded PRNG for reproducible natural scatter
    let rngSeed = 20261229;
    function nextRand() {
      rngSeed = (rngSeed * 1664525 + 1013904223) >>> 0;
      return rngSeed / 4294967296;
    }

    const geom = {
      headerW: 0,
      headerH: 0,
      topRadius: 28,
      sideY: 0,
      tipY: 0,
      progress: 0,
      eased: 0,
      lastPathKey: "",
      tagsW: 0,
      tagsH: 0,
      offsetX: 0,
      offsetY: 0,
      localLeft: 12,
      localRight: 300,
      localCenterX: 150,
      localSideY: 500,
      localTipY: 680,
      inActiveBand: true,
    };

    const physics = {
      mode: "idle", // "idle" | "falling" | "ejecting"
      hasDropped: false,
      running: false,
      rafId: 0,
      lastTime: 0,
      ejectStartedAt: 0,
      dropStartedAt: 0,
      bodies: [],
    };

    function readTopRadius() {
      const attr =
        headerEl.getAttribute("data-bookmark-radius") ||
        headerEl.getAttribute("data-squircle");
      if (attr && Number.isFinite(parseFloat(attr))) {
        return parseFloat(attr);
      }
      const cs = window.getComputedStyle(headerEl);
      const cssR = parseFloat(cs.borderTopLeftRadius);
      return Number.isFinite(cssR) && cssR > 0 ? cssR : 28;
    }

    function measureGeometry() {
      geom.headerW = headerEl.offsetWidth || window.innerWidth;
      geom.headerH = headerEl.offsetHeight || 1200;
      geom.topRadius = readTopRadius();

      if (tagsEl) {
        const hRect = headerEl.getBoundingClientRect();
        const tRect = tagsEl.getBoundingClientRect();
        geom.tagsW = tagsEl.offsetWidth || tRect.width || geom.headerW;
        geom.tagsH = tagsEl.offsetHeight || tRect.height || 720;
        geom.offsetX = tRect.left - hRect.left;
        geom.offsetY = tRect.top - hRect.top;
        geom.localLeft = Math.max(10, -geom.offsetX + 12);
        geom.localRight = Math.min(geom.tagsW - 10, geom.headerW - geom.offsetX - 12);
        geom.localCenterX = geom.headerW * 0.5 - geom.offsetX;
      }
    }

    function updateFunnelCurve(force) {
      const refEl = funnelEl || headerEl;
      const rect = refEl.getBoundingClientRect();
      const vh = window.innerHeight || 800;

      // Active band check for power-saving rAF pause
      geom.inActiveBand = rect.bottom > -180 && rect.top < vh + 180;

      let p;
      if (prefersReducedMotion) {
        p = 0.88;
      } else {
        const startY = vh * 0.90;
        const endY = vh * 0.76;
        const span = Math.max(240, rect.height + (startY - endY));
        p = clamp((startY - rect.top) / span, 0, 1);
      }

      const prevEased = geom.eased;
      const eased = funnelEase(p);
      geom.progress = p;
      geom.eased = eased;

      const w = geom.headerW;
      const h = geom.headerH;
      if (w < 2 || h < 2) return;

      const funnelH = funnelEl ? funnelEl.offsetHeight || 600 : 600;
      const maxDrop = Math.min(
        clamp(w * 0.145, 72, 184),
        Math.max(72, funnelH * 0.31)
      );
      const archRise = Math.min(36, maxDrop * 0.24);

      geom.sideY = h - eased * maxDrop;
      geom.tipY = h - archRise + eased * archRise;

      const wallInset = 10;
      geom.localSideY = geom.sideY - geom.offsetY - wallInset;
      geom.localTipY = geom.tipY - geom.offsetY - wallInset;

      const pathKey =
        w.toFixed(0) +
        "|" +
        h.toFixed(0) +
        "|" +
        geom.sideY.toFixed(1) +
        "|" +
        geom.tipY.toFixed(1);

      if (force || pathKey !== geom.lastPathKey) {
        geom.lastPathKey = pathKey;
        const path = buildBookmarkFunnelPath(
          w,
          h,
          geom.topRadius,
          geom.sideY,
          geom.tipY,
          eased
        );
        headerEl.style.clipPath = 'path("' + path + '")';
      }

      // Gently nudge settled bodies when funnel walls deform dynamically on scroll
      if (
        !prefersReducedMotion &&
        physics.mode === "falling" &&
        Math.abs(eased - prevEased) > 0.0015
      ) {
        for (let i = 0; i < physics.bodies.length; i++) {
          physics.bodies[i].asleep = false;
        }
        ensureLoopRunning();
      }
    }

    function initBodies() {
      if (!tagsEl || !pillEls.length) return;
      tagsEl.classList.add("is-physics-ready");

      physics.bodies = pillEls.map(function (el, idx) {
        const w = Math.max(76, el.offsetWidth || 118);
        const h = Math.max(30, el.offsetHeight || 38);
        const r = h * 0.5;
        const halfSeg = Math.max(0, (w - h) * 0.5);
        const mass = Math.max(1, (w * h) / 2800);
        const inertia = (mass * (w * w + h * h)) / 12;

        return {
          el: el,
          index: idx,
          w: w,
          h: h,
          r: r,
          halfSeg: halfSeg,
          mass: mass,
          invMass: 1 / mass,
          invI: 1 / Math.max(120, inertia),
          x: geom.localCenterX,
          y: -120 - idx * 24,
          vx: 0,
          vy: 0,
          angle: 0,
          av: 0,
          opacity: 0,
          delayMs: idx * 32,
          active: false,
          asleep: false,
        };
      });
    }

    function remeasureBodySizes() {
      for (let i = 0; i < physics.bodies.length; i++) {
        const b = physics.bodies[i];
        const w = Math.max(76, b.el.offsetWidth || b.w);
        const h = Math.max(30, b.el.offsetHeight || b.h);
        if (Math.abs(w - b.w) > 1 || Math.abs(h - b.h) > 1) {
          b.w = w;
          b.h = h;
          b.r = h * 0.5;
          b.halfSeg = Math.max(0, (w - h) * 0.5);
          b.mass = Math.max(1, (w * h) / 2800);
          b.invMass = 1 / b.mass;
          b.invI = 1 / Math.max(120, (b.mass * (w * w + h * h)) / 12);
        }
      }
    }

    function renderBodies() {
      for (let i = 0; i < physics.bodies.length; i++) {
        const b = physics.bodies[i];
        const tx = b.x - b.w * 0.5;
        const ty = b.y - b.h * 0.5;
        b.el.style.transform =
          "translate3d(" +
          tx.toFixed(2) +
          "px, " +
          ty.toFixed(2) +
          "px, 0) rotate(" +
          b.angle.toFixed(4) +
          "rad)";
        b.el.style.opacity = b.opacity.toFixed(3);
      }
    }

    function applyReducedMotionStaticLayout() {
      if (!physics.bodies.length) return;
      remeasureBodySizes();
      const spanW = Math.max(220, geom.localRight - geom.localLeft);
      const maxRowW = Math.max(180, spanW - 24);
      const cx = geom.localCenterX;
      const bottomY = Math.min(geom.tagsH - 28, geom.localTipY - 26);
      const gap = spanW < 520 ? 8 : 12;

      // Dynamically wrap pills into rows based on actual widths so wider NDA/flag pills never overlap
      const rows = [];
      let currentRow = [];
      let currentW = 0;
      for (let i = 0; i < physics.bodies.length; i++) {
        const b = physics.bodies[i];
        const nextW = currentRow.length ? currentW + gap + b.w : b.w;
        if (currentRow.length && nextW > maxRowW) {
          rows.push(currentRow);
          currentRow = [b];
          currentW = b.w;
        } else {
          currentRow.push(b);
          currentW = nextW;
        }
      }
      if (currentRow.length) rows.push(currentRow);

      for (let row = 0; row < rows.length; row++) {
        const rowBodies = rows[row];
        const totalW =
          rowBodies.reduce(function (acc, b) {
            return acc + b.w;
          }, 0) +
          gap * (rowBodies.length - 1);
        const scaleStep = totalW > maxRowW ? maxRowW / totalW : 1;
        let xCursor = cx - Math.min(totalW, maxRowW) * 0.5;

        for (let j = 0; j < rowBodies.length; j++) {
          const b = rowBodies[j];
          const px = xCursor + b.w * 0.5 * scaleStep;
          const distRatio = Math.abs(px - cx) / Math.max(1, spanW * 0.5);
          const contourLift = distRatio * (geom.localTipY - geom.localSideY) * 0.72;
          const py = bottomY - row * (b.h + 10) - contourLift;
          const minX = Math.min(cx, geom.localLeft + b.w * 0.5);
          const maxX = Math.max(cx, geom.localRight - b.w * 0.5);

          b.x = clamp(px, minX, maxX);
          b.y = py;
          b.angle = ((b.index % 5) - 2) * 0.04;
          b.opacity = 1;
          b.active = true;
          b.asleep = true;
          xCursor += (b.w + gap) * scaleStep;
        }
      }
      renderBodies();
    }

    function spawnDrop() {
      if (!physics.bodies.length) return;
      remeasureBodySizes();
      physics.mode = "falling";
      physics.hasDropped = true;
      physics.dropStartedAt = performance.now();

      const spanW = Math.max(180, geom.localRight - geom.localLeft);
      const usableW = Math.max(160, spanW * 0.90);
      const leftBound = geom.localCenterX - usableW * 0.5;

      // Place widest pills (e.g. NDA / 旧模板 / 敏感) first along wide-apart V-slope wings
      // so they form a stable low base instead of bridging/deadlocking near the center
      const order = physics.bodies
        .map(function (b, idx) {
          return { idx: idx, w: b.w };
        })
        .sort(function (a, b) {
          return b.w - a.w;
        });

      const laneFractions = [
        0.16, 0.84, 0.48, 0.08, 0.92, 0.32,
        0.68, 0.22, 0.78, 0.42, 0.58, 0.12,
      ];

      for (let rank = 0; rank < order.length; rank++) {
        const b = physics.bodies[order[rank].idx];
        const lane = laneFractions[rank % laneFractions.length];
        const jitterX = (nextRand() - 0.5) * Math.min(28, spanW * 0.035);
        const minX = Math.min(geom.localCenterX, geom.localLeft + b.w * 0.52);
        const maxX = Math.max(geom.localCenterX, geom.localRight - b.w * 0.52);
        const spawnX = clamp(leftBound + lane * usableW + jitterX, minX, maxX);
        const wave = Math.floor(rank / 6);

        b.x = spawnX;
        b.y = -28 - wave * 54 - nextRand() * 20;
        b.vx = (geom.localCenterX - spawnX) * 0.005 + (nextRand() - 0.5) * 1.8;
        b.vy = 2.6 + nextRand() * 2.2;
        b.angle = (nextRand() - 0.5) * 0.42;
        b.av = (nextRand() - 0.5) * 0.052;
        b.opacity = 0;
        b.delayMs = rank * 26 + nextRand() * 16;
        b.active = false;
        b.asleep = false;
      }

      ensureLoopRunning();
    }

    function triggerAntigravityEject() {
      if (!physics.bodies.length) return;
      physics.mode = "ejecting";
      physics.ejectStartedAt = performance.now();

      for (let i = 0; i < physics.bodies.length; i++) {
        const b = physics.bodies[i];
        b.active = true;
        b.asleep = false;
        const spreadDir = (b.x - geom.localCenterX) / Math.max(120, geom.tagsW * 0.5);
        b.vx = spreadDir * (3.8 + nextRand() * 4.2) + (nextRand() - 0.5) * 3.8;
        b.vy = -(9.0 + nextRand() * 9.5);
        b.av = (nextRand() - 0.5) * 0.16;
      }

      ensureLoopRunning();
    }

    function resolvePointAgainstPlane(b, px, py, nx, ny, pen, restitution, friction, hardProject) {
      if (pen <= 0) return;

      // Positional correction (full projection on final containment pass prevents wall clipping)
      const corr = hardProject ? pen : Math.max(0, pen - 0.1) * 0.92;
      b.x += nx * corr;
      b.y += ny * corr;

      // Contact point on capsule surface
      const cx = px - nx * b.r;
      const cy = py - ny * b.r;
      const rx = cx - b.x;
      const ry = cy - b.y;

      const vpx = b.vx - b.av * ry;
      const vpy = b.vy + b.av * rx;
      const vn = vpx * nx + vpy * ny;
      if (vn >= 0) return;

      const rCrossN = rx * ny - ry * nx;
      const invMassEff = b.invMass + rCrossN * rCrossN * b.invI;
      const e = Math.abs(vn) < 1.35 ? 0 : restitution;
      const j = (-(1 + e) * vn) / invMassEff;

      b.vx += j * nx * b.invMass;
      b.vy += j * ny * b.invMass;
      b.av += rCrossN * j * b.invI;

      // Tangential friction
      const tx = -ny;
      const ty = nx;
      const vt = (b.vx - b.av * ry) * tx + (b.vy + b.av * rx) * ty;
      const rCrossT = rx * ty - ry * tx;
      const invMassT = b.invMass + rCrossT * rCrossT * b.invI;
      const jt = clamp(-vt / invMassT, -j * friction, j * friction);

      b.vx += jt * tx * b.invMass;
      b.vy += jt * ty * b.invMass;
      b.av += rCrossT * jt * b.invI;
    }

    function solveFunnelWalls(b, hardProject) {
      const cosA = Math.cos(b.angle);
      const sinA = Math.sin(b.angle);
      const ax = b.x - b.halfSeg * cosA;
      const ay = b.y - b.halfSeg * sinA;
      const bx = b.x + b.halfSeg * cosA;
      const by = b.y + b.halfSeg * sinA;

      const restitution = 0.30;
      const friction = 0.28;

      // Left & Right vertical containment walls
      const leftX = geom.localLeft;
      const rightX = geom.localRight;

      const endpoints = [
        [ax, ay],
        [bx, by],
      ];

      for (let k = 0; k < 2; k++) {
        const px = endpoints[k][0];
        const py = endpoints[k][1];

        if (px - b.r < leftX) {
          resolvePointAgainstPlane(b, px, py, 1, 0, leftX - (px - b.r), restitution, friction, hardProject);
        } else if (px + b.r > rightX) {
          resolvePointAgainstPlane(b, px, py, -1, 0, px + b.r - rightX, restitution, friction, hardProject);
        }
      }

      // Dynamic Left & Right slanted funnel walls synced to sideY -> tipY
      const hLeftX = -geom.offsetX;
      const hRightX = geom.headerW - geom.offsetX;
      const cx = geom.localCenterX;
      const sy = geom.localSideY;
      const ty = geom.localTipY;
      const dy = ty - sy;

      // Left slope: (hLeftX, sy) -> (cx, ty)
      const ldx = cx - hLeftX;
      const ldy = dy;
      const lLen = Math.hypot(ldx, ldy) || 1;
      const lnx = ldy / lLen;
      const lny = -ldx / lLen;

      // Right slope: (cx, ty) -> (hRightX, sy)
      const rdx = hRightX - cx;
      const rdy = -dy;
      const rLen = Math.hypot(rdx, rdy) || 1;
      const rnx = rdy / rLen;
      const rny = -rdx / rLen;

      // Recompute endpoints after side-wall correction
      const c2 = Math.cos(b.angle);
      const s2 = Math.sin(b.angle);
      const pts = [
        [b.x - b.halfSeg * c2, b.y - b.halfSeg * s2],
        [b.x + b.halfSeg * c2, b.y + b.halfSeg * s2],
      ];

      for (let k = 0; k < 2; k++) {
        const px = pts[k][0];
        const py = pts[k][1];

        if (dy >= 0) {
          // Convex V-basin: collide against BOTH half-planes seamlessly
          const distL = (px - hLeftX) * lnx + (py - sy) * lny;
          if (distL < b.r) {
            resolvePointAgainstPlane(b, px, py, lnx, lny, b.r - distL, restitution, friction, hardProject);
          }
          const distR = (px - cx) * rnx + (py - ty) * rny;
          if (distR < b.r) {
            resolvePointAgainstPlane(b, px, py, rnx, rny, b.r - distR, restitution, friction, hardProject);
          }
        } else {
          // Upward arch phase: test only the matching side
          if (px <= cx) {
            const distL = (px - hLeftX) * lnx + (py - sy) * lny;
            if (distL < b.r) {
              resolvePointAgainstPlane(b, px, py, lnx, lny, b.r - distL, restitution, friction, hardProject);
            }
          } else {
            const distR = (px - cx) * rnx + (py - ty) * rny;
            if (distR < b.r) {
              resolvePointAgainstPlane(b, px, py, rnx, rny, b.r - distR, restitution, friction, hardProject);
            }
          }
        }
      }
    }

    function solveCapsulePair(a, b) {
      // Broadphase AABB/radius rejection (with 2px visual border clearance)
      const PAIR_PAD = 2;
      const maxReachA = a.halfSeg + a.r + PAIR_PAD;
      const maxReachB = b.halfSeg + b.r;
      const sumReach = maxReachA + maxReachB;
      const dxC = b.x - a.x;
      const dyC = b.y - a.y;
      if (dxC * dxC + dyC * dyC > sumReach * sumReach) return;

      const cosA = Math.cos(a.angle);
      const sinA = Math.sin(a.angle);
      const cosB = Math.cos(b.angle);
      const sinB = Math.sin(b.angle);

      const cp = closestPointsBetweenSegments(
        a.x - a.halfSeg * cosA,
        a.y - a.halfSeg * sinA,
        a.x + a.halfSeg * cosA,
        a.y + a.halfSeg * sinA,
        b.x - b.halfSeg * cosB,
        b.y - b.halfSeg * sinB,
        b.x + b.halfSeg * cosB,
        b.y + b.halfSeg * sinB
      );

      let nx = cp.x2 - cp.x1;
      let ny = cp.y2 - cp.y1;
      const distSq = nx * nx + ny * ny;
      const minDist = a.r + b.r + PAIR_PAD;
      if (distSq >= minDist * minDist) return;

      let dist = Math.sqrt(distSq);
      if (dist < 1e-4) {
        nx = dxC || 0.01;
        ny = dyC || -1;
        const nLen = Math.hypot(nx, ny) || 1;
        nx /= nLen;
        ny /= nLen;
        dist = 0;
      } else {
        nx /= dist;
        ny /= dist;
      }

      const pen = minDist - dist;
      const totalInvMass = a.invMass + b.invMass;
      if (totalInvMass <= 0) return;

      // Crisp positional separation prevents wider NDA/flag capsules from overlapping or wedging
      const corr = (Math.max(0, pen - 0.1) * 0.88) / totalInvMass;
      a.x -= nx * corr * a.invMass;
      a.y -= ny * corr * a.invMass;
      b.x += nx * corr * b.invMass;
      b.y += ny * corr * b.invMass;

      // Contact point on surface
      const cx = cp.x1 + nx * a.r;
      const cy = cp.y1 + ny * a.r;

      const rax = cx - a.x;
      const ray = cy - a.y;
      const rbx = cx - b.x;
      const rby = cy - b.y;

      const rvx = b.vx - b.av * rby - (a.vx - a.av * ray);
      const rvy = b.vy + b.av * rbx - (a.vy + a.av * rax);
      const vn = rvx * nx + rvy * ny;
      if (vn >= 0) return;

      const raCrossN = rax * ny - ray * nx;
      const rbCrossN = rbx * ny - rby * nx;
      const denom =
        totalInvMass +
        raCrossN * raCrossN * a.invI +
        rbCrossN * rbCrossN * b.invI;

      const e = Math.abs(vn) < 1.25 ? 0 : 0.28;
      const j = (-(1 + e) * vn) / denom;
      const ix = j * nx;
      const iy = j * ny;

      a.vx -= ix * a.invMass;
      a.vy -= iy * a.invMass;
      a.av -= raCrossN * j * a.invI;

      b.vx += ix * b.invMass;
      b.vy += iy * b.invMass;
      b.av += rbCrossN * j * b.invI;

      // Tangential friction
      const tx = -ny;
      const ty = nx;
      const rvx2 = b.vx - b.av * rby - (a.vx - a.av * ray);
      const rvy2 = b.vy + b.av * rbx - (a.vy + a.av * rax);
      const vt = rvx2 * tx + rvy2 * ty;
      const raCrossT = rax * ty - ray * tx;
      const rbCrossT = rbx * ty - rby * tx;
      const denomT =
        totalInvMass +
        raCrossT * raCrossT * a.invI +
        rbCrossT * rbCrossT * b.invI;
      const jt = clamp(-vt / denomT, -j * 0.26, j * 0.26);

      a.vx -= jt * tx * a.invMass;
      a.vy -= jt * ty * a.invMass;
      a.av -= raCrossT * jt * a.invI;

      b.vx += jt * tx * b.invMass;
      b.vy += jt * ty * b.invMass;
      b.av += rbCrossT * jt * b.invI;
    }

    function stepPhysics(now) {
      const dtFrame = clamp((now - physics.lastTime) / 16.6667, 0.25, 1.85);
      physics.lastTime = now;

      const SUBSTEPS = 4;
      const subDt = dtFrame / SUBSTEPS;
      const gravity = physics.mode === "ejecting" ? -0.58 : 0.68;
      const linDamp = Math.pow(physics.mode === "ejecting" ? 0.996 : 0.992, subDt);
      const angDamp = Math.pow(physics.mode === "ejecting" ? 0.985 : 0.962, subDt);
      const elapsedDrop = now - physics.dropStartedAt;

      // Activate staggered pills during drop
      for (let i = 0; i < physics.bodies.length; i++) {
        const b = physics.bodies[i];
        if (physics.mode === "falling" && !b.active && elapsedDrop >= b.delayMs) {
          b.active = true;
        }
      }

      for (let step = 0; step < SUBSTEPS; step++) {
        for (let i = 0; i < physics.bodies.length; i++) {
          const b = physics.bodies[i];
          if (!b.active) continue;
          b.vy += gravity * subDt;
          b.vx *= linDamp;
          b.vy *= linDamp;
          b.av *= angDamp;

          // Cap extreme angular velocity
          b.av = clamp(b.av, -0.26, 0.26);

          b.x += b.vx * subDt;
          b.y += b.vy * subDt;
          b.angle += b.av * subDt;
        }

        if (physics.mode === "falling") {
          for (let iter = 0; iter < 5; iter++) {
            for (let i = 0; i < physics.bodies.length; i++) {
              const a = physics.bodies[i];
              if (!a.active) continue;
              for (let j = i + 1; j < physics.bodies.length; j++) {
                const b = physics.bodies[j];
                if (!b.active) continue;
                solveCapsulePair(a, b);
              }
            }
            const isFinal = iter === 4;
            for (let i = 0; i < physics.bodies.length; i++) {
              const b = physics.bodies[i];
              if (!b.active) continue;
              solveFunnelWalls(b, isFinal);
            }
          }
        }
      }

      // Opacity fade, safety bounds & sleep detection
      let allQuiet = true;
      let allEjected = true;

      for (let i = 0; i < physics.bodies.length; i++) {
        const b = physics.bodies[i];
        if (physics.mode === "falling") {
          if (b.active) {
            b.opacity = clamp((b.y + 52) / 90, 0, 1);

            // Safety clamp: ensure pills never escape off-screen below tip
            if (b.y > geom.localTipY + 60 || !Number.isFinite(b.x) || !Number.isFinite(b.y)) {
              b.x = geom.localCenterX + (nextRand() - 0.5) * 80;
              b.y = geom.localSideY - 60;
              b.vx = 0;
              b.vy = 0;
              b.av = 0;
            }

            const speedSq = b.vx * b.vx + b.vy * b.vy;
            if (speedSq < 0.035 && Math.abs(b.av) < 0.004 && b.y > geom.localSideY - 180) {
              b.vx *= 0.7;
              b.vy *= 0.7;
              b.av *= 0.7;
              if (speedSq < 0.004) b.asleep = true;
            } else {
              b.asleep = false;
              allQuiet = false;
            }
          } else {
            allQuiet = false;
          }
        } else if (physics.mode === "ejecting") {
          b.opacity = clamp((b.y + 80) / 140, 0, 1);
          if (b.y > -100 && b.opacity > 0.02) {
            allEjected = false;
          }
        }
      }

      renderBodies();

      if (physics.mode === "ejecting" && (allEjected || now - physics.ejectStartedAt > 1500)) {
        physics.mode = "idle";
        for (let i = 0; i < physics.bodies.length; i++) {
          physics.bodies[i].opacity = 0;
          physics.bodies[i].active = false;
        }
        renderBodies();
        stopLoop();
        return;
      }

      if (physics.mode === "falling" && allQuiet && elapsedDrop > 900) {
        stopLoop();
      }
    }

    function resetBodiesToIdle() {
      stopLoop();
      physics.mode = "idle";
      for (let i = 0; i < physics.bodies.length; i++) {
        physics.bodies[i].opacity = 0;
        physics.bodies[i].active = false;
        physics.bodies[i].asleep = false;
      }
      renderBodies();
    }

    function loop(now) {
      if (!physics.running) return;
      if (!geom.inActiveBand && physics.mode !== "ejecting") {
        stopLoop();
        return;
      }
      stepPhysics(now);
      if (physics.running) {
        physics.rafId = window.requestAnimationFrame(loop);
      }
    }

    function ensureLoopRunning() {
      if (prefersReducedMotion || !physics.bodies.length) return;
      if (!geom.inActiveBand && physics.mode !== "ejecting") return;
      if (physics.running) return;
      physics.running = true;
      physics.lastTime = performance.now();
      physics.rafId = window.requestAnimationFrame(loop);
    }

    function stopLoop() {
      physics.running = false;
      if (physics.rafId) {
        window.cancelAnimationFrame(physics.rafId);
        physics.rafId = 0;
      }
    }

    function evaluatePhysicsTriggers() {
      if (!physics.bodies.length) return;
      if (prefersReducedMotion) {
        stopLoop();
        applyReducedMotionStaticLayout();
        return;
      }

      const hold = geom.progress;

      if (!geom.inActiveBand) {
        // If the user jumped/scrolled completely above the funnel, reset cleanly to idle
        // so the next scroll-down triggers a fresh drop cascade.
        if (hold < 0.30 && physics.mode !== "idle") {
          resetBodiesToIdle();
        } else if (physics.mode !== "ejecting") {
          stopLoop();
        }
        return;
      }

      if (hold >= 0.35 && physics.mode !== "falling") {
        spawnDrop();
      } else if (hold < 0.30 && physics.hasDropped && physics.mode === "falling") {
        triggerAntigravityEject();
      } else if (physics.mode === "falling" || physics.mode === "ejecting") {
        // Check if any body still needs motion when returning into view
        const anyAwake = physics.bodies.some(function (b) {
          return !b.asleep;
        });
        if (anyAwake) ensureLoopRunning();
      }
    }

    let scrollRaf = 0;
    function onScroll() {
      if (!scrollRaf) {
        scrollRaf = window.requestAnimationFrame(function () {
          scrollRaf = 0;
          measureGeometry();
          updateFunnelCurve(false);
          evaluatePhysicsTriggers();
        });
      }
    }

    function onResize() {
      measureGeometry();
      remeasureBodySizes();
      updateFunnelCurve(true);
      if (prefersReducedMotion) {
        applyReducedMotionStaticLayout();
      } else if (physics.mode === "falling") {
        for (let i = 0; i < physics.bodies.length; i++) {
          const b = physics.bodies[i];
          b.x = clamp(b.x, geom.localLeft + b.w * 0.5, geom.localRight - b.w * 0.5);
          b.asleep = false;
        }
        ensureLoopRunning();
      }
    }

    // Boot
    measureGeometry();
    initBodies();
    updateFunnelCurve(true);
    if (prefersReducedMotion) {
      applyReducedMotionStaticLayout();
    } else {
      renderBodies();
      evaluatePhysicsTriggers();
    }

    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });

    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(function () {
        onResize();
      });
      ro.observe(headerEl);
      if (tagsEl) ro.observe(tagsEl);
    }

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(function () {
        onResize();
      });
    }

    return {
      refresh: onResize,
      handleReducedMotionChange: function () {
        updateFunnelCurve(true);
        evaluatePhysicsTriggers();
      },
    };
  }

  /* ------------------------------------------------------------------------
     5. Hero Meon Studio Workbench ([data-workbench])
     Live Auto-Demo Command Palette + Seamless Manual Takeover
     ------------------------------------------------------------------------ */
  const WORKBENCH_ARTICLES = {
    "atlas-grid-engine": {
      id: "atlas-grid-engine",
      key: "works/atlas-grid-engine",
      category: "系统设计",
      title: "网格排版引擎与多端响应式标注",
      summary:
        "面向设计系统团队的确定性排版引擎：将 4px 栅格标尺、同心圆角与断点标注编译为单一结构化规范。",
      status: "已通过审阅",
      qaNote: "QA 四层校验通过 · 上下文可续接 (conv_9a4f)",
      caption: "4px 栅格 · R_in = max(4px, R_out - pad)",
      metrics: [
        { k: "栅格基数", v: "4px / 12 列" },
        { k: "本地资产", v: "14 个文件" },
        { k: "字阶反差", v: "3.73× 桌面" },
      ],
      relations: [
        { dir: "out", type: "applied_in", slug: "opensource/mono-keymap", note: "复用键位标注网格" },
        { dir: "out", type: "related", slug: "vibe/kinetic-proof-grid", note: "同源排版基线" },
        { dir: "in", type: "references", slug: "articles/local-control-plane", note: "架构实证引用" },
      ],
      qa: [
        { layer: "Layer 1 · FrontmatterSchema (Zod)", status: "ok", detail: "字段与 taxonomy ≤ 32 合法" },
        { layer: "Layer 2 · ./assets/* 资产完整性", status: "ok", detail: "14 / 14 文件实存，无断链" },
        { layer: "Layer 3 · preflight-qa.py 跨篇预检", status: "ok", detail: "外壳与 7 级 --cms-fs-* 通过" },
        { layer: "Layer 4 · 脱敏与密钥防泄密", status: "ok", detail: "0 敏感路径 · 0 硬编码密钥" },
      ],
    },
    "mono-keymap": {
      id: "mono-keymap",
      key: "opensource/mono-keymap",
      category: "开源工具",
      title: "MonoKeymap：键盘映射固件调试",
      summary:
        "零依赖本地键盘层配置与宏序列调试器，支持 Apache-2.0 协议分发与离线键位冲突静态校验。",
      status: "已通过审阅",
      qaNote: "QA 四层校验通过 · Apache-2.0 许可证核验",
      caption: "Apache-2.0 · 键位矩阵 12×4 · 0 冲突",
      metrics: [
        { k: "开源协议", v: "Apache-2.0" },
        { k: "交互沙盒", v: "零依赖内嵌" },
        { k: "本地资产", v: "9 个文件" },
      ],
      relations: [
        { dir: "out", type: "references", slug: "works/atlas-grid-engine", note: "引用标注网格" },
        { dir: "in", type: "applied_in", slug: "works/atlas-grid-engine", note: "设计系统落地" },
      ],
      qa: [
        { layer: "Layer 1 · FrontmatterSchema (Zod)", status: "ok", detail: "opensource 扩展字段合法" },
        { layer: "Layer 2 · ./assets/* 资产完整性", status: "ok", detail: "9 / 9 文件实存" },
        { layer: "Layer 3 · 许可证与版本实证", status: "ok", detail: "Apache-2.0 · v1.4.2 通过" },
        { layer: "Layer 4 · 脱敏与密钥扫描", status: "ok", detail: "0 阻断项" },
      ],
    },
    "kinetic-proof-grid": {
      id: "kinetic-proof-grid",
      key: "vibe/kinetic-proof-grid",
      category: "交互实验",
      title: "光学校样网格：动态矢量排版实验",
      summary:
        "以瑞士印刷校样刻度为原型的实时矢量运动实验，在降权沙盒 iframe 内安全渲染。",
      status: "待审阅",
      qaNote: "1 项非阻断提醒 · 缺少独立预览页 index.html",
      caption: 'sandbox="allow-scripts" · 60fps 矢量网格',
      metrics: [
        { k: "沙盒权限", v: "allow-scripts" },
        { k: "帧率预算", v: "60 fps" },
        { k: "本地资产", v: "6 个文件" },
      ],
      relations: [
        { dir: "out", type: "related", slug: "works/atlas-grid-engine", note: "共享校样标尺" },
        { dir: "in", type: "related", slug: "works/atlas-grid-engine", note: "双向关联" },
      ],
      qa: [
        { layer: "Layer 1 · FrontmatterSchema (Zod)", status: "ok", detail: "vibe 轨道字段完整" },
        { layer: "Layer 2 · 静态密钥正则扫描", status: "ok", detail: "未命中敏感密钥模式" },
        { layer: "Layer 3 · 独立入口 index.html", status: "warn", detail: "缺预览入口，待部署禁选" },
        { layer: "Layer 4 · 降权沙盒隔离", status: "ok", detail: "同源隔离策略已启用" },
      ],
    },
    "local-control-plane": {
      id: "local-control-plane",
      key: "articles/local-control-plane",
      category: "工程笔记",
      title: "为什么个人出版需要本地控制面",
      summary:
        "拆解静态站引入 Agent 编排后的状态失控问题，论证 SSOT 明文落盘与隔离分支发布的工程取舍。",
      status: "已上线",
      qaNote: "已上线 · 远端实测 HTTP 200",
      caption: "SSOT 明文盘 · SQLite WAL · 双向互链",
      metrics: [
        { k: "阅读时长", v: "8 分钟" },
        { k: "正向引用", v: "1 篇案例" },
        { k: "本地资产", v: "3 个文件" },
      ],
      relations: [
        { dir: "out", type: "references", slug: "works/atlas-grid-engine", note: "架构实证引用" },
      ],
      qa: [
        { layer: "Layer 1 · FrontmatterSchema (Zod)", status: "ok", detail: "articles 扩展块合法" },
        { layer: "Layer 2 · ./assets/* 资产完整性", status: "ok", detail: "3 / 3 配图实存" },
        { layer: "Layer 3 · 中文排版标尺核验", status: "ok", detail: "无孤字与伪斜体" },
        { layer: "Layer 4 · llms.txt 隐私断言", status: "ok", detail: "PII 0 命中" },
      ],
    },
  };

  const DEMO_SCENARIOS = [
    {
      prompt: "把桌面与 390px 移动端的栅格注释对齐，并复查跨篇反链",
      chips: ["resume: conv_9a4f", "4层 QA 通过", "relations: 2 双向互链"],
      results: [
        { slug: "works/atlas-grid-engine", desc: "桌面 / 390px 栅格注释已对齐", badge: "PASS", tone: "ok" },
        { slug: "opensource/mono-keymap", desc: "applied_in 双向反链实存有效", badge: "2 互链", tone: "accent" },
        { slug: "preflight-qa.py", desc: "14/14 资产与 7 级字阶 0 阻断", badge: "0 错", tone: "ok" },
      ],
    },
    {
      prompt: "打包 2 篇已过 QA 条目与 Lab 漂移到隔离分支并生成 llms.txt",
      chips: ["branch: content/sync-20261229", "配额 148 / 2,000 文件", "PII 断言 0 命中"],
      results: [
        { slug: "works/atlas-grid-engine", desc: "approved · 已纳入隔离预检批次", badge: "READY", tone: "ok" },
        { slug: "exports/lab-slides.json", desc: "图标字节比对同步 Lab 双色漂移", badge: "SYNC", tone: "accent" },
        { slug: "public/llms.txt", desc: "公开索引就绪 · 等待 88% 滑块放行", badge: "GATE", tone: "warn" },
      ],
    },
  ];

  function resolveArticle(rawId) {
    if (!rawId) return WORKBENCH_ARTICLES["atlas-grid-engine"];
    if (WORKBENCH_ARTICLES[rawId]) return WORKBENCH_ARTICLES[rawId];
    const slug = rawId.indexOf("/") !== -1 ? rawId.split("/").pop() : rawId;
    return WORKBENCH_ARTICLES[slug] || WORKBENCH_ARTICLES["atlas-grid-engine"];
  }

  function initWorkbench(squircleEngine, gateController) {
    const wb = document.querySelector("[data-workbench]");
    if (!wb) return null;

    const stationBtns = Array.from(wb.querySelectorAll("[data-station]"));
    const stationViews = Array.from(wb.querySelectorAll("[data-station-view]"));
    const articleBtns = Array.from(wb.querySelectorAll("[data-article-id]"));
    const viewportBtns = Array.from(wb.querySelectorAll("[data-viewport]"));
    const canvasThemeBtn = wb.querySelector("[data-canvas-theme]");
    const inspectorTabs = Array.from(wb.querySelectorAll("[data-inspector-tab]"));
    const inspectorPanels = Array.from(wb.querySelectorAll("[data-inspector-panel]"));

    const paletteEl = wb.querySelector("[data-demo-palette]");
    const typedEl = wb.querySelector("[data-palette-typed]");
    const chipsEl = wb.querySelector("[data-palette-chips]");
    const resultsEl = wb.querySelector("[data-palette-results]");
    const closeBtn = wb.querySelector("[data-palette-close]");
    const replayBtn = wb.querySelector("[data-palette-replay]");

    const state = {
      station: "library",
      articleId: "atlas-grid-engine",
      viewport: "desktop",
      canvasTheme: "light",
      inspectorTab: "preview",
      paletteVisible: Boolean(
        paletteEl &&
          !paletteEl.hasAttribute("hidden") &&
          !paletteEl.classList.contains("is-hidden")
      ),
      paletteDismissed: false,
      inView: false,
      hasDoneInitialHold: false,
      scenarioIndex: 0,
      timers: [],
    };

    function clearDemoTimers() {
      for (let i = 0; i < state.timers.length; i++) {
        window.clearTimeout(state.timers[i]);
      }
      state.timers = [];
    }

    function addDemoTimer(fn, delay) {
      const id = window.setTimeout(fn, delay);
      state.timers.push(id);
      return id;
    }

    function syncReplayButton() {
      if (!replayBtn) return;
      replayBtn.classList.toggle("is-available", !state.paletteVisible);
      replayBtn.setAttribute("aria-pressed", String(state.paletteVisible));
    }

    function dismissPalette() {
      clearDemoTimers();
      state.paletteVisible = false;
      state.paletteDismissed = true;
      if (paletteEl) {
        paletteEl.classList.add("is-dismissed", "is-hidden");
        paletteEl.setAttribute("aria-hidden", "true");
      }
      syncReplayButton();
    }

    function renderPaletteStatic(scenario) {
      if (!typedEl || !chipsEl || !resultsEl) return;
      typedEl.textContent = scenario.prompt;
      chipsEl.innerHTML = scenario.chips
        .map(function (chip) {
          return '<span class="palette-chip is-in">' + escapeHtml(chip) + "</span>";
        })
        .join("");
      resultsEl.innerHTML = scenario.results
        .map(function (row) {
          return (
            '<div class="palette-result is-in">' +
            '<span class="palette-result-slug">' +
            escapeHtml(row.slug) +
            "</span>" +
            '<span class="palette-result-desc">' +
            escapeHtml(row.desc) +
            "</span>" +
            '<span class="palette-result-badge is-' +
            row.tone +
            '">' +
            escapeHtml(row.badge) +
            "</span>" +
            "</div>"
          );
        })
        .join("");
    }

    function runDemoCycle() {
      if (!paletteEl || !typedEl || !chipsEl || !resultsEl) return;
      if (state.paletteDismissed || !state.paletteVisible || !state.inView) return;

      clearDemoTimers();
      const scenario = DEMO_SCENARIOS[state.scenarioIndex % DEMO_SCENARIOS.length];

      if (prefersReducedMotion) {
        renderPaletteStatic(scenario);
        return;
      }

      typedEl.textContent = "";
      chipsEl.innerHTML = "";
      resultsEl.innerHTML = "";
      paletteEl.classList.remove("is-typing-done");

      // Phase 1: 600ms cursor blink
      addDemoTimer(function () {
        const chars = Array.from(scenario.prompt);
        let idx = 0;

        function typeNext() {
          if (state.paletteDismissed || !state.paletteVisible || !state.inView) return;
          if (idx < chars.length) {
            const ch = chars[idx++];
            typedEl.textContent += ch;
            const isPauseChar = ch === "，" || ch === " " || ch === "、";
            const delay = (isPauseChar ? 90 : 38) + Math.floor(Math.random() * 37);
            addDemoTimer(typeNext, delay);
          } else {
            paletteEl.classList.add("is-typing-done");
            revealChipsAndResults(scenario);
          }
        }

        typeNext();
      }, 600);
    }

    function revealChipsAndResults(scenario) {
      if (!chipsEl || !resultsEl) return;

      // Phase 2: stagger semantic chips
      scenario.chips.forEach(function (chip, idx) {
        addDemoTimer(function () {
          if (state.paletteDismissed || !state.paletteVisible) return;
          const span = document.createElement("span");
          span.className = "palette-chip";
          span.textContent = chip;
          chipsEl.appendChild(span);
          void span.offsetWidth;
          window.requestAnimationFrame(function () {
            span.classList.add("is-in");
          });
        }, 220 + idx * 140);
      });

      const chipsEnd = 220 + scenario.chips.length * 140 + 140;

      // Phase 3: stagger 3 validation result rows
      scenario.results.forEach(function (row, idx) {
        addDemoTimer(function () {
          if (state.paletteDismissed || !state.paletteVisible) return;
          const item = document.createElement("div");
          item.className = "palette-result";
          item.innerHTML =
            '<span class="palette-result-slug">' +
            escapeHtml(row.slug) +
            "</span>" +
            '<span class="palette-result-desc">' +
            escapeHtml(row.desc) +
            "</span>" +
            '<span class="palette-result-badge is-' +
            row.tone +
            '">' +
            escapeHtml(row.badge) +
            "</span>";
          resultsEl.appendChild(item);
          void item.offsetWidth;
          window.requestAnimationFrame(function () {
            item.classList.add("is-in");
          });
        }, chipsEnd + idx * 165);
      });

      // Phase 4: hold 5.5s then cycle cleanly to next scenario
      const resultsEnd = chipsEnd + scenario.results.length * 165;
      addDemoTimer(function () {
        if (state.paletteDismissed || !state.paletteVisible || !state.inView) return;
        state.scenarioIndex = (state.scenarioIndex + 1) % DEMO_SCENARIOS.length;
        runDemoCycle();
      }, resultsEnd + 5500);
    }

    function startOrResumeDemo() {
      if (!paletteEl || !typedEl || !chipsEl || !resultsEl) return;
      if (state.paletteDismissed || !state.paletteVisible || !state.inView) return;

      clearDemoTimers();
      const currentScenario = DEMO_SCENARIOS[state.scenarioIndex % DEMO_SCENARIOS.length];
      renderPaletteStatic(currentScenario);
      paletteEl.classList.add("is-typing-done");

      if (prefersReducedMotion) return;

      // Hold the fully populated first scenario for 3.2s so first-frame / screenshots never show a blank void
      const holdMs = state.hasDoneInitialHold ? 2600 : 3200;
      addDemoTimer(function () {
        if (state.paletteDismissed || !state.paletteVisible || !state.inView) return;
        state.hasDoneInitialHold = true;
        state.scenarioIndex = (state.scenarioIndex + 1) % DEMO_SCENARIOS.length;
        runDemoCycle();
      }, holdMs);
    }

    function openAndReplayPalette() {
      if (!paletteEl) return;
      if (state.station !== "library") {
        setStation("library", true);
      }
      if (state.inspectorTab !== "preview") {
        setInspectorTab("preview", true);
      }
      state.paletteDismissed = false;
      state.paletteVisible = true;
      state.inView = true;
      state.hasDoneInitialHold = true;
      state.scenarioIndex = 0;
      paletteEl.classList.remove("is-dismissed", "is-hidden");
      paletteEl.removeAttribute("aria-hidden");
      setHidden(paletteEl, false);
      syncReplayButton();
      if (squircleEngine) squircleEngine.refreshAll(paletteEl);
      runDemoCycle();
    }

    function setStation(nextStation, keepPalette) {
      if (!keepPalette && state.paletteVisible) {
        dismissPalette();
      }
      state.station = nextStation;

      stationBtns.forEach(function (btn) {
        const active = btn.getAttribute("data-station") === nextStation;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-pressed", String(active));
        if (active) btn.setAttribute("aria-current", "page");
        else btn.removeAttribute("aria-current");
      });

      stationViews.forEach(function (view) {
        const match = view.getAttribute("data-station-view") === nextStation;
        setHidden(view, !match);
        view.classList.toggle("is-active", match);
        if (match && squircleEngine) {
          squircleEngine.refreshAll(view);
        }
      });
    }

    function renderArticleIntoInspector(article) {
      const previewPanel = wb.querySelector('[data-inspector-panel="preview"]');
      const relationsPanel = wb.querySelector('[data-inspector-panel="relations"]');
      const qaPanel = wb.querySelector('[data-inspector-panel="qa"]');

      // Update targeted preview slots if present
      const titleSlot = wb.querySelector("[data-preview-title]");
      const slugSlot = wb.querySelector("[data-preview-slug]");
      const summarySlot = wb.querySelector("[data-preview-summary]");
      const captionSlot = wb.querySelector("[data-preview-caption]");
      const qaNoteSlot = wb.querySelector("[data-preview-qa-note]");
      const metricsSlot = wb.querySelector("[data-preview-metrics]");

      if (titleSlot) titleSlot.textContent = article.title;
      if (slugSlot) slugSlot.textContent = article.key + "/index.html";
      if (summarySlot) summarySlot.textContent = article.summary;
      if (captionSlot) captionSlot.textContent = article.caption;
      if (qaNoteSlot) qaNoteSlot.textContent = article.qaNote;

      if (metricsSlot) {
        metricsSlot.innerHTML = article.metrics
          .map(function (m) {
            return (
              '<div class="wb-metric-cell">' +
              '<span class="wb-metric-k">' +
              escapeHtml(m.k) +
              "</span>" +
              '<strong class="wb-metric-v">' +
              escapeHtml(m.v) +
              "</strong>" +
              "</div>"
            );
          })
          .join("");
      }

      // Relations slot
      const relListSlot = relationsPanel
        ? relationsPanel.querySelector("[data-relations-list]") || relationsPanel
        : null;
      if (relListSlot && relListSlot.hasAttribute("data-relations-list")) {
        relListSlot.innerHTML = article.relations
          .map(function (r) {
            const dirLabel = r.dir === "in" ? "被引用" : "引用了";
            return (
              '<button type="button" class="wb-rel-row" data-jump-article="' +
              escapeHtml(r.slug) +
              '">' +
              '<span class="wb-rel-dir">' +
              dirLabel +
              "</span>" +
              '<span class="wb-rel-type">' +
              escapeHtml(r.type) +
              "</span>" +
              '<span class="wb-rel-slug">' +
              escapeHtml(r.slug) +
              "</span>" +
              '<span class="wb-rel-note">' +
              escapeHtml(r.note) +
              "</span>" +
              "</button>"
            );
          })
          .join("");

        relListSlot.querySelectorAll("[data-jump-article]").forEach(function (jumpBtn) {
          jumpBtn.addEventListener("click", function () {
            const target = jumpBtn.getAttribute("data-jump-article");
            selectArticle(target);
          });
        });
      }

      // QA slot
      const qaListSlot = qaPanel
        ? qaPanel.querySelector("[data-qa-list]") || qaPanel
        : null;
      if (qaListSlot && qaListSlot.hasAttribute("data-qa-list")) {
        qaListSlot.innerHTML = article.qa
          .map(function (row) {
            const isOk = row.status === "ok";
            return (
              '<div class="wb-qa-row">' +
              '<span class="wb-qa-badge is-' +
              (isOk ? "ok" : "warn") +
              '">' +
              (isOk ? "通过" : "提醒") +
              "</span>" +
              '<span class="wb-qa-layer">' +
              escapeHtml(row.layer) +
              "</span>" +
              '<span class="wb-qa-detail">' +
              escapeHtml(row.detail) +
              "</span>" +
              "</div>"
            );
          })
          .join("");
      }

      if (previewPanel) {
        previewPanel.setAttribute("data-current-article", article.id);
      }
    }

    function selectArticle(rawId) {
      if (state.paletteVisible) dismissPalette();
      const article = resolveArticle(rawId);
      state.articleId = article.id;

      articleBtns.forEach(function (btn) {
        const btnArticle = resolveArticle(btn.getAttribute("data-article-id"));
        const active = btnArticle.id === article.id;
        btn.classList.toggle("is-active", active);
        btn.classList.toggle("is-selected", active);
        btn.setAttribute("aria-selected", String(active));
      });

      renderArticleIntoInspector(article);
    }

    function setViewport(nextViewport) {
      if (state.paletteVisible) dismissPalette();
      state.viewport = nextViewport === "mobile" ? "mobile" : "desktop";

      viewportBtns.forEach(function (btn) {
        const active = btn.getAttribute("data-viewport") === state.viewport;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-pressed", String(active));
      });

      const canvas =
        wb.querySelector("[data-preview-canvas]") ||
        wb.querySelector('[data-inspector-panel="preview"]');
      if (canvas) {
        canvas.classList.toggle("is-mobile", state.viewport === "mobile");
        canvas.setAttribute("data-active-viewport", state.viewport);
      }
      wb.setAttribute("data-active-viewport", state.viewport);
      if (squircleEngine && canvas) squircleEngine.refreshAll(canvas);
    }

    function toggleCanvasTheme() {
      if (state.paletteVisible) dismissPalette();
      state.canvasTheme = state.canvasTheme === "light" ? "dark" : "light";

      const canvas =
        wb.querySelector("[data-preview-canvas]") ||
        wb.querySelector('[data-inspector-panel="preview"]');

      if (canvas) {
        canvas.setAttribute("data-theme", state.canvasTheme);
        canvas.classList.toggle("is-dark", state.canvasTheme === "dark");
      }

      if (canvasThemeBtn) {
        const isDark = state.canvasTheme === "dark";
        canvasThemeBtn.classList.toggle("is-dark", isDark);
        canvasThemeBtn.classList.toggle("is-active", isDark);
        canvasThemeBtn.setAttribute("aria-pressed", String(isDark));
        canvasThemeBtn.setAttribute("data-canvas-theme", state.canvasTheme);
        if (!canvasThemeBtn.querySelector("svg")) {
          canvasThemeBtn.textContent = isDark ? "画布：深色" : "画布：浅色";
        }
      }
    }

    function setInspectorTab(nextTab, keepPalette) {
      if (!keepPalette && state.paletteVisible) dismissPalette();
      state.inspectorTab = nextTab;

      inspectorTabs.forEach(function (tab) {
        const active = tab.getAttribute("data-inspector-tab") === nextTab;
        tab.classList.toggle("is-active", active);
        tab.setAttribute("aria-selected", String(active));
      });

      inspectorPanels.forEach(function (panel) {
        const match = panel.getAttribute("data-inspector-panel") === nextTab;
        setHidden(panel, !match);
        panel.classList.toggle("is-active", match);
        if (match && squircleEngine) squircleEngine.refreshAll(panel);
      });
    }

    // Bind station buttons
    stationBtns.forEach(function (btn) {
      btn.addEventListener("click", function () {
        const next = btn.getAttribute("data-station");
        if (next) setStation(next, false);
      });
    });

    // Bind article items
    articleBtns.forEach(function (btn) {
      btn.addEventListener("click", function () {
        selectArticle(btn.getAttribute("data-article-id"));
      });
    });

    // Bind viewport controls
    viewportBtns.forEach(function (btn) {
      btn.addEventListener("click", function () {
        setViewport(btn.getAttribute("data-viewport"));
      });
    });

    // Bind canvas theme toggle
    if (canvasThemeBtn) {
      const initTheme = canvasThemeBtn.getAttribute("data-canvas-theme");
      if (initTheme === "dark") state.canvasTheme = "dark";
      canvasThemeBtn.addEventListener("click", toggleCanvasTheme);
    }

    // Bind inspector tabs
    inspectorTabs.forEach(function (tab) {
      tab.addEventListener("click", function () {
        const next = tab.getAttribute("data-inspector-tab");
        if (next) setInspectorTab(next);
      });
    });

    // Bind palette close & replay
    if (closeBtn) {
      closeBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        dismissPalette();
      });
    }

    if (replayBtn) {
      replayBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        openAndReplayPalette();
      });
    }

    // Esc key dismisses floating demo palette (matching "Esc 收起" hint)
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && state.paletteVisible) {
        dismissPalette();
      }
    });

    // Sidebar jump links into #gate switch target sandbox mode seamlessly
    wb.querySelectorAll('a[href="#gate"]').forEach(function (link) {
      link.addEventListener("click", function () {
        if (state.paletteVisible) dismissPalette();
        if (gateController && typeof gateController.setGateMode === "function") {
          const mode = link.hasAttribute("data-jump-evolution") ? "evolution" : "release";
          gateController.setGateMode(mode);
        }
      });
    });

    // Micro-interactions inside secondary stations (Intake tracks & Lab items)
    wb.querySelectorAll(".wb-track-chip").forEach(function (chip) {
      chip.addEventListener("click", function () {
        wb.querySelectorAll(".wb-track-chip").forEach(function (c) {
          c.classList.toggle("is-selected", c === chip);
        });
      });
    });

    wb.querySelectorAll(".wb-lab-item").forEach(function (item) {
      item.addEventListener("click", function () {
        wb.querySelectorAll(".wb-lab-item").forEach(function (it) {
          it.classList.toggle("is-active", it === item);
        });
      });
    });

    // Hydrate complete Scenario 0 on first paint so there is zero blank white hole
    if (paletteEl) {
      renderPaletteStatic(DEMO_SCENARIOS[0]);
      paletteEl.classList.add("is-typing-done");
    }

    // Observe workbench visibility to start/pause auto-demo cleanly
    if (paletteEl && "IntersectionObserver" in window) {
      const io = new IntersectionObserver(
        function (entries) {
          for (let i = 0; i < entries.length; i++) {
            const entry = entries[i];
            if (entry.target !== wb) continue;
            const visible = entry.isIntersecting;
            if (visible && !state.inView) {
              state.inView = true;
              if (!state.paletteDismissed && state.paletteVisible) {
                startOrResumeDemo();
              }
            } else if (!visible && state.inView) {
              state.inView = false;
              clearDemoTimers();
            }
          }
        },
        { threshold: 0.22 }
      );
      io.observe(wb);
    } else if (paletteEl) {
      state.inView = true;
      startOrResumeDemo();
    }

    // Sync initial state without dismissing the initial palette
    renderArticleIntoInspector(WORKBENCH_ARTICLES[state.articleId]);
    syncReplayButton();

    return {
      dismissPalette: dismissPalette,
      replayPalette: openAndReplayPalette,
    };
  }

  /* ------------------------------------------------------------------------
     6. #gate Dual-Mode Sandbox (Two-Stage 88% Slider + Skill Evolution)
     ------------------------------------------------------------------------ */
  function initGateSandbox(squircleEngine) {
    const modeBtns = Array.from(document.querySelectorAll("[data-gate-mode]"));
    const modePanels = Array.from(document.querySelectorAll("[data-gate-panel]"));

    let remeasureSlider = function () {};

    const gateCardWrap = document.querySelector(".gate-card-wrap") || document.querySelector("#gate");

    function refreshGateSquircles() {
      if (squircleEngine && gateCardWrap) {
        squircleEngine.refreshAll(gateCardWrap);
      }
    }

    function setGateMode(nextMode) {
      modeBtns.forEach(function (btn) {
        const active = btn.getAttribute("data-gate-mode") === nextMode;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-selected", String(active));
        btn.setAttribute("aria-pressed", String(active));
      });

      modePanels.forEach(function (panel) {
        const match = panel.getAttribute("data-gate-panel") === nextMode;
        setHidden(panel, !match);
        panel.classList.toggle("is-active", match);
      });

      refreshGateSquircles();

      if (nextMode === "release") {
        window.requestAnimationFrame(function () {
          remeasureSlider();
        });
      }
    }

    modeBtns.forEach(function (btn) {
      btn.addEventListener("click", function () {
        const next = btn.getAttribute("data-gate-mode");
        if (next) setGateMode(next);
      });
    });

    /* --- Panel A: Two-Stage Release Gate + 88% Pointer Slider --- */
    const releaseNodes = Array.from(document.querySelectorAll("[data-release-item]"));
    const releaseCheckboxes = releaseNodes
      .map(function (node) {
        return node.tagName === "INPUT"
          ? node
          : node.querySelector('input[type="checkbox"]');
      })
      .filter(function (cb) {
        return Boolean(cb && !cb.disabled);
      });

    const packBtn = document.querySelector("[data-pack-btn]");
    const batchBadge = document.querySelector("[data-batch-badge]");
    const batchSummary = document.querySelector("[data-batch-summary]");
    const batchDiff = document.querySelector("[data-batch-diff]");

    const trackEl = document.querySelector("[data-slide-track]");
    const thumbEl = document.querySelector("[data-slide-thumb]");
    const fillEl = document.querySelector("[data-slide-fill]");
    const labelEl = document.querySelector("[data-slide-label]");
    const doneEl = document.querySelector("[data-slide-done]");
    const progressEl = document.querySelector("[data-slide-progress]");
    const resetBtn = document.querySelector("[data-slide-reset]");

    const CONFIRM_THRESHOLD = 0.88;

    const releaseState = {
      batchReady: true,
      packing: false,
      released: false,
      branchName: "content/sync-20261229-7c4e",
      progress: 0,
      dragging: false,
      trackWidth: 0,
      thumbWidth: 44,
      trackPad: 4,
      drag: null,
    };

    function getSelectedReleaseItems() {
      return releaseCheckboxes
        .filter(function (cb) {
          return cb.checked;
        })
        .map(function (cb) {
          return (
            cb.value ||
            cb.getAttribute("data-release-item") ||
            (cb.closest("[data-release-item]") &&
              cb.closest("[data-release-item]").getAttribute("data-release-item")) ||
            "item"
          );
        });
    }

    function measureSlider() {
      if (!trackEl || !thumbEl) return;
      releaseState.trackWidth = trackEl.clientWidth;
      releaseState.thumbWidth = thumbEl.offsetWidth || 44;
      const cs = window.getComputedStyle(trackEl);
      const padLeft = parseFloat(cs.paddingLeft);
      releaseState.trackPad = Number.isFinite(padLeft) && padLeft > 0 ? padLeft : 4;
    }

    const THUMB_ICON_CHEVRON =
      '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="m6 17 5-5-5-5"/><path d="m13 17 5-5-5-5"/></svg>';
    const THUMB_ICON_CHECK =
      '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M20 6 9 17l-5-5"/></svg>';
    let lastThumbIconState = null;

    function renderSlider() {
      if (!trackEl || !thumbEl) return;
      measureSlider();

      const maxTravel = Math.max(
        0,
        releaseState.trackWidth - releaseState.trackPad * 2 - releaseState.thumbWidth
      );
      const disabled =
        !releaseState.batchReady || releaseState.packing || releaseState.released;
      const effective = releaseState.released ? 1 : releaseState.progress;
      const offsetPx = effective * maxTravel;
      const nearConfirm = effective >= CONFIRM_THRESHOLD;

      trackEl.classList.toggle("is-dragging", releaseState.dragging);
      trackEl.classList.toggle("is-confirmed", releaseState.released);
      trackEl.classList.toggle("is-done", releaseState.released);
      trackEl.classList.toggle("is-confirming", releaseState.released);
      trackEl.classList.toggle("is-ready", nearConfirm);
      trackEl.classList.toggle("is-disabled", !releaseState.batchReady || releaseState.packing);

      thumbEl.classList.toggle("is-dragging", releaseState.dragging);
      thumbEl.classList.toggle("is-ready", nearConfirm || releaseState.released);
      thumbEl.style.transform = "translate3d(" + offsetPx.toFixed(1) + "px, 0, 0)";
      thumbEl.setAttribute("aria-valuenow", String(Math.round(effective * 100)));
      thumbEl.setAttribute("aria-disabled", String(disabled));
      thumbEl.setAttribute("tabindex", disabled ? "-1" : "0");

      const showCheck = nearConfirm || releaseState.released;
      if (showCheck !== lastThumbIconState) {
        lastThumbIconState = showCheck;
        thumbEl.innerHTML = showCheck ? THUMB_ICON_CHECK : THUMB_ICON_CHEVRON;
      }

      if (fillEl) {
        const rightClipPx = releaseState.released
          ? 0
          : effective > 0 && releaseState.trackWidth > 0
            ? Math.max(
                0,
                releaseState.trackWidth -
                  (releaseState.trackPad + offsetPx + releaseState.thumbWidth)
              )
            : releaseState.trackWidth;
        fillEl.style.opacity = releaseState.released || effective > 0 ? "1" : "0";
        fillEl.style.clipPath = "inset(0 " + rightClipPx.toFixed(1) + "px 0 0)";
      }

      if (labelEl) {
        setHidden(labelEl, releaseState.released);
        if (!releaseState.released) {
          labelEl.style.opacity = String(Math.max(0, 1 - effective * 1.65));
          labelEl.textContent = releaseState.batchReady
            ? "向右滑动确认合入 main 并上线"
            : "请先点击「打包预检」生成隔离分支";
        }
      }

      if (doneEl) {
        setHidden(doneEl, !releaseState.released);
      }

      if (progressEl) {
        progressEl.textContent = releaseState.released
          ? "100% · 已合入"
          : Math.round(effective * 100) + "% / 88%";
      }

      if (resetBtn) {
        setHidden(resetBtn, !releaseState.released);
      }
    }

    remeasureSlider = renderSlider;

    function updateReleaseSummary() {
      const selected = getSelectedReleaseItems();
      const count = selected.length;
      const files = count === 0 ? 0 : 76 + count * 36;
      const sizeMb = count === 0 ? "0 MB" : (7.8 + count * 5.4).toFixed(1) + " MB";

      if (batchSummary) {
        batchSummary.textContent =
          count === 0
            ? "未勾选条目 · 请至少勾选 1 篇过检稿件"
            : "已选 " +
              count +
              " 篇 · 预估 " +
              files +
              " / 2,000 文件 · " +
              sizeMb +
              " / 1 GB";
      }

      if (packBtn) {
        packBtn.disabled = releaseState.packing || count === 0;
        packBtn.textContent = releaseState.packing
          ? "Stage 1 隔离打包中…"
          : releaseState.batchReady
            ? "重新打包预检"
            : "Stage 1 打包预检";
      }

      if (batchDiff && !releaseState.packing) {
        if (count === 0) {
          batchDiff.textContent = "# 等待勾选通过四层 QA 的条目以生成隔离预检分支…";
        } else {
          const lines = [
            "branch  " + releaseState.branchName + " (main untouched)",
            "+ site/src/data/studio-manifest.json (+" + count + " 累计对齐)",
            "+ site/public/llms*.txt (+" + count + " 公开索引 · PII 0)",
            "~ site/src/data/lab-slides.json (同步 Lab 漂移)",
          ];
          batchDiff.textContent = lines.join("\n");
        }
      }
    }

    function setBadge(el, text, tone) {
      if (!el) return;
      el.textContent = text;
      el.classList.remove(
        "is-ok",
        "is-warn",
        "is-accent",
        "is-danger",
        "pill-tag--ok",
        "pill-tag--warn",
        "pill-tag--accent",
        "pill-tag--danger"
      );
      if (tone) {
        el.classList.add("is-" + tone, "pill-tag--" + tone);
      }
      el.setAttribute("data-tone", tone || "");
    }

    releaseCheckboxes.forEach(function (cb) {
      cb.addEventListener("change", function () {
        releaseState.batchReady = false;
        releaseState.released = false;
        releaseState.progress = 0;
        setBadge(batchBadge, "勾选已变更 · 待打包预检", "warn");
        updateReleaseSummary();
        renderSlider();
      });
    });

    if (packBtn) {
      packBtn.addEventListener("click", function () {
        const selected = getSelectedReleaseItems();
        if (!selected.length || releaseState.packing) return;
        releaseState.packing = true;
        releaseState.released = false;
        releaseState.progress = 0;
        setBadge(batchBadge, "隔离分支构建预检中…", "accent");
        updateReleaseSummary();
        renderSlider();

        window.setTimeout(function () {
          const hash = Math.floor(0x1000 + Math.random() * 0xefff).toString(16);
          releaseState.branchName = "content/sync-20261229-" + hash;
          releaseState.packing = false;
          releaseState.batchReady = true;
          setBadge(batchBadge, "预检分支就绪 · 滑块已解锁", "ok");
          updateReleaseSummary();
          renderSlider();
        }, 540);
      });
    }

    function confirmRelease() {
      if (!releaseState.batchReady || releaseState.packing || releaseState.released) return;
      releaseState.released = true;
      releaseState.progress = 1;
      releaseState.dragging = false;
      setBadge(batchBadge, "Stage 2 已合入 main · 巡检 200", "ok");
      renderSlider();
    }

    if (thumbEl) {
      thumbEl.addEventListener("pointerdown", function (e) {
        if (!releaseState.batchReady || releaseState.packing || releaseState.released) return;
        if (e.pointerType === "mouse" && e.button !== 0) return;

        measureSlider();
        const maxTravel = Math.max(
          1,
          releaseState.trackWidth - releaseState.trackPad * 2 - releaseState.thumbWidth
        );
        e.preventDefault();
        if (typeof thumbEl.setPointerCapture === "function") {
          thumbEl.setPointerCapture(e.pointerId);
        }
        releaseState.drag = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startProgress: releaseState.progress,
          maxTravel: maxTravel,
        };
        releaseState.dragging = true;
        renderSlider();
      });

      thumbEl.addEventListener("pointermove", function (e) {
        if (!releaseState.drag || releaseState.drag.pointerId !== e.pointerId) return;
        const delta = e.clientX - releaseState.drag.startX;
        releaseState.progress = clamp(
          releaseState.drag.startProgress + delta / releaseState.drag.maxTravel,
          0,
          1
        );
        renderSlider();
      });

      function endSlide(e, cancelled) {
        if (!releaseState.drag || releaseState.drag.pointerId !== e.pointerId) return;
        releaseState.drag = null;
        if (
          typeof thumbEl.hasPointerCapture === "function" &&
          thumbEl.hasPointerCapture(e.pointerId)
        ) {
          thumbEl.releasePointerCapture(e.pointerId);
        }
        const finalProgress = releaseState.progress;
        releaseState.dragging = false;

        if (!cancelled && finalProgress >= CONFIRM_THRESHOLD) {
          confirmRelease();
        } else {
          releaseState.progress = 0;
          renderSlider();
        }
      }

      thumbEl.addEventListener("pointerup", function (e) {
        endSlide(e, false);
      });
      thumbEl.addEventListener("pointercancel", function (e) {
        endSlide(e, true);
      });

      thumbEl.addEventListener("keydown", function (e) {
        if (!releaseState.batchReady || releaseState.packing || releaseState.released) return;
        if (e.key === "End" || e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          confirmRelease();
        }
      });
    }

    if (resetBtn) {
      resetBtn.addEventListener("click", function () {
        releaseState.released = false;
        releaseState.batchReady = true;
        releaseState.progress = 0;
        setBadge(batchBadge, "预检分支就绪 · 可重新体验", "ok");
        renderSlider();
      });
    }

    if (typeof ResizeObserver !== "undefined" && trackEl) {
      const sliderRo = new ResizeObserver(function () {
        renderSlider();
      });
      sliderRo.observe(trackEl);
    } else {
      window.addEventListener("resize", renderSlider, { passive: true });
    }

    updateReleaseSummary();
    renderSlider();

    /* --- Panel B: Skill Controlled Evolution Sandbox --- */
    const evoDismissBtn = document.querySelector("[data-evo-dismiss]");
    const evoPromoteBtn = document.querySelector("[data-evo-promote]");
    const evoRollbackBtn = document.querySelector("[data-evo-rollback]");
    const evoSkipCard = document.querySelector("[data-evo-skip-card]");
    const evoStepsRoot = document.querySelector("[data-evo-steps]");
    const evoDiffEl = document.querySelector("[data-evo-diff]");
    const evoLinesEl = document.querySelector("[data-evo-lines]");
    const evoStatusEl = document.querySelector("[data-evo-status]");

    const evoStepItems = evoStepsRoot
      ? Array.from(evoStepsRoot.querySelectorAll("[data-step], .evo-step"))
      : [];
    const initialFirstStepActive = Boolean(
      evoStepItems[0] && evoStepItems[0].classList.contains("is-active")
    );
    const evoPanel = document.querySelector('[data-gate-panel="evolution"]');

    const evoState = {
      skipDismissed: false,
      promoting: false,
      promoted: false,
      timers: [],
    };

    const EVO_STAGE_LABELS = [
      "阶段 1/5 · 排队中：进入 meon-portfolio-case 串行互斥队列",
      "阶段 2/5 · 备份快照：完整冷备至 data/backups/skills/meon-portfolio-case-20261229-a84f",
      "阶段 3/5 · 合并规则：Anti-Bloat 去重合并至 references/layout-guard.md",
      "阶段 4/5 · 核对变更：运行 diff -ruN 核验行数预算 (+12 -2)",
      "阶段 5/5 · 已生效：规则已合入 meon-portfolio-case（312 → 322 行），支持一键回滚",
    ];

    function clearEvoTimers() {
      for (let i = 0; i < evoState.timers.length; i++) {
        window.clearTimeout(evoState.timers[i]);
      }
      evoState.timers = [];
    }

    function setEvoStatus(msg) {
      if (evoStatusEl) evoStatusEl.textContent = msg;
    }

    function refreshEvoSquircle() {
      refreshGateSquircles();
    }

    if (evoDismissBtn) {
      evoDismissBtn.addEventListener("click", function () {
        if (evoState.skipDismissed) return;
        evoState.skipDismissed = true;
        if (evoSkipCard) {
          evoSkipCard.classList.add("is-dismissed");
          setHidden(evoSkipCard, true);
        }
        evoDismissBtn.disabled = true;
        evoDismissBtn.textContent = "已清理噪音卡";
        setEvoStatus("已清理 1 条 skip 噪音提案，主 SKILL.md 保持零膨胀。");
        refreshEvoSquircle();
      });
    }

    if (evoPromoteBtn) {
      evoPromoteBtn.addEventListener("click", function () {
        if (evoState.promoting || evoState.promoted) return;
        evoState.promoting = true;
        evoPromoteBtn.disabled = true;
        evoPromoteBtn.textContent = "串行合并中…";
        clearEvoTimers();

        const stepCount = Math.max(evoStepItems.length, EVO_STAGE_LABELS.length);
        const interval = prefersReducedMotion ? 40 : 340;

        for (let idx = 0; idx < stepCount; idx++) {
          (function (stepIdx) {
            const t = window.setTimeout(function () {
              const isLast = stepIdx === stepCount - 1;
              evoStepItems.forEach(function (chip, i) {
                chip.classList.toggle("is-done", i < stepIdx || (isLast && i === stepIdx));
                chip.classList.toggle("is-active", i === stepIdx && !isLast);
              });

              if (EVO_STAGE_LABELS[stepIdx]) {
                setEvoStatus(EVO_STAGE_LABELS[stepIdx]);
              }

              if (isLast) {
                evoState.promoting = false;
                evoState.promoted = true;
                if (evoDiffEl) {
                  setHidden(evoDiffEl, false);
                  evoDiffEl.classList.add("is-open");
                }
                if (evoLinesEl) {
                  evoLinesEl.textContent = "322 / 420 行 · +10 行 · 体量健康";
                }
                setHidden(evoPromoteBtn, true);
                if (evoRollbackBtn) {
                  setHidden(evoRollbackBtn, false);
                  evoRollbackBtn.disabled = false;
                }
                refreshEvoSquircle();
              }
            }, stepIdx * interval);
            evoState.timers.push(t);
          })(idx);
        }
      });
    }

    if (evoRollbackBtn) {
      evoRollbackBtn.addEventListener("click", function () {
        clearEvoTimers();
        evoState.promoting = false;
        evoState.promoted = false;

        evoStepItems.forEach(function (chip, idx) {
          chip.classList.remove("is-done");
          chip.classList.toggle("is-active", initialFirstStepActive && idx === 0);
        });

        if (evoDiffEl) {
          evoDiffEl.classList.remove("is-open");
          setHidden(evoDiffEl, true);
        }
        if (evoLinesEl) {
          evoLinesEl.textContent = "312 / 420 行 · 体量健康";
        }
        if (evoPromoteBtn) {
          setHidden(evoPromoteBtn, false);
          evoPromoteBtn.disabled = false;
          evoPromoteBtn.textContent = "采纳并合并";
        }
        setHidden(evoRollbackBtn, true);
        setEvoStatus("已从快照 meon-portfolio-case-20261229-a84f 级联还原，行数恢复至 312 行。");
        refreshEvoSquircle();
      });
    }

    return {
      setGateMode: setGateMode,
      remeasureSlider: renderSlider,
    };
  }

  /* ------------------------------------------------------------------------
     7. #faq Spring Accordion + [data-blocks] Triptych Entrance
     ------------------------------------------------------------------------ */
  function initFaqAndTriptych(squircleEngine) {
    // FAQ Accordion
    document.querySelectorAll("[data-faq-trigger]").forEach(function (trigger) {
      trigger.addEventListener("click", function () {
        const item = trigger.closest("[data-faq-item]");
        if (!item) return;
        const willOpen = !item.classList.contains("is-open");
        item.classList.toggle("is-open", willOpen);
        trigger.setAttribute("aria-expanded", String(willOpen));

        if (squircleEngine) {
          if (prefersReducedMotion) {
            squircleEngine.applyOne(item);
          } else {
            // Track smoothly across the 0.72s linear() spring overshoot
            squircleEngine.trackFor([item], 780);
          }
        }
      });
    });

    // Triptych [data-blocks] entrance contraction
    const blocksEl = document.querySelector("[data-blocks]");
    if (!blocksEl) return;

    function triggerBlocksIn() {
      if (blocksEl.classList.contains("is-in")) return;
      blocksEl.classList.add("is-in");
      if (squircleEngine) {
        const cards = blocksEl.querySelectorAll("[data-squircle]");
        if (prefersReducedMotion) {
          squircleEngine.refreshAll(blocksEl);
        } else {
          // Track all 3 squircle blocks through the 1.1s spring contraction
          squircleEngine.trackFor(cards, 1200);
        }
      }
    }

    if (prefersReducedMotion || !("IntersectionObserver" in window)) {
      triggerBlocksIn();
      return;
    }

    const rect = blocksEl.getBoundingClientRect();
    if (rect.top < window.innerHeight * 0.92) {
      triggerBlocksIn();
      return;
    }

    const blocksIo = new IntersectionObserver(
      function (entries) {
        for (let i = 0; i < entries.length; i++) {
          if (entries[i].isIntersecting) {
            triggerBlocksIn();
            blocksIo.unobserve(blocksEl);
            break;
          }
        }
      },
      { threshold: 0.16, rootMargin: "0px 0px -40px 0px" }
    );
    blocksIo.observe(blocksEl);
  }

  /* ------------------------------------------------------------------------
     4b. #skill Three-Route Translation Logic Switcher
     ------------------------------------------------------------------------ */
  function initSkillTranslator(squircleEngine) {
    const modeBtns = Array.prototype.slice.call(document.querySelectorAll("[data-skill-mode]"));
    const panels = Array.prototype.slice.call(document.querySelectorAll("[data-skill-panel]"));
    if (!modeBtns.length || !panels.length) return;
    const skillScope = document.querySelector("#skill") || document;

    function setSkillMode(mode) {
      for (let i = 0; i < modeBtns.length; i++) {
        const active = modeBtns[i].getAttribute("data-skill-mode") === mode;
        modeBtns[i].classList.toggle("is-active", active);
        modeBtns[i].setAttribute("aria-selected", active ? "true" : "false");
        modeBtns[i].setAttribute("aria-pressed", active ? "true" : "false");
      }
      for (let i = 0; i < panels.length; i++) {
        const active = panels[i].getAttribute("data-skill-panel") === mode;
        setHidden(panels[i], !active);
        panels[i].classList.toggle("is-active", active);
      }
      if (squircleEngine && typeof squircleEngine.refreshAll === "function") {
        squircleEngine.refreshAll(skillScope);
      }
    }

    for (let i = 0; i < modeBtns.length; i++) {
      modeBtns[i].addEventListener("click", function () {
        const next = this.getAttribute("data-skill-mode");
        if (next) setSkillMode(next);
      });
      modeBtns[i].addEventListener("keydown", function (e) {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        e.preventDefault();
        const curIdx = modeBtns.indexOf(this);
        const dir = e.key === "ArrowRight" ? 1 : -1;
        const nextBtn = modeBtns[(curIdx + dir + modeBtns.length) % modeBtns.length];
        if (nextBtn) {
          nextBtn.focus();
          const nextMode = nextBtn.getAttribute("data-skill-mode");
          if (nextMode) setSkillMode(nextMode);
        }
      });
    }
  }

  /* ------------------------------------------------------------------------
     Bootstrap
     ------------------------------------------------------------------------ */
  function boot() {
    syncExternalLinks();
    initCopyButtons();

    const squircleEngine = createSquircleEngine();
    initNavigation();
    const funnelController = initFunnelAndPhysics();
    initSkillTranslator(squircleEngine);
    const gateController = initGateSandbox(squircleEngine);
    initWorkbench(squircleEngine, gateController);
    initFaqAndTriptych(squircleEngine);

    if (reducedMotionQuery) {
      const onMotionChange = function (e) {
        prefersReducedMotion = Boolean(e.matches);
        if (funnelController) {
          funnelController.handleReducedMotionChange();
        }
      };
      if (typeof reducedMotionQuery.addEventListener === "function") {
        reducedMotionQuery.addEventListener("change", onMotionChange);
      } else if (typeof reducedMotionQuery.addListener === "function") {
        reducedMotionQuery.addListener(onMotionChange);
      }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();
