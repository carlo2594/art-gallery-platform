/* public/js/masonry-init.js
 * Artwork grids (_artworkGrid.pug), shared by every page that lists artworks.
 *
 * 1. Layout: Masonry positions each <li> once its images are loaded.
 * 2. Motion: the <li> belongs to Masonry and is never animated. Only its
 *    child card (<a>) rises in, so the animation can't fight the layout.
 *    Cards enter in reading order, staggered, as they reach the viewport;
 *    the image then "develops" from soft to sharp.
 * 3. Motion only runs when the layout set html.ox-motion (reduced motion or
 *    no IntersectionObserver leave it off); otherwise everything is simply
 *    shown, which is also the CSS default.
 */
(function () {
  'use strict';

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // Set in the <head> of the public layout when motion is allowed.
  var canAnimate = document.documentElement.classList.contains('ox-motion');

  var STAGGER_MS = 90;   // gap between cards entering together
  var MAX_DELAY_MS = 900;
  var SETTLE_MS = 1500;  // after this, delays are dropped so hover feels instant

  function init() {
    var grids = document.querySelectorAll('.artwork-grid');
    if (!grids.length) return;

    var instances = [];
    // Used by tabs (e.g. search) to re-layout a grid that just became visible.
    window.__oxRelayoutGrid = function () {
      instances.forEach(function (m) { try { m.layout(); } catch (_) {} });
    };

    var hasLibs = typeof window.imagesLoaded === 'function' && typeof window.Masonry === 'function';

    Array.prototype.forEach.call(grids, function (grid) {
      if (!hasLibs) { ready(grid); if (canAnimate) reveal(grid); return; }

      // Keep the grid invisible until Masonry has placed the items.
      grid.classList.add('is-laying-out');
      var loader = window.imagesLoaded(grid);

      loader.on('progress', function () {
        if (grid.__oxMasonry) { try { grid.__oxMasonry.layout(); } catch (_) {} }
      });

      loader.on('always', function () {
        var msnry = null;
        try {
          msnry = new window.Masonry(grid, {
            itemSelector: 'li',
            columnWidth: 'li',
            percentPosition: true,
            transitionDuration: 0
          });
          instances.push(msnry);
          grid.__oxMasonry = msnry;
        } catch (e) {
          try { console.warn('[masonry-init] Masonry failed:', e); } catch (_) {}
        }

        requestAnimationFrame(function () {
          grid.classList.remove('is-laying-out');
          ready(grid);
          if (canAnimate) reveal(grid);
        });

        if (!msnry) return;
        // Late changes (web fonts, container size) re-run the layout.
        if (document.fonts && document.fonts.ready) {
          document.fonts.ready.then(function () { try { msnry.layout(); } catch (_) {} });
        }
        if ('ResizeObserver' in window) {
          var ro = new ResizeObserver(function () { try { msnry.layout(); } catch (_) {} });
          ro.observe(grid);
        } else {
          window.addEventListener('resize', function () { try { msnry.layout(); } catch (_) {} });
        }
      });
    });
  }

  // Signals other scripts (page loading overlay) that the grid is in place.
  function ready(grid) {
    grid.classList.add('is-ready');
    try { grid.dispatchEvent(new CustomEvent('ox:masonry:ready')); } catch (_) {}
  }

  function reveal(grid) {
    window.__oxMotionReady = true; // tells the <head> safety net that motion is running
    var items = Array.prototype.slice.call(grid.children).filter(function (el) { return el.tagName === 'LI'; });
    var queue = [];
    var flushing = false;

    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        io.unobserve(e.target);
        queue.push(e.target);
      });
      if (queue.length && !flushing) {
        flushing = true;
        requestAnimationFrame(flush);
      }
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.05 });

    function flush() {
      flushing = false;
      // reading order: top to bottom, then left to right
      var batch = queue.splice(0).map(function (li) {
        var r = li.getBoundingClientRect();
        return { li: li, top: Math.round(r.top / 40), left: r.left };
      }).sort(function (a, b) { return a.top - b.top || a.left - b.left; });

      batch.forEach(function (it, i) { enter(it.li, Math.min(i * STAGGER_MS, MAX_DELAY_MS)); });
    }

    items.forEach(function (li) { io.observe(li); });
  }

  function enter(li, delay) {
    li.style.setProperty('--ox-delay', delay + 'ms');
    li.classList.add('is-in');

    var img = li.querySelector('.artwork-grid__image');
    var develop = function () {
      setTimeout(function () { li.classList.add('is-developed'); }, delay + 180);
    };
    if (!img || (img.complete && img.naturalWidth)) develop();
    else {
      img.addEventListener('load', develop, { once: true });
      img.addEventListener('error', develop, { once: true });
    }

    setTimeout(function () {
      li.classList.add('is-settled');
      li.style.removeProperty('--ox-delay');
    }, delay + SETTLE_MS);
  }
})();
