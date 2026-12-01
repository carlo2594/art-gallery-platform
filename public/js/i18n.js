// public/js/i18n.js
// Translates text that scripts add to the page after it loads (toasts, modals,
// lists built in JS, alert/confirm messages), using the same dictionary the
// server uses (utils/i18n.js). The page itself arrives already translated.
(function () {
  'use strict';
  var root = document.documentElement;
  var lang = (root.getAttribute('lang') || 'es').toLowerCase();
  var version = root.getAttribute('data-i18n-v') || '';
  var exact = Object.create(null);
  var patterns = [];
  var loaded = false;

  function norm(s) { return String(s).replace(/\s+/g, ' ').trim(); }
  function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  var hasLetter = /[A-Za-zÀ-ÿ]/;

  function compile(dict) {
    Object.keys(dict || {}).forEach(function (rawKey) {
      if (rawKey.charAt(0) === '_') return;
      var key = norm(rawKey);
      var val = String(dict[rawKey]);
      if (!key || !val) return;
      if (/\{[a-z0-9_]+\}/i.test(key)) {
        var names = [];
        var src = key.split(/(\{[a-z0-9_]+\})/i).map(function (part) {
          var m = part.match(/^\{([a-z0-9_]+)\}$/i);
          if (m) { names.push(m[1]); return '(.+?)'; }
          return escRe(part);
        }).join('');
        patterns.push({ re: new RegExp('^' + src + '$'), names: names, val: val, len: key.length });
      } else {
        exact[key] = val;
      }
    });
    patterns.sort(function (a, b) { return b.len - a.len; });
  }

  function lookup(text, depth) {
    depth = depth || 0;
    if (!loaded || text == null) return null;
    var key = norm(text);
    if (!key || !hasLetter.test(key)) return null;
    if (Object.prototype.hasOwnProperty.call(exact, key)) return exact[key];
    if (depth > 2) return null;
    for (var i = 0; i < patterns.length; i++) {
      var p = patterns[i];
      var m = key.match(p.re);
      if (!m) continue;
      var out = p.val;
      p.names.forEach(function (name, j) {
        var v = m[j + 1];
        var tv = lookup(v, depth + 1);
        out = out.split('{' + name + '}').join(tv != null ? tv : v);
      });
      return out;
    }
    return null;
  }

  function tr(text) {
    if (text == null) return text;
    var s = String(text);
    var found = lookup(s);
    if (found == null) return s;
    return s.match(/^\s*/)[0] + found + s.match(/\s*$/)[0];
  }
  window.oxT = tr;
  window.oxLang = lang;

  // alert / confirm / prompt messages
  ['alert', 'confirm', 'prompt'].forEach(function (fn) {
    var orig = window[fn];
    if (typeof orig !== 'function') return;
    window[fn] = function (msg) {
      var args = Array.prototype.slice.call(arguments);
      args[0] = tr(msg);
      return orig.apply(window, args);
    };
  });

  var ATTRS = ['placeholder', 'title', 'alt', 'aria-label', 'data-bs-original-title'];
  var SKIP = { SCRIPT: 1, STYLE: 1, TEXTAREA: 1, CODE: 1, PRE: 1, NOSCRIPT: 1 };

  function translateText(node) {
    if (node.parentNode && node.parentNode.closest && node.parentNode.closest('[translate="no"]')) return;
    var v = node.nodeValue;
    if (!v || !hasLetter.test(v)) return;
    var out = tr(v);
    if (out !== v) node.nodeValue = out;
  }

  function translateElement(el) {
    for (var i = 0; i < ATTRS.length; i++) {
      var a = el.getAttribute(ATTRS[i]);
      if (a) { var o = tr(a); if (o !== a) el.setAttribute(ATTRS[i], o); }
    }
    if (el.tagName === 'INPUT' && /^(submit|button|reset)$/i.test(el.type) && el.value) {
      var nv = tr(el.value); if (nv !== el.value) el.value = nv;
    }
  }

  function walk(node) {
    if (!node) return;
    if (node.nodeType === 3) {
      if (!(node.parentNode && SKIP[node.parentNode.nodeName])) translateText(node);
      return;
    }
    if (node.nodeType !== 1 || SKIP[node.nodeName]) return;
    if (node.getAttribute('translate') === 'no') return;
    translateElement(node);
    for (var c = node.firstChild; c; c = c.nextSibling) walk(c);
  }

  function start() {
    walk(document.body);
    if (!window.MutationObserver) return;
    new MutationObserver(function (records) {
      records.forEach(function (r) {
        if (r.type === 'characterData') {
          if (!(r.target.parentNode && SKIP[r.target.parentNode.nodeName])) translateText(r.target);
        } else if (r.type === 'attributes') {
          translateElement(r.target);
        } else {
          for (var i = 0; i < r.addedNodes.length; i++) walk(r.addedNodes[i]);
        }
      });
    }).observe(document.body, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ATTRS
    });
  }

  var url = '/i18n/' + encodeURIComponent(lang) + '.json' + (version ? '?v=' + encodeURIComponent(version) : '');
  fetch(url, { credentials: 'same-origin' })
    .then(function (r) { return r.ok ? r.json() : {}; })
    .then(function (dict) {
      compile(dict);
      loaded = true;
      if (document.body) start();
      else document.addEventListener('DOMContentLoaded', start);
    })
    .catch(function () { /* stay in the page's language */ });
})();
