// public/js/home-sala.js
// Home "La sala": the latest exhibition as a gallery room.
// When the section scrolls into view the spotlights switch on one by one and
// each artwork paints itself under its light (same brush idea as the hero).
// The cursor then works as a warm light moving across the wall.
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
    pieces.forEach(function (p) { p.classList.add('is-lit', 'is-painted'); });
    return;
  }

  // Start in the dark (only when JS runs, so the no-JS page stays visible).
  sala.classList.add('is-dark');

  /* ---------------- lights on, one by one ---------------- */
  var lightsOn = false;
  var visible = new Set();

  var pieceIO = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (e.isIntersecting) { visible.add(e.target); maybePaint(e.target); }
      else visible.delete(e.target);
    });
  }, { threshold: 0.35 });
  pieces.forEach(function (p) { pieceIO.observe(p); });

  var salaIO = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (!e.isIntersecting || lightsOn) return;
      lightsOn = true;
      salaIO.disconnect();
      sala.classList.add('is-lit');
      // visible pieces first, left to right, then the rest
      var order = pieces.filter(function (p) { return visible.has(p); })
        .concat(pieces.filter(function (p) { return !visible.has(p); }));
      order.forEach(function (p, i) {
        setTimeout(function () {
          p.classList.add('is-lit');
          setTimeout(function () { maybePaint(p); }, 260);
        }, 350 + i * 240);
      });
    });
  }, { threshold: 0.28 });
  salaIO.observe(sala);


  function maybePaint(p) {
    if (!p.classList.contains('is-lit') || p._painting || p.classList.contains('is-painted')) return;
    if (!visible.has(p)) return;
    p._painting = true;
    // Failsafe per work: never leave it hidden if painting gets stuck.
    setTimeout(function () { p.classList.add('is-painted'); }, 4500);
    paintPiece(p);
  }

  /* ---------------- each artwork paints itself ---------------- */
  var DPR = Math.min(window.devicePixelRatio || 1, 2);

  function reveal(p) {
    var img = p.querySelector('.ox-sala__img');
    var done = function () { p.classList.add('is-painted'); };
    if (!img || (img.complete && img.naturalWidth)) done();
    else { img.addEventListener('load', done, { once: true }); img.addEventListener('error', done, { once: true }); }
  }

  function paintPiece(p) {
    var img = p.querySelector('.ox-sala__img');
    var canvas = p.querySelector('.ox-sala__paint');
    var box = p.querySelector('.ox-sala__canvas');
    var src = img && img.getAttribute('data-sample');
    if (img && img.loading === 'lazy') img.loading = 'eager';
    if (!canvas || !box || !src || !canvas.getContext) { reveal(p); return; }

    var s = new Image();
    s.crossOrigin = 'anonymous';
    s.decoding = 'async';
    s.onerror = function () { reveal(p); };
    s.onload = function () {
      var data;
      try {
        var c = document.createElement('canvas');
        c.width = s.naturalWidth; c.height = s.naturalHeight;
        var x = c.getContext('2d');
        x.drawImage(s, 0, 0);
        data = x.getImageData(0, 0, c.width, c.height).data;
      } catch (e) { reveal(p); return; }
      run(p, canvas, box, data, s.naturalWidth, s.naturalHeight);
    };
    s.src = src;
  }

  function run(p, canvas, box, d, sw, sh) {
    var r = box.getBoundingClientRect();
    var W = Math.max(1, Math.round(r.width)), H = Math.max(1, Math.round(r.height));
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    var ctx = canvas.getContext('2d');

    // object-fit: cover mapping (centered)
    var scale = Math.max(W / sw, H / sh);
    var ox = (W - sw * scale) / 2, oy = (H - sh * scale) / 2;

    function lumAt(ix, iy) {
      ix = ix < 0 ? 0 : (ix >= sw ? sw - 1 : ix); iy = iy < 0 ? 0 : (iy >= sh ? sh - 1 : iy);
      var k = (iy * sw + ix) * 4;
      return d[k] * 0.299 + d[k + 1] * 0.587 + d[k + 2] * 0.114;
    }
    function make(x, y, rad, jitter) {
      var ix = Math.round((x - ox) / scale), iy = Math.round((y - oy) / scale);
      ix = ix < 0 ? 0 : (ix >= sw ? sw - 1 : ix); iy = iy < 0 ? 0 : (iy >= sh ? sh - 1 : iy);
      var k = (iy * sw + ix) * 4, j = (Math.random() - 0.5) * jitter;
      var gx = lumAt(ix + 2, iy) - lumAt(ix - 2, iy), gy = lumAt(ix, iy + 2) - lumAt(ix, iy - 2);
      var a = (gx === 0 && gy === 0) ? Math.random() * Math.PI : Math.atan2(gy, gx) + Math.PI / 2;
      return {
        x: x, y: y, r: rad * (0.7 + Math.random() * 0.6), len: 1.8 + Math.random() * 1.6,
        a: a + (Math.random() - 0.5) * 0.5,
        c: 'rgb(' + clamp(d[k] + j) + ',' + clamp(d[k + 1] + j) + ',' + clamp(d[k + 2] + j) + ')'
      };
    }
    function clamp(v) { return v < 0 ? 0 : (v > 255 ? 255 : v | 0); }

    var area = W * H;
    var passes = [
      [Math.max(7, W / 16), 0.9, 0, 600, 30, 0.92],
      [Math.max(4, W / 34), 0.7, 300, 1000, 22, 0.9],
      [Math.max(2.2, W / 70), 0.5, 650, 1400, 16, 0.88],
      [Math.max(1.4, W / 140), 0.32, 950, 1700, 12, 0.86]
    ].map(function (q) {
      var n = Math.min(Math.round(area / (q[0] * q[0]) * q[1]), 7000), list = new Array(n);
      for (var i = 0; i < n; i++) list[i] = make(Math.random() * W, Math.random() * H, q[0], q[4]);
      return { list: list, from: q[2], to: q[3], drawn: 0, alpha: q[5] };
    });

    p.classList.add('is-painting');
    var t0 = performance.now();
    (function frame(now) {
      var t = now - t0;
      for (var i = 0; i < passes.length; i++) {
        var P = passes[i];
        if (t < P.from) continue;
        var prog = Math.min(1, (t - P.from) / (P.to - P.from));
        prog = 1 - (1 - prog) * (1 - prog);
        var target = Math.floor(P.list.length * prog);
        ctx.globalAlpha = P.alpha;
        for (var k = P.drawn; k < target; k++) {
          var D = P.list[k], cs = Math.cos(D.a), sn = Math.sin(D.a);
          ctx.setTransform(DPR * cs, DPR * sn, -DPR * sn, DPR * cs, DPR * D.x, DPR * D.y);
          ctx.fillStyle = D.c;
          ctx.beginPath();
          ctx.ellipse(0, 0, D.r * D.len, D.r, 0, 0, 6.2832);
          ctx.fill();
        }
        P.drawn = target;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      if (t < 1750) requestAnimationFrame(frame);
      else reveal(p);
    })(t0);
  }

  /* ---------------- the wall: arrows, drag, progress, moving light ---------------- */
  function setupWall() {
    if (!wall) return;
    var arrows = sala.querySelectorAll('.ox-sala__arrow');
    var bar = sala.querySelector('.ox-sala__progress-bar');
    var controls = sala.querySelector('.ox-sala__controls');

    function update() {
      var max = wall.scrollWidth - wall.clientWidth;
      if (controls) controls.classList.toggle('is-hidden', max <= 4);
      var f = max > 0 ? wall.scrollLeft / max : 0;
      if (bar) bar.style.transform = 'scaleX(' + Math.max(0.08, f).toFixed(3) + ')';
      if (arrows[0]) arrows[0].disabled = wall.scrollLeft <= 4;
      if (arrows[1]) arrows[1].disabled = wall.scrollLeft >= max - 4;
    }
    Array.prototype.forEach.call(arrows, function (b) {
      b.addEventListener('click', function () {
        var step = Math.max(260, wall.clientWidth * 0.7);
        wall.scrollBy({ left: step * Number(b.getAttribute('data-dir') || 1), behavior: reduceMotion ? 'auto' : 'smooth' });
      });
    });
    wall.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    update();

    // drag to scroll with the mouse
    var down = null, moved = false;
    wall.addEventListener('pointerdown', function (e) {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      down = { x: e.clientX, left: wall.scrollLeft }; moved = false;
    });
    window.addEventListener('pointermove', function (e) {
      if (!down) return;
      var dx = e.clientX - down.x;
      if (Math.abs(dx) > 5) { moved = true; wall.classList.add('is-dragging'); }
      if (moved) wall.scrollLeft = down.left - dx;
    });
    window.addEventListener('pointerup', function () {
      down = null;
      setTimeout(function () { wall.classList.remove('is-dragging'); }, 0);
    });
    wall.addEventListener('click', function (e) { if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; } }, true);
    wall.addEventListener('dragstart', function (e) { e.preventDefault(); });

    // a warm light that follows the cursor across the wall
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
