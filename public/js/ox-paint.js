// public/js/ox-paint.js
// Shared "the work gets painted" effect (artist hero, about page).
// Markup contract:
//   [data-ox-paint]            state carrier: gets is-armed, is-in, is-painted
//     [data-ox-paint-box]      the canvas area (sized by CSS, e.g. aspect-ratio)
//       img[data-ox-paint-img] the real image, shown crisp once painted
// Sequence:
//   1. a warm sepia underdrawing of the image appears on the blank canvas,
//   2. colour is laid in with soft, curved brush strokes that flow
//      diagonally across it (each stroke has a few trailing bristles),
//   3. the real image fades in on top so the final result is pixel-perfect.
// Painting starts when the box comes into view. Progressive enhancement:
// without JS, canvas, or with reduced motion, everything is simply shown
// (CSS only hides things under html.ox-motion).
(function () {
  'use strict';

  var roots = Array.prototype.slice.call(document.querySelectorAll('[data-ox-paint]'));
  if (!roots.length) return;
  window.__oxMotionReady = true;

  var motion = document.documentElement.classList.contains('ox-motion');
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var canAnimate = motion && !reduce && 'IntersectionObserver' in window &&
    !!(document.createElement('canvas').getContext);

  roots.forEach(function (root) { setup(root); });

  function setup(hero) {
    var box = hero.querySelector('[data-ox-paint-box]');
    var img = hero.querySelector('[data-ox-paint-img]');

    function reveal() { hero.classList.add('is-in', 'is-painted'); }

    if (!canAnimate || !box || !img) { reveal(); return; }

    var canvas = document.createElement('canvas');
    var ctx = canvas.getContext('2d');
    if (!ctx) { reveal(); return; }
    canvas.className = 'ox-paint__canvas';
    canvas.setAttribute('aria-hidden', 'true');
    hero.classList.add('is-armed');

    var DPR = Math.min(window.devicePixelRatio || 1, 2);
    var W = 0, H = 0;
    var started = false;

    function rand(a, b) { return a + Math.random() * (b - a); }
    function ease(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
    function layer() {
      var c = document.createElement('canvas');
      c.width = canvas.width; c.height = canvas.height;
      return c;
    }

    // Strokes: jittered grid of centres, ordered along a diagonal so the colour
    // flows from the top-left corner to the bottom-right one.
    function buildStrokes() {
      var cols = W < 520 ? 4 : 5;
      var rows = Math.max(3, Math.round(cols * H / W));
      var cw = W / cols, ch = H / rows;
      var base = Math.min(W, H);
      var list = [];
      for (var r = 0; r < rows; r++) {
        for (var c = 0; c < cols; c++) {
          var cx = (c + 0.5) * cw + rand(-0.3, 0.3) * cw;
          var cy = (r + 0.5) * ch + rand(-0.3, 0.3) * ch;
          var ang = rand(-0.75, -0.25) + (Math.random() < 0.5 ? 0 : Math.PI); // mostly rising strokes, both ways
          var len = Math.max(cw, ch) * rand(1.5, 2.1);
          var bend = rand(-0.22, 0.22) * len;
          var dx = Math.cos(ang) * len / 2, dy = Math.sin(ang) * len / 2;
          var nx = -Math.sin(ang), ny = Math.cos(ang);
          list.push({
            p0: { x: cx - dx, y: cy - dy },
            p1: { x: cx + nx * bend, y: cy + ny * bend },
            p2: { x: cx + dx, y: cy + dy },
            w: base * rand(0.17, 0.24),
            order: (cx / W) + (cy / H) + rand(-0.18, 0.18),
            done: 0
          });
        }
      }
      list.sort(function (a, b) { return a.order - b.order; });
      var SPAN = 3000; // ms over which strokes start
      list.forEach(function (s, i) {
        s.start = 800 + (i / list.length) * SPAN;
        s.dur = rand(900, 1300);
      });
      // a final pass of wide, quick strokes to close any gaps
      for (var k = 0; k < 4; k++) {
        var y = H * (k + 0.5) / 4;
        list.push({
          p0: { x: -base * 0.2, y: y + rand(-0.1, 0.1) * H },
          p1: { x: W / 2, y: y + rand(-0.12, 0.12) * H },
          p2: { x: W + base * 0.2, y: y + rand(-0.1, 0.1) * H },
          w: H / 4 * 1.5, start: 800 + SPAN + k * 160, dur: 1000, done: 0
        });
      }
      return list;
    }

    function at(s, t) {
      var u = 1 - t;
      return {
        x: u * u * s.p0.x + 2 * u * t * s.p1.x + t * t * s.p2.x,
        y: u * u * s.p0.y + 2 * u * t * s.p1.y + t * t * s.p2.y
      };
    }

    // extend one stroke on the mask from s.done to p (0..1)
    function extend(m, s, p) {
      var steps = Math.max(2, Math.ceil((p - s.done) * 40));
      var a = at(s, s.done), b, i, t;
      // body of the stroke
      m.globalAlpha = 0.92;
      m.lineWidth = s.w;
      m.beginPath(); m.moveTo(a.x, a.y);
      for (i = 1; i <= steps; i++) { t = s.done + (p - s.done) * i / steps; b = at(s, t); m.lineTo(b.x, b.y); }
      m.stroke();
      // bristles along both edges: thinner, fainter, a touch behind
      var nx, ny, len, off;
      m.globalAlpha = 0.55;
      for (var k = -1; k <= 1; k += 2) {
        for (var q = 0; q < 2; q++) {
          off = s.w * (0.5 + q * 0.12) * k;
          m.lineWidth = s.w * (0.08 + q * 0.05);
          m.beginPath();
          for (i = 0; i <= steps; i++) {
            t = s.done + (p - s.done) * i / steps;
            var c0 = at(s, Math.max(0, t - 0.01)), c1 = at(s, Math.min(1, t + 0.01));
            nx = -(c1.y - c0.y); ny = c1.x - c0.x; len = Math.hypot(nx, ny) || 1;
            var pt = at(s, t);
            var wob = Math.sin(t * 9 + q * 2 + k) * s.w * 0.04;
            var X = pt.x + nx / len * (off + wob), Y = pt.y + ny / len * (off + wob);
            if (i === 0) m.moveTo(X, Y); else m.lineTo(X, Y);
          }
          m.stroke();
        }
      }
      s.done = p;
    }

    function paint() {
      var r = box.getBoundingClientRect();
      W = Math.max(1, Math.round(r.width));
      H = Math.max(1, Math.round(r.height));
      canvas.width = Math.round(W * DPR);
      canvas.height = Math.round(H * DPR);
      canvas.style.width = W + 'px'; // the backing store is DPR× larger; pin the CSS size
      canvas.style.height = H + 'px';
      box.appendChild(canvas);

      var main = ctx;
      var maskC = layer(), mask = maskC.getContext('2d');
      var colC = layer(), col = colC.getContext('2d');
      var sketchC = layer(), sketch = sketchC.getContext('2d');
      [main, mask, col, sketch].forEach(function (c) { c.setTransform(DPR, 0, 0, DPR, 0, 0); });
      mask.strokeStyle = '#fff'; mask.lineCap = 'round'; mask.lineJoin = 'round';

      // underdrawing: the luminance of the work, tinted by the warm ground
      sketch.fillStyle = '#ebe6da';
      sketch.fillRect(0, 0, W, H);
      sketch.globalCompositeOperation = 'luminosity';
      sketch.globalAlpha = 0.55;
      sketch.drawImage(img, 0, 0, W, H);
      sketch.globalCompositeOperation = 'source-over';
      sketch.globalAlpha = 0.45;
      sketch.fillStyle = '#ebe6da';
      sketch.fillRect(0, 0, W, H); // soften it into a light drawing

      var strokes = buildStrokes();
      var END = 0;
      strokes.forEach(function (s) { END = Math.max(END, s.start + s.dur); });
      var t0 = performance.now();
      var finished = false;

      function frame(now) {
        var t = now - t0;
        // 1. ground + underdrawing fading in
        main.globalAlpha = 1;
        main.fillStyle = '#ebe6da';
        main.fillRect(0, 0, W, H);
        main.globalAlpha = Math.min(1, t / 1100);
        main.drawImage(sketchC, 0, 0, W, H);
        main.globalAlpha = 1;
        // 2. colour through the brush mask
        var any = false;
        for (var i = 0; i < strokes.length; i++) {
          var s = strokes[i];
          var p = ease(Math.max(0, Math.min(1, (t - s.start) / s.dur)));
          if (p > s.done) { extend(mask, s, p); any = true; }
        }
        if (any || t < END + 50) {
          col.globalCompositeOperation = 'source-over';
          col.clearRect(0, 0, W, H);
          col.drawImage(img, 0, 0, W, H);
          col.globalCompositeOperation = 'destination-in';
          col.drawImage(maskC, 0, 0, W, H);
        }
        main.drawImage(colC, 0, 0, W, H);

        if (t < END) requestAnimationFrame(frame);
        else finish();
      }

      function finish() {
        if (finished) return;
        finished = true;
        hero.classList.add('is-painted');
        setTimeout(function () { if (canvas.parentNode) canvas.parentNode.removeChild(canvas); }, 1600);
      }

      requestAnimationFrame(frame);
      // never get stuck half painted (e.g. a background tab)
      setTimeout(finish, END + 2500);
    }

    function start() {
      if (started) return;
      started = true;
      hero.classList.add('is-in');
      try { paint(); } catch (e) { reveal(); }
    }

    function whenLoaded() {
      if (img.complete && img.naturalWidth) start();
      else {
        img.addEventListener('load', start, { once: true });
        img.addEventListener('error', reveal, { once: true });
        // slow network: show the page rather than a blank wall
        setTimeout(function () { if (!started) { started = true; reveal(); } }, 5000);
      }
    }

    // the image may be lazy: ask for it a bit before it arrives
    var pre = new IntersectionObserver(function (entries) {
      if (entries[0].isIntersecting) { img.loading = 'eager'; pre.disconnect(); }
    }, { rootMargin: '600px 0px' });
    pre.observe(box);

    var io = new IntersectionObserver(function (entries) {
      if (entries[0].isIntersecting) { io.disconnect(); whenLoaded(); }
    }, { threshold: 0.25 });
    io.observe(box);
  }
})();
