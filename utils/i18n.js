// utils/i18n.js
// Bilingual support (es / en) without changing the templates.
//
// The templates and server messages are written in Spanish (a few strings in
// code are in English). Two dictionaries map exact text from one language to
// the other:
//   locales/en.json  Spanish -> English (used when the visitor picks English)
//   locales/es.json  English -> Spanish (for English text left in code)
// Keys may contain placeholders like {n} or {name}; they match any text.
//
// translateHtml() rewrites a rendered page: text nodes and user-facing
// attributes (alt, title, placeholder, aria-label, meta descriptions...) whose
// whole text matches a key are replaced. Anything else (artwork titles, names,
// bios from the database) is left untouched. The browser uses the same
// dictionary for text added later by scripts (see public/js/i18n.js).
const fs = require('fs');
const path = require('path');

const SUPPORTED = ['es', 'en'];
const DEFAULT_LANG = 'es';
const LOCALES_DIR = path.join(__dirname, '..', 'locales');

const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function compile(dict) {
  const exact = new Map();
  const patterns = [];
  for (const [rawKey, rawVal] of Object.entries(dict || {})) {
    if (rawKey.startsWith('_')) continue; // comments / metadata
    const key = norm(rawKey);
    const val = String(rawVal);
    if (!key || !val) continue;
    if (/\{[a-z0-9_]+\}/i.test(key)) {
      const names = [];
      const re = new RegExp(
        '^' + key.split(/(\{[a-z0-9_]+\})/i).map((part) => {
          const m = part.match(/^\{([a-z0-9_]+)\}$/i);
          if (m) { names.push(m[1]); return '(.+?)'; }
          return escRe(part);
        }).join('') + '$'
      );
      patterns.push({ re, names, val, len: key.length });
    } else {
      exact.set(key, val);
    }
  }
  // Longer (more specific) patterns first.
  patterns.sort((a, b) => b.len - a.len);
  return { exact, patterns, size: exact.size + patterns.length };
}

function loadDict(lang) {
  try {
    return JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, `${lang}.json`), 'utf8'));
  } catch (e) {
    console.error(`[i18n] Could not load locales/${lang}.json: ${e.message}`);
    return {};
  }
}

const RAW = { en: loadDict('en'), es: loadDict('es') };
const COMPILED = { en: compile(RAW.en), es: compile(RAW.es) };

function lookup(text, lang, depth = 0) {
  const c = COMPILED[lang];
  if (!c || !c.size) return null;
  const key = norm(text);
  if (!key || !/\p{L}/u.test(key)) return null;
  if (c.exact.has(key)) return c.exact.get(key);
  if (depth > 2) return null;
  for (const p of c.patterns) {
    const m = key.match(p.re);
    if (!m) continue;
    let out = p.val;
    p.names.forEach((name, i) => {
      // Placeholder values can themselves be translatable ("{status}", "3 obras").
      const v = m[i + 1];
      const tv = lookup(v, lang, depth + 1);
      out = out.split(`{${name}}`).join(tv != null ? tv : v);
    });
    return out;
  }
  return null;
}

// Translate one string, keeping its surrounding whitespace.
function t(text, lang) {
  if (text == null) return text;
  const s = String(text);
  const found = lookup(s, lang);
  if (found == null) return s;
  const lead = s.match(/^\s*/)[0];
  const trail = s.match(/\s*$/)[0];
  return lead + found + trail;
}

/* ---------------- HTML ---------------- */
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '\u00a9', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ', uuml: 'ü', iexcl: '¡', iquest: '¿', middot: '·', hellip: '…', mdash: '—', ndash: '–', laquo: '«', raquo: '»', rarr: '→', larr: '←' };
function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return Object.prototype.hasOwnProperty.call(ENTITIES, e) ? ENTITIES[e] : m;
  });
}
const escText = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s) => escText(s).replace(/"/g, '&quot;');

const TEXT_ATTRS = new Set(['alt', 'title', 'placeholder', 'aria-label', 'aria-description', 'aria-roledescription', 'data-bs-original-title', 'data-confirm', 'data-confirm-message', 'data-title', 'data-message', 'data-label', 'data-empty-text', 'data-loading-text']);
const META_CONTENT = /\b(name|property)\s*=\s*["']?(description|og:title|og:description|og:site_name|twitter:title|twitter:description)["'\s>]/i;
const SKIP_CONTENT = /^(style|pre|code|textarea)$/i;
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

function translateTag(tag, lang) {
  const isMeta = /^<meta\b/i.test(tag);
  const isButtonValue = /^<input\b/i.test(tag) && /\btype\s*=\s*["']?(submit|button|reset)\b/i.test(tag);
  return tag.replace(/(\s)([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)')/g, (whole, sp, name, _q, dq, sq) => {
    const lname = name.toLowerCase();
    const want = TEXT_ATTRS.has(lname)
      || (isMeta && lname === 'content' && META_CONTENT.test(tag))
      || (isButtonValue && lname === 'value');
    if (!want) return whole;
    const raw = dq != null ? dq : sq;
    const out = lookup(decode(raw), lang);
    return out == null ? whole : `${sp}${name}="${escAttr(out)}"`;
  });
}

// Translate JS string literals inside inline <script> blocks, but only ones
// that look like human text (contain a space, accented letter or "..."), so
// identifiers and status codes are never touched.
function translateScript(js, lang) {
  return js.replace(/(['"])((?:\\.|(?!\1)[^\\\n])*)\1/g, (whole, q, body) => {
    if (!/\p{L}/u.test(body)) return whole;
    if (!/[ áéíóúñ¿¡…]|\.\.\./i.test(body)) return whole;
    const plain = body.replace(/\\(['"\\])/g, '$1');
    const out = lookup(plain, lang);
    if (out == null) return whole;
    return q + out.replace(/\\/g, '\\\\').split(q).join('\\' + q) + q;
  });
}

function translateHtml(html, lang) {
  if (typeof html !== 'string' || !COMPILED[lang] || !COMPILED[lang].size) return html;
  let out = '';
  let i = 0;
  const n = html.length;
  while (i < n) {
    const lt = html.indexOf('<', i);
    const textEnd = lt === -1 ? n : lt;
    if (textEnd > i) {
      const raw = html.slice(i, textEnd);
      const found = /\p{L}/u.test(raw) ? lookup(decode(raw), lang) : null;
      out += found == null ? raw : raw.match(/^\s*/)[0] + escText(found) + raw.match(/\s*$/)[0];
    }
    if (lt === -1) break;
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      const stop = end === -1 ? n : end + 3;
      out += html.slice(lt, stop);
      i = stop;
      continue;
    }
    const gt = html.indexOf('>', lt);
    if (gt === -1) { out += html.slice(lt); break; }
    const tag = html.slice(lt, gt + 1);
    const nameMatch = tag.match(/^<([a-zA-Z][a-zA-Z0-9-]*)/);
    // translate="no" (HTML standard): leave the element and its content as is.
    if (nameMatch && /\btranslate\s*=\s*["']?no\b/i.test(tag) && !/\/>$/.test(tag) && !VOID.has(nameMatch[1].toLowerCase())) {
      const tname = nameMatch[1].toLowerCase();
      const re = new RegExp(`<(/?)${tname}\\b[^>]*>`, 'gi');
      re.lastIndex = gt + 1;
      let depth = 1;
      let stop = n;
      let m;
      while ((m = re.exec(html))) {
        depth += m[1] ? -1 : 1;
        if (depth === 0) { stop = m.index + m[0].length; break; }
      }
      out += html.slice(lt, stop);
      i = stop;
      continue;
    }
    out += nameMatch ? translateTag(tag, lang) : tag;
    i = gt + 1;
    if (nameMatch) {
      const tname = nameMatch[1].toLowerCase();
      if (tname === 'script' || SKIP_CONTENT.test(tname)) {
        const close = html.toLowerCase().indexOf(`</${tname}`, i);
        const stop = close === -1 ? n : close;
        const body = html.slice(i, stop);
        const inline = tname === 'script' && !/\bsrc\s*=/i.test(tag) && !/type\s*=\s*["']?application\/(ld\+)?json/i.test(tag);
        out += inline ? translateScript(body, lang) : body;
        i = stop;
      }
    }
  }
  return out;
}

// Translate the user-facing fields of a JSON API response.
const JSON_TEXT_KEYS = new Set(['message', 'msg', 'error', 'detail', 'title', 'label']);
function translateJson(body, lang, depth = 0) {
  if (!COMPILED[lang] || !COMPILED[lang].size || depth > 3 || body == null) return body;
  if (Array.isArray(body)) return body; // data lists are content, not UI text
  if (typeof body !== 'object') return body;
  let changed = null;
  for (const [k, v] of Object.entries(body)) {
    let nv = v;
    if (typeof v === 'string' && JSON_TEXT_KEYS.has(k)) nv = t(v, lang);
    else if (k === 'errors' && v && typeof v === 'object' && !Array.isArray(v)) {
      nv = Object.fromEntries(Object.entries(v).map(([ek, ev]) => [ek, typeof ev === 'string' ? t(ev, lang) : ev]));
    }
    if (nv !== v) { changed = changed || { ...body }; changed[k] = nv; }
  }
  return changed || body;
}

function pickLang(req) {
  const q = req.query && typeof req.query.lang === 'string' ? req.query.lang.toLowerCase() : '';
  if (SUPPORTED.includes(q)) return { lang: q, fromQuery: true };
  const c = req.cookies && typeof req.cookies.lang === 'string' ? req.cookies.lang.toLowerCase() : '';
  if (SUPPORTED.includes(c)) return { lang: c };
  const accepted = typeof req.acceptsLanguages === 'function' ? req.acceptsLanguages(...SUPPORTED) : false;
  return { lang: accepted || DEFAULT_LANG };
}

module.exports = { SUPPORTED, DEFAULT_LANG, RAW, t, lookup, translateHtml, translateJson, pickLang };
