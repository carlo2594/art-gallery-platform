// public/js/ox-wall.js
// Every gallery wall (.ox-wall, views/public/common/_oxWall.pug): eased glide
// with the arrows, drag with inertia, a progress bar, and a soft light that
// follows the cursor. Without JS the wall is a plain horizontal scroller.
(function () {
  'use strict';

  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var canHover = window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  function setup(wallEl) {
    var track = wallEl.querySelector('.ox-wall__track');
    if (!track) return;
    var pieces = Array.prototype.slice.call(track.querySelectorAll('.ox-piece'));
    var arrows = wallEl.querySelectorAll('.ox-wall__arrow');
    var bar = wallEl.querySelector('.ox-wall__progress-bar');
    var controls = wallEl.querySelector('.ox-wall__controls');
    var anim = null;   // running glide / coast
    var target = null; // where the current glide is heading

    function maxScroll() { return Math.max(0, track.scrollWidth - track.clientWidth); }

    function update() {
      var max = maxScroll();
      if (controls) controls.classList.toggle('is-hidden', max <= 4);
      var f = max > 0 ? track.scrollLeft / max : 0;
      if (bar) bar.style.transform = 'scaleX(' + Math.max(0.08, f).toFixed(3) + ')';
      if (arrows[0]) arrows[0].disabled = track.scrollLeft <= 4;
      if (arrows[1]) arrows[1].disabled = track.scrollLeft >= max - 4;
    }

    function stop() { if (anim) { cancelAnimationFrame(anim); anim = null; } target = null; }

    // Eased glide (ease-in-out) to a position.
    function glideTo(to) {
      if (anim) cancelAnimationFrame(anim);
      to = Math.max(0, Math.min(maxScroll(), to));
      target = to;
      if (reduceMotion) { track.scrollLeft = to; target = null; return; }
      var from = track.scrollLeft, dist = to - from;
      if (Math.abs(dist) < 1) { target = null; return; }
      var dur = Math.min(1150, 650 + Math.abs(dist) * 0.35), t0 = performance.now();
      (function step(now) {
        var t = Math.min(1, (now - t0) / dur);
        var e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
        track.scrollLeft = from + dist * e;
        if (t < 1) anim = requestAnimationFrame(step);
        else { anim = null; target = null; }
      })(t0);
    }

    // Arrows go to the next / previous work, aligned to the wall's left edge.
    function pieceLefts() {
      var pad = parseFloat(getComputedStyle(track).paddingLeft) || 0;
      return pieces.map(function (p) { return p.offsetLeft - pad; });
    }
    Array.prototype.forEach.call(arrows, function (b) {
      b.addEventListener('click', function () {
        var dir = Number(b.getAttribute('data-dir') || 1);
        var cur = target != null ? target : track.scrollLeft;
        var lefts = pieceLefts(), to = null, i;
        if (dir > 0) { for (i = 0; i < lefts.length; i++) if (lefts[i] > cur + 8) { to = lefts[i]; break; } }
        else { for (i = lefts.length - 1; i >= 0; i--) if (lefts[i] < cur - 8) { to = lefts[i]; break; } }
        if (to == null) to = dir > 0 ? maxScroll() : 0;
        glideTo(to);
      });
    });
    track.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    update();

    // Drag with the mouse, coasting gently to a stop when released.
    var drag = null, moved = false;
    track.addEventListener('pointerdown', function (e) {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      stop();
      drag = { x: e.clientX, left: track.scrollLeft, lastX: e.clientX, lastT: performance.now(), v: 0 };
      moved = false;
    });
    window.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var dx = e.clientX - drag.x;
      if (Math.abs(dx) > 5) { moved = true; track.classList.add('is-dragging'); }
      if (!moved) return;
      track.scrollLeft = drag.left - dx;
      var now = performance.now(), dt = Math.max(1, now - drag.lastT);
      drag.v = 0.8 * ((drag.lastX - e.clientX) / dt) + 0.2 * drag.v; // px per ms
      drag.lastX = e.clientX; drag.lastT = now;
    });
    window.addEventListener('pointerup', function () {
      if (!drag) return;
      var v = drag.v;
      drag = null;
      setTimeout(function () { track.classList.remove('is-dragging'); }, 0);
      if (!moved || reduceMotion || Math.abs(v) < 0.05) return;
      var last = performance.now();
      (function coast(now) {
        var dt = now - last; last = now;
        track.scrollLeft += v * dt;
        v *= Math.pow(0.94, dt / 16);
        anim = Math.abs(v) > 0.02 ? requestAnimationFrame(coast) : null;
      })(last);
    });
    track.addEventListener('click', function (e) { if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; } }, true);
    track.addEventListener('dragstart', function (e) { e.preventDefault(); });

    // A soft light that follows the cursor across the wall.
    if (canHover && !reduceMotion) {
      wallEl.addEventListener('pointermove', function (e) {
        var r = wallEl.getBoundingClientRect();
        wallEl.style.setProperty('--mx', (e.clientX - r.left) + 'px');
        wallEl.style.setProperty('--my', (e.clientY - r.top) + 'px');
        wallEl.classList.add('has-light');
      }, { passive: true });
      wallEl.addEventListener('pointerleave', function () { wallEl.classList.remove('has-light'); });
    }
  }

  function init() { Array.prototype.forEach.call(document.querySelectorAll('.ox-wall'), setup); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
