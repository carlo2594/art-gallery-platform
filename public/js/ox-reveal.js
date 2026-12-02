/* public/js/ox-reveal.js
 * Shared scroll reveal: any element with [data-ox-reveal] rises in when it
 * reaches the viewport. Elements entering together are staggered.
 * Only runs when the public layout set html.ox-motion (motion allowed);
 * otherwise everything stays visible, which is also the CSS default.
 */
(function () {
  'use strict';

  var html = document.documentElement;
  if (!html.classList.contains('ox-motion')) return;

  function init() {
    var els = Array.prototype.slice.call(document.querySelectorAll('[data-ox-reveal]'));
    if (!els.length) return;
    window.__oxMotionReady = true; // tells the <head> safety net that motion is running

    var queue = [];
    var pending = false;
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        io.unobserve(e.target);
        queue.push(e.target);
      });
      if (queue.length && !pending) { pending = true; requestAnimationFrame(flush); }
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });

    function flush() {
      pending = false;
      queue.splice(0)
        .sort(function (a, b) { return a.getBoundingClientRect().top - b.getBoundingClientRect().top; })
        .forEach(function (el, i) {
          el.style.setProperty('--ox-delay', Math.min(i * 120, 600) + 'ms');
          el.classList.add('is-in');
        });
    }

    els.forEach(function (el) { io.observe(el); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
