// public/js/home-sala.js
// Home "La sala": the latest exhibition as a gallery room. When the section
// scrolls into view the spotlights switch on one by one and each artwork fades
// in under its lamp. The wall itself (glide, drag, cursor light) is handled by
// public/js/ox-wall.js. Without JS everything is simply visible.
(function () {
  'use strict';

  var sala = document.querySelector('.ox-sala');
  if (!sala) return;
  var pieces = Array.prototype.slice.call(sala.querySelectorAll('.ox-piece'));

  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var hasIO = 'IntersectionObserver' in window;

  if (!pieces.length) { sala.classList.add('is-lit'); return; }
  if (reduceMotion || !hasIO) {
    sala.classList.add('is-lit');
    pieces.forEach(function (p) { p.classList.add('is-lit', 'is-shown'); });
    return;
  }

  // Start in the dark (only when JS runs, so the no-JS page stays visible).
  sala.classList.add('is-dark');

  function show(p) {
    if (p.classList.contains('is-shown')) return;
    var img = p.querySelector('.ox-piece__img');
    var done = function () { p.classList.add('is-shown'); };
    if (img && img.loading === 'lazy') img.loading = 'eager';
    if (!img || (img.complete && img.naturalWidth)) done();
    else {
      img.addEventListener('load', done, { once: true });
      img.addEventListener('error', done, { once: true });
      setTimeout(done, 4000); // never leave a work hidden
    }
  }

  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (!e.isIntersecting) return;
      io.disconnect();
      sala.classList.add('is-lit');
      pieces.forEach(function (p, i) {
        setTimeout(function () {
          p.classList.add('is-lit');
          setTimeout(function () { show(p); }, 220);
        }, 350 + i * 260);
      });
    });
  }, { threshold: 0.28 });
  io.observe(sala);
})();
