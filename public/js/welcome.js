/* public/js/welcome.js
 * First-login journey (views/public/auth/welcome.pug):
 *   1. intent  ->  2. pick artworks (favorites + follow their artists) or the
 *   artist checklist  ->  3. member card, downloadable as a PNG.
 * Saving is best-effort: a failed favorite/follow never blocks the journey.
 */
(function () {
  'use strict';

  var root = document.getElementById('oxWelcome');
  if (!root) return;
  root.classList.add('is-js');

  var MIN_PICKS = 3;
  var steps = Array.prototype.slice.call(root.querySelectorAll('.ox-wel__step'));
  var chosen = []; // { artwork, artist, img, title }

  function show(step) {
    steps.forEach(function (s) {
      var on = s.getAttribute('data-step') === step;
      s.classList.toggle('is-active', on);
      if (on) s.removeAttribute('hidden'); else s.setAttribute('hidden', '');
    });
    root.setAttribute('data-step', step);
    window.scrollTo(0, 0);
    var title = root.querySelector('.ox-wel__step.is-active .ox-wel__title');
    if (title) { title.setAttribute('tabindex', '-1'); title.focus({ preventScroll: true }); }
  }
  show('1');

  // ---- Step 1: intent ----
  root.querySelectorAll('[data-intent]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var intent = btn.getAttribute('data-intent');
      show(intent === 'artist' ? '2-artist' : '2-pick');
    });
  });
  root.querySelectorAll('[data-go]').forEach(function (btn) {
    btn.addEventListener('click', function () { show(btn.getAttribute('data-go')); });
  });

  // ---- Step 2: pick artworks ----
  var countEl = root.querySelector('.js-wel-count');
  var saveBtn = root.querySelector('.js-wel-save');

  function refreshCount() {
    if (countEl) countEl.textContent = String(chosen.length);
    if (saveBtn) saveBtn.disabled = chosen.length < MIN_PICKS;
    root.classList.toggle('has-enough', chosen.length >= MIN_PICKS);
  }

  root.querySelectorAll('.ox-wel__pick').forEach(function (pick) {
    pick.addEventListener('click', function () {
      var id = pick.getAttribute('data-artwork');
      var i = chosen.findIndex(function (c) { return c.artwork === id; });
      if (i >= 0) {
        chosen.splice(i, 1);
        pick.setAttribute('aria-pressed', 'false');
      } else {
        chosen.push({
          artwork: id,
          artist: pick.getAttribute('data-artist'),
          img: pick.getAttribute('data-img'),
          title: (pick.querySelector('.ox-wel__pick-title') || {}).textContent || ''
        });
        pick.setAttribute('aria-pressed', 'true');
      }
      refreshCount();
    });
  });
  refreshCount();

  function post(url, body) {
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body)
    }).catch(function () { return null; });
  }

  if (saveBtn) {
    saveBtn.addEventListener('click', function () {
      if (chosen.length < MIN_PICKS) return;
      saveBtn.disabled = true;
      saveBtn.classList.add('is-busy');
      var artists = [];
      chosen.forEach(function (c) { if (c.artist && artists.indexOf(c.artist) < 0) artists.push(c.artist); });
      var jobs = chosen.map(function (c) { return post('/api/v1/favorites', { artworkId: c.artwork }); })
        .concat(artists.map(function (a) { return post('/api/v1/follows', { artistId: a }); }));
      Promise.all(jobs).then(function () {
        renderChosen();
        saveBtn.classList.remove('is-busy');
        show('3');
      });
    });
  }

  function renderChosen() {
    var wrap = root.querySelector('.ox-wel__chosen');
    var list = root.querySelector('.js-wel-chosen');
    if (!wrap || !list || !chosen.length) return;
    list.innerHTML = '';
    chosen.slice(0, 6).forEach(function (c) {
      var img = document.createElement('img');
      img.src = c.img; img.alt = c.title; img.loading = 'lazy';
      list.appendChild(img);
    });
    wrap.hidden = false;
  }

  // ---- Step 3: member card as PNG ----
  var dl = root.querySelector('.ox-wel__download');
  if (dl) dl.addEventListener('click', function () { downloadCard().catch(function () {}); });

  function text(sel) { var el = root.querySelector(sel); return el ? el.textContent.trim() : ''; }

  function loadImage(src) {
    return new Promise(function (resolve) {
      var im = new Image();
      im.onload = function () { resolve(im); };
      im.onerror = function () { resolve(null); };
      im.src = src;
    });
  }

  function downloadCard() {
    var W = 1200, H = 750, S = 2;
    var c = document.createElement('canvas');
    c.width = W * S; c.height = H * S;
    var x = c.getContext('2d');
    x.scale(S, S);

    var css = getComputedStyle(document.documentElement);
    var serif = (css.getPropertyValue('--font-subtitle') || 'Georgia, serif').trim();
    var sans = (css.getPropertyValue('--font-title') || 'system-ui, sans-serif').trim();
    var ready = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();

    return Promise.all([ready, loadImage('/Logos/GOX_LOGO_06.png')]).then(function (r) {
      var logo = r[1];
      // card
      var g = x.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, '#16395f'); g.addColorStop(1, '#102E50');
      x.fillStyle = g; x.fillRect(0, 0, W, H);
      x.strokeStyle = 'rgba(245, 196, 94, .55)'; x.lineWidth = 2;
      x.strokeRect(36, 36, W - 72, H - 72);
      // logo + brand (logo at a fixed height, text vertically centred on it)
      var brandX = 84;
      if (logo) {
        var lh = 72, lw = lh * (logo.width / logo.height || 1);
        x.save(); x.filter = 'brightness(0) invert(1)';
        x.drawImage(logo, 84, 84, lw, lh);
        x.restore();
        brandX = 84 + lw + 22;
      }
      x.fillStyle = '#f7f6ef';
      x.font = '600 22px ' + sans;
      x.letterSpacing = '6px';
      x.fillText(text('.ox-wel__card-brand').toUpperCase(), brandX, 128);
      // kicker
      x.fillStyle = '#F5C45E';
      x.font = '600 20px ' + sans;
      x.fillText(text('.ox-wel__card-kicker').toUpperCase(), 84, 330);
      // name
      x.letterSpacing = '0px';
      x.fillStyle = '#f7f6ef';
      var name = text('.ox-wel__card-name');
      var size = 92;
      x.font = '400 ' + size + 'px ' + serif;
      while (x.measureText(name).width > W - 168 && size > 40) { size -= 4; x.font = '400 ' + size + 'px ' + serif; }
      x.fillText(name, 84, 430);
      // footer
      x.strokeStyle = 'rgba(247, 246, 239, .2)'; x.lineWidth = 1;
      x.beginPath(); x.moveTo(84, 560); x.lineTo(W - 84, 560); x.stroke();
      var labels = root.querySelectorAll('.ox-wel__card-foot .ox-wel__card-label');
      var values = root.querySelectorAll('.ox-wel__card-foot .ox-wel__card-value');
      var xs = [84, W - 300];
      for (var i = 0; i < Math.min(2, labels.length); i++) {
        x.letterSpacing = '4px';
        x.fillStyle = 'rgba(247, 246, 239, .6)';
        x.font = '600 16px ' + sans;
        x.fillText(labels[i].textContent.trim().toUpperCase(), xs[i], 612);
        x.letterSpacing = '0px';
        x.fillStyle = '#f7f6ef';
        x.font = 'italic 400 40px ' + serif;
        x.fillText(values[i].textContent.trim(), xs[i], 664);
      }
      return new Promise(function (resolve) {
        c.toBlob(function (blob) {
          if (!blob) return resolve();
          var a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = 'galeria-del-ox-miembro.png';
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
          resolve();
        }, 'image/png');
      });
    });
  }
})();
