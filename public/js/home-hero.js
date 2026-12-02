// public/js/home-hero.js
// Home hero: the ox painting "paints itself" with brush dabs (coarse to fine,
// following the painting's own stroke directions), then the real image fades in.
// After that, the cursor works like a wet brush: the painting breaks into fresh
// dabs under it that slowly settle back.
// Progressive enhancement: without JS, canvas, or with reduced motion, the
// image is simply shown.
(function () {
  'use strict';

  var hero = document.getElementById('oxHero');
  if (!hero) return;
  var stage = hero.querySelector('.ox-hero__stage');
  var img = hero.querySelector('.ox-hero__img');
  var paint = hero.querySelector('.ox-hero__paint');
  var brush = hero.querySelector('.ox-hero__brush');
  var hint = hero.querySelector('.ox-hero__hint');

  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var canHover = window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  var pctx = paint && paint.getContext ? paint.getContext('2d') : null;
  var bctx = brush && brush.getContext ? brush.getContext('2d') : null;

  function show() { hero.classList.remove('is-painting'); hero.classList.add('is-ready', 'is-painted'); }
  if (reduceMotion || !pctx || !bctx) { show(); return; }

  hero.classList.add('is-painting');

  var DPR = Math.min(window.devicePixelRatio || 1, 2);
  var W = 0, H = 0;
  var sample = null; // { w, h, rgb: Uint8ClampedArray, ang: Float32Array }
  var map = null;    // object-fit: cover mapping, canvas px -> sample px
  var done = false;
  var failsafe = setTimeout(finish, 6000);
  var POS_Y = 0.45;  // updated from the image's CSS object-position

  function sizeCanvas(c) {
    c.width = Math.max(1, Math.round(W * DPR));
    c.height = Math.max(1, Math.round(H * DPR));
    c.style.width = W + 'px';
    c.style.height = H + 'px';
    c.getContext('2d').setTransform(DPR, 0, 0, DPR, 0, 0);
  }

  function measure() {
    var r = stage.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width));
    H = Math.max(1, Math.round(r.height));
    // read the vertical crop from CSS (object-position differs on phones)
    var pos = (window.getComputedStyle(img).objectPosition || '').split(' ')[1] || '';
    if (/%$/.test(pos)) POS_Y = parseFloat(pos) / 100;
    if (sample) {
      var scale = Math.max(W / sample.w, H / sample.h);
      map = { scale: scale, ox: (W - sample.w * scale) * 0.5, oy: (H - sample.h * scale) * POS_Y };
    }
  }

  function loadSample(src, cb) {
    var s = new Image();
    s.decoding = 'async';
    s.onload = function () {
      try {
        var c = document.createElement('canvas');
        c.width = s.naturalWidth; c.height = s.naturalHeight;
        var x = c.getContext('2d');
        x.drawImage(s, 0, 0);
        var d = x.getImageData(0, 0, c.width, c.height).data;
        var w = c.width, h = c.height, n = w * h;
        var lum = new Float32Array(n), ang = new Float32Array(n);
        for (var i = 0; i < n; i++) lum[i] = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
        // Stroke direction = perpendicular to the luminance gradient (blurred 2px)
        for (var y = 0; y < h; y++) {
          for (var xx = 0; xx < w; xx++) {
            var x0 = Math.max(0, xx - 2), x1 = Math.min(w - 1, xx + 2);
            var y0 = Math.max(0, y - 2), y1 = Math.min(h - 1, y + 2);
            var gx = lum[y * w + x1] - lum[y * w + x0];
            var gy = lum[y1 * w + xx] - lum[y0 * w + xx];
            ang[y * w + xx] = (gx === 0 && gy === 0) ? Math.random() * Math.PI : Math.atan2(gy, gx) + Math.PI / 2;
          }
        }
        sample = { w: w, h: h, rgb: d, ang: ang };
        cb();
      } catch (e) { finish(); }
    };
    s.onerror = finish;
    s.src = src;
  }

  function at(x, y) {
    var sx = (x - map.ox) / map.scale, sy = (y - map.oy) / map.scale;
    sx = sx < 0 ? 0 : (sx > sample.w - 1 ? sample.w - 1 : sx | 0);
    sy = sy < 0 ? 0 : (sy > sample.h - 1 ? sample.h - 1 : sy | 0);
    return sy * sample.w + sx;
  }

  function clamp(v) { return v < 0 ? 0 : (v > 255 ? 255 : v | 0); }

  // One brush dab: an elongated, slightly tapered ellipse along the stroke.
  function dab(ctx, x, y, r, len, a, rgb, alpha) {
    var c = Math.cos(a), s = Math.sin(a);
    ctx.setTransform(DPR * c, DPR * s, -DPR * s, DPR * c, DPR * x, DPR * y);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = 'rgb(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ')';
    ctx.beginPath();
    ctx.ellipse(0, 0, r * len, r, 0, 0, 6.2832);
    ctx.fill();
  }

  function makeDab(x, y, r, lenMin, lenMax, jitter) {
    var i = at(x, y), d = sample.rgb, k = i * 4, j = (Math.random() - 0.5) * jitter;
    return {
      x: x, y: y,
      r: r * (0.7 + Math.random() * 0.6),
      len: lenMin + Math.random() * (lenMax - lenMin),
      a: sample.ang[i] + (Math.random() - 0.5) * 0.5,
      rgb: [clamp(d[k] + j + (Math.random() - 0.5) * jitter * 0.4), clamp(d[k + 1] + j), clamp(d[k + 2] + j)]
    };
  }

  /* ---------------- 1. The painting paints itself ---------------- */
  function startPainting() {
    measure();
    sizeCanvas(paint);
    sizeCanvas(brush);
    var area = W * H;
    // [radius, stroke length range, density, start ms, end ms, color jitter, alpha]
    var passes = [
      [Math.max(18, W / 48), 1.6, 2.6, 0.95, 0, 900, 34, 0.92],
      [Math.max(10, W / 95), 1.8, 3.0, 0.75, 450, 1500, 26, 0.9],
      [Math.max(5, W / 200), 2.0, 3.4, 0.55, 1000, 2100, 20, 0.88],
      [Math.max(2.6, W / 420), 2.0, 3.6, 0.32, 1500, 2600, 14, 0.85]
    ].map(function (p) {
      var count = Math.min(Math.round(area / (p[0] * p[0]) * p[3]), 16000);
      var list = new Array(count);
      for (var i = 0; i < count; i++) list[i] = makeDab(Math.random() * W, Math.random() * H, p[0], p[1], p[2], p[6]);
      return { r: p[0], list: list, from: p[4], to: p[5], drawn: 0, alpha: p[7] };
    });

    hero.classList.add('is-started');
    var t0 = performance.now();
    var textShown = false;
    var END = 2600;

    function frame(now) {
      if (done) return;
      var t = now - t0;
      for (var p = 0; p < passes.length; p++) {
        var P = passes[p];
        if (t < P.from) continue;
        var prog = Math.min(1, (t - P.from) / (P.to - P.from));
        prog = 1 - Math.pow(1 - prog, 2); // ease-out: fast start, gentle finish
        var target = Math.floor(P.list.length * prog);
        for (var i = P.drawn; i < target; i++) {
          var D = P.list[i];
          dab(pctx, D.x, D.y, D.r, D.len, D.a, D.rgb, P.alpha);
        }
        P.drawn = target;
      }
      pctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      pctx.globalAlpha = 1;
      // the text waits until the painting is almost finished, so the ox is seen first
      if (!textShown && t > END - 200) { textShown = true; hero.classList.add('is-ready'); }
      if (t >= END) { finish(); return; }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  function finish() {
    if (done) return;
    done = true;
    clearTimeout(failsafe);
    var reveal = function () {
      hero.classList.add('is-ready', 'is-painted');
      if (sample && canHover) setTimeout(enableBrush, 600);
      else if (sample && !reduceMotion) setTimeout(enableTouchBrush, 600);
    };
    if (img.complete && img.naturalWidth) reveal();
    else { img.addEventListener('load', reveal, { once: true }); img.addEventListener('error', reveal, { once: true }); }
  }

  /* ---------------- 2. The cursor is a wet brush ---------------- */
  var particles = [];
  var running = false;
  var last = null;
  var usedBrush = false;

  function enableBrush() {
    if (!map) measure();
    hero.classList.add('has-brush');
    stage.addEventListener('pointermove', onMove, { passive: true });
    stage.addEventListener('pointerleave', function () { last = null; }, { passive: true });
    // The hero text sits above the stage; let the brush keep working under it.
    hero.addEventListener('pointermove', function (e) { if (e.target !== stage && !stage.contains(e.target)) onMove(e); }, { passive: true });
  }

  // Phones/tablets: a tap splashes paint, a swipe leaves a stroke.
  // Listeners are passive, so the page still scrolls normally.
  function enableTouchBrush() {
    if (!map) measure();
    hero.classList.add('has-brush', 'is-touch');
    function pt(e) { var t = e.touches && e.touches[0]; return t ? { clientX: t.clientX, clientY: t.clientY } : null; }
    hero.addEventListener('touchstart', function (e) {
      var p = pt(e); if (!p) return;
      last = null; onMove(p, 2.2);
    }, { passive: true });
    hero.addEventListener('touchmove', function (e) { var p = pt(e); if (p) onMove(p, 1); }, { passive: true });
    hero.addEventListener('touchend', function () { last = null; }, { passive: true });
    hero.addEventListener('touchcancel', function () { last = null; }, { passive: true });
  }

  function onMove(e, boost) {
    boost = boost || 1;
    var r = stage.getBoundingClientRect();
    var x = e.clientX - r.left, y = e.clientY - r.top;
    if (x < 0 || y < 0 || x > W || y > H) { last = null; return; }
    if (!usedBrush) { usedBrush = true; if (hint) hint.classList.add('is-hidden'); }
    var dist = last ? Math.hypot(x - last.x, y - last.y) : 8;
    var n = Math.min(44 * boost, Math.round((6 + dist * 1.1) * boost));
    var now = performance.now();
    for (var i = 0; i < n; i++) {
      // spread around the cursor (gaussian-ish), biased along the movement
      var t = Math.random();
      var cx = last ? last.x + (x - last.x) * t : x;
      var cy = last ? last.y + (y - last.y) * t : y;
      var rad = 30 * boost * 0.8 * Math.sqrt(-2 * Math.log(Math.random() + 1e-6)) * 0.5;
      var th = Math.random() * 6.2832;
      var px = cx + Math.cos(th) * rad, py = cy + Math.sin(th) * rad;
      var D = makeDab(px, py, 1.6 + Math.random() * 3.4, 2.2, 4.2, 38);
      D.born = now;
      D.life = 1100 + Math.random() * 1100;
      D.vx = Math.cos(D.a) * (Math.random() - 0.5) * 0.06;
      D.vy = Math.sin(D.a) * (Math.random() - 0.5) * 0.06;
      particles.push(D);
    }
    var cap = canHover ? 3000 : 1600;
    if (particles.length > cap) particles.splice(0, particles.length - cap);
    last = { x: x, y: y };
    if (!running) { running = true; requestAnimationFrame(drawBrush); }
  }

  function drawBrush(now) {
    bctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    bctx.clearRect(0, 0, W, H);
    var alive = 0;
    for (var i = 0; i < particles.length; i++) {
      var D = particles[i];
      var age = (now - D.born) / D.life;
      if (age >= 1) continue;
      particles[alive++] = D;
      var dt = now - D.born;
      // pop in quickly, then dry back into the painting
      var alpha = age < 0.12 ? age / 0.12 : 1 - Math.pow((age - 0.12) / 0.88, 1.6);
      dab(bctx, D.x + D.vx * dt, D.y + D.vy * dt, D.r * (1 + age * 0.25), D.len, D.a, D.rgb, alpha);
    }
    particles.length = alive;
    bctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    bctx.globalAlpha = 1;
    if (alive) requestAnimationFrame(drawBrush);
    else { running = false; bctx.clearRect(0, 0, W, H); }
  }

  var resizeTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      if (!done) { finish(); }
      measure();
      sizeCanvas(brush);
    }, 150);
  });

  loadSample(img.getAttribute('data-sample') || img.currentSrc || img.src, startPainting);
})();
