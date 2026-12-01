// public/js/home-sala.js
// Home "La sala": the latest exhibition as a gallery room.
// When the section scrolls into view the spotlights switch on one by one and
// each artwork fades in under its lamp. The wall glides left and right with
// eased arrows and drag with inertia; the cursor is a warm light on the wall.
// Without JS everything is simply visible.
(function () {
  'use strict';

  var sala = document.querySelector('.ox-sala');
  if (!sala) return;
  var wall = sala.querySelector('.ox-sala__wall');
  var wrap = sala.querySelector('.ox-sala__wall-wrap');
  var pieces = wall ? Array.prototype.slice.call(wall.querySelectorAll('.ox-sala__piece')) : [];

  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var canHover = window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  var hasIO = 'IntersectionObserver' in window;

  setupWall();
  if (!pieces.length) { sala.classList.add('is-lit'); return; }
  if (reduceMotion || !hasIO) {
    sala.classList.add('is-lit');
    pieces.forEach(function (p) { p.classList.add('is-lit', 'is-shown'); });
    return;
  }

  /* ---------------- lights on, one by one ---------------- */
  // Start in the dark (only when JS runs, so the no-JS page stays visible).
  sala.classList.add('is-dark');

  function show(p) {
    if (p.classList.contains('is-shown')) return;
    var img = p.querySelector('.ox-sala__img');
    var done = function () { p.classList.add('is-shown'); };
    if (img && img.loading === 'lazy') img.loading = 'eager';
    if (!img || (img.complete && img.naturalWidth)) done();
    else {
      img.addEventListener('load', done, { once: true });
      img.addEventListener('error', done, { once: true });
      setTimeout(done, 4000); // never leave a work hidden
    }
  }

  var salaIO = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (!e.isIntersecting) return;
      salaIO.disconnect();
      sala.classList.add('is-lit');
      pieces.forEach(function (p, i) {
        setTimeout(function () {
          p.classList.add('is-lit');
          setTimeout(function () { show(p); }, 220);
        }, 350 + i * 260);
      });
    });
  }, { threshold: 0.28 });
  salaIO.observe(sala);

  /* ---------------- the wall ---------------- */
  function setupWall() {
    if (!wall) return;
    var arrows = sala.querySelectorAll('.ox-sala__arrow');
    var bar = sala.querySelector('.ox-sala__progress-bar');
    var controls = sala.querySelector('.ox-sala__controls');
    var anim = null;   // running glide / coast
    var target = null; // where the current glide is heading

    function maxScroll() { return Math.max(0, wall.scrollWidth - wall.clientWidth); }

    function update() {
      var max = maxScroll();
      if (controls) controls.classList.toggle('is-hidden', max <= 4);
      var f = max > 0 ? wall.scrollLeft / max : 0;
      if (bar) bar.style.transform = 'scaleX(' + Math.max(0.08, f).toFixed(3) + ')';
      if (arrows[0]) arrows[0].disabled = wall.scrollLeft <= 4;
      if (arrows[1]) arrows[1].disabled = wall.scrollLeft >= max - 4;
    }

    function stop() { if (anim) { cancelAnimationFrame(anim); anim = null; } target = null; }

    // Eased glide (ease-in-out) to a position.
    function glideTo(to) {
      if (anim) cancelAnimationFrame(anim);
      to = Math.max(0, Math.min(maxScroll(), to));
      target = to;
      if (reduceMotion) { wall.scrollLeft = to; target = null; return; }
      var from = wall.scrollLeft, dist = to - from;
      if (Math.abs(dist) < 1) { target = null; return; }
      var dur = Math.min(1150, 650 + Math.abs(dist) * 0.35), t0 = performance.now();
      (function step(now) {
        var t = Math.min(1, (now - t0) / dur);
        var e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
        wall.scrollLeft = from + dist * e;
        if (t < 1) anim = requestAnimationFrame(step);
        else { anim = null; target = null; }
      })(t0);
    }

    // Arrows go to the next / previous work, aligned to the wall's left edge.
    function pieceLefts() {
      var pad = parseFloat(getComputedStyle(wall).paddingLeft) || 0;
      return pieces.map(function (p) { return p.offsetLeft - pad; });
    }
    Array.prototype.forEach.call(arrows, function (b) {
      b.addEventListener('click', function () {
        var dir = Number(b.getAttribute('data-dir') || 1);
        var cur = target != null ? target : wall.scrollLeft;
        var lefts = pieceLefts(), to = null, i;
        if (dir > 0) { for (i = 0; i < lefts.length; i++) if (lefts[i] > cur + 8) { to = lefts[i]; break; } }
        else { for (i = lefts.length - 1; i >= 0; i--) if (lefts[i] < cur - 8) { to = lefts[i]; break; } }
        if (to == null) to = dir > 0 ? maxScroll() : 0;
        glideTo(to);
      });
    });
    wall.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    update();

    // Drag with the mouse, coasting gently to a stop when released.
    var drag = null, moved = false;
    wall.addEventListener('pointerdown', function (e) {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      stop();
      drag = { x: e.clientX, left: wall.scrollLeft, lastX: e.clientX, lastT: performance.now(), v: 0 };
      moved = false;
    });
    window.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var dx = e.clientX - drag.x;
      if (Math.abs(dx) > 5) { moved = true; wall.classList.add('is-dragging'); }
      if (!moved) return;
      wall.scrollLeft = drag.left - dx;
      var now = performance.now(), dt = Math.max(1, now - drag.lastT);
      drag.v = 0.8 * ((drag.lastX - e.clientX) / dt) + 0.2 * drag.v; // px per ms
      drag.lastX = e.clientX; drag.lastT = now;
    });
    window.addEventListener('pointerup', function () {
      if (!drag) return;
      var v = drag.v;
      drag = null;
      setTimeout(function () { wall.classList.remove('is-dragging'); }, 0);
      if (!moved || reduceMotion || Math.abs(v) < 0.05) return;
      var last = performance.now();
      (function coast(now) {
        var dt = now - last; last = now;
        wall.scrollLeft += v * dt;
        v *= Math.pow(0.94, dt / 16);
        anim = Math.abs(v) > 0.02 ? requestAnimationFrame(coast) : null;
      })(last);
    });
    wall.addEventListener('click', function (e) { if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; } }, true);
    wall.addEventListener('dragstart', function (e) { e.preventDefault(); });

    // A warm light that follows the cursor across the wall.
    if (wrap && canHover && !reduceMotion) {
      wrap.addEventListener('pointermove', function (e) {
        var r = wrap.getBoundingClientRect();
        wrap.style.setProperty('--mx', (e.clientX - r.left) + 'px');
        wrap.style.setProperty('--my', (e.clientY - r.top) + 'px');
        wrap.classList.add('has-light');
      }, { passive: true });
      wrap.addEventListener('pointerleave', function () { wrap.classList.remove('has-light'); });
    }
  }
})();
