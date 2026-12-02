// public/js/home-collect.js
// Home "Para coleccionistas": the landscape is laid down with wide, dry-brush
// strokes (alternating direction, frayed leading edge), then the crisp image
// settles in and the text arrives line by line.
// Progressive enhancement: without JS, canvas or with reduced motion, the
// section is simply shown.
(function () {
  'use strict';

  var section = document.querySelector('.ox-collect');
  if (!section) return;
  var art = section.querySelector('.ox-collect__art');
  var img = section.querySelector('.ox-collect__img');
  if (!art || !img) return;

  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var canvas = document.createElement('canvas');
  var ctx = canvas.getContext && canvas.getContext('2d');
  if (reduceMotion || !ctx || !('IntersectionObserver' in window)) return;

  canvas.className = 'ox-collect__canvas';
  canvas.setAttribute('aria-hidden', 'true');
  art.appendChild(canvas);
  section.classList.add('is-armed');

  var DPR = Math.min(window.devicePixelRatio || 1, 2);
  var W = 0, H = 0, fit = null;
  var started = false;
  var POS_Y = 0.4; // keep in sync with object-position in CSS

  function measure() {
    var r = art.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width));
    H = Math.max(1, Math.round(r.height));
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    var iw = img.naturalWidth, ih = img.naturalHeight;
    var s = Math.max(W / iw, H / ih);
    fit = { x: (W - iw * s) * 0.5, y: (H - ih * s) * POS_Y, w: iw * s, h: ih * s };
  }

  function rand(a, b) { return a + Math.random() * (b - a); }

  // Build the strokes: wide horizontal bands that cover the canvas, each made
  // of thin "bristles" that travel at slightly different speeds.
  function buildStrokes() {
    var rows = W < 600 ? 6 : 7;
    var bandH = H / rows;
    var strokes = [];
    for (var i = 0; i < rows; i++) {
      var dir = i % 2 === 0 ? 1 : -1;
      var yC = bandH * (i + 0.5) + rand(-bandH * 0.08, bandH * 0.08);
      var half = bandH * rand(0.72, 0.84); // overlap between rows
      var tilt = rand(-0.05, 0.05) * H;
      var bristles = [];
      var n = W < 600 ? 22 : 30;
      for (var b = 0; b < n; b++) {
        var f = (b + 0.5) / n;                 // 0..1 across the band
        var edge = Math.abs(f - 0.5) * 2;      // 0 center .. 1 edge
        bristles.push({
          y0: yC - half + f * half * 2,
          h: (half * 2) / n + 1.2,
          lag: edge * rand(0.05, 0.16) + rand(0, 0.05), // edges trail behind
          wob: rand(0.6, 1.8),
          alpha: edge > 0.85 ? rand(0.55, 0.85) : 1
        });
      }
      strokes.push({
        dir: dir, tilt: tilt, bristles: bristles,
        start: i * 170 + rand(0, 60),
        dur: rand(950, 1250)
      });
    }
    return strokes;
  }

  function ease(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }

  function paint() {
    measure();
    var strokes = buildStrokes();
    var drawn = strokes.map(function (s) { return s.bristles.map(function () { return 0; }); });
    var t0 = performance.now();
    var END = 0;
    strokes.forEach(function (s) { END = Math.max(END, s.start + s.dur * 1.2); });
    section.classList.add('is-painting');

    function frame(now) {
      var t = now - t0;
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      for (var i = 0; i < strokes.length; i++) {
        var S = strokes[i];
        var local = (t - S.start) / S.dur;
        if (local <= 0) continue;
        for (var b = 0; b < S.bristles.length; b++) {
          var B = S.bristles[b];
          var p = ease(Math.max(0, Math.min(1, (local - B.lag) / (1 - B.lag * 0.6))));
          var x1 = p * (W + 40);
          var x0 = drawn[i][b];
          if (x1 <= x0) continue;
          drawn[i][b] = x1;
          // segment of this bristle from x0 to x1 (mirrored for right-to-left)
          var ax = S.dir > 0 ? x0 - 2 : W - x1;
          var bx = S.dir > 0 ? x1 : W - x0 + 2;
          var midX = (ax + bx) / 2;
          var dy = S.tilt * (midX / W - 0.5) + Math.sin(midX / W * 6.28 * B.wob) * 2.4;
          ctx.save();
          ctx.globalAlpha = B.alpha;
          ctx.beginPath();
          ctx.rect(ax, B.y0 + dy, bx - ax, B.h);
          // rounded bristle tip at the leading edge
          var tipX = S.dir > 0 ? bx : ax;
          ctx.moveTo(tipX + B.h * 0.9, B.y0 + dy + B.h / 2);
          ctx.ellipse(tipX, B.y0 + dy + B.h / 2, B.h * 0.9, B.h / 2, 0, 0, 6.2832);
          ctx.clip();
          ctx.drawImage(img, fit.x, fit.y, fit.w, fit.h);
          ctx.restore();
        }
      }
      if (t < END) requestAnimationFrame(frame);
      else done();
    }
    requestAnimationFrame(frame);
  }

  function done() {
    section.classList.add('is-painted');
    setTimeout(function () { if (canvas.parentNode) canvas.parentNode.removeChild(canvas); }, 1600);
  }

  function start() {
    if (started) return;
    started = true;
    section.classList.add('is-in');
    var go = function () {
      if (!img.naturalWidth) { section.classList.add('is-painted'); return; }
      try { paint(); } catch (e) { section.classList.add('is-painted'); }
    };
    if (img.complete && img.naturalWidth) go();
    else {
      img.addEventListener('load', go, { once: true });
      img.addEventListener('error', function () { section.classList.add('is-painted'); }, { once: true });
    }
  }

  // The image is lazy; ask for it a bit before the section arrives.
  var pre = new IntersectionObserver(function (entries) {
    if (entries[0].isIntersecting) { img.loading = 'eager'; pre.disconnect(); }
  }, { rootMargin: '600px 0px' });
  pre.observe(section);

  var io = new IntersectionObserver(function (entries) {
    if (entries[0].isIntersecting) { io.disconnect(); start(); }
  }, { threshold: 0.3 });
  io.observe(art);

  // Safety: never leave the section hidden.
  setTimeout(function () { if (!started && section.getBoundingClientRect().top < window.innerHeight) start(); }, 4000);
})();
