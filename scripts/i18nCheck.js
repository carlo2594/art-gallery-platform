// scripts/i18nCheck.js
// Renders every page in Spanish and English and reports:
//   - pages that fail (5xx)
//   - Spanish text left on English pages, and English text left on Spanish pages
// Used by .github/workflows/i18n-check.yml against a throwaway seeded database.
// Usage: node scripts/i18nCheck.js http://localhost:3000
/* eslint-disable no-console */
const BASE = process.argv[2] || 'http://localhost:3000';

const USERS = {
  guest: null,
  admin: { email: 'admin@test.com', password: 'SeedPass1' },
  artist: { email: 'leonardo.martinez@test.com', password: 'SeedPass1' },
  collector: { email: 'collector1@test.com', password: 'SeedPass1' },
};

const PAGES = {
  guest: ['/', '/artworks', '/artists', '/exhibitions', '/search?q=a', '/about', '/contact', '/become-artist',
    '/login', '/signup', '/forgot-password', '/reset-link-invalid', '/reset-password?uid=x&token=y',
    '/exhibitions/unpublished', '/this-page-does-not-exist', '/admin',
    '/artworks?sort=popular', '/exhibitions?type=virtual'],
  collector: ['/', '/personal/home', '/activity', '/activity/works', '/activity/artists', '/activity/exhibitions',
    '/edit-profile', '/become-artist', '/welcome', '/admin'],
  artist: ['/artists/panel', '/artists/panel/artworks/new', '/edit-profile', '/become-artist'],
  admin: ['/admin', '/admin/artworks', '/admin/exhibitions', '/admin/users', '/admin/users?role=artist',
    '/admin/collectors', '/admin/artist-applications'],
};

// Detail pages are discovered from links on these listing pages.
const DISCOVER = {
  guest: { '/artworks': /^\/artworks\/[^/?#]+$/, '/artists': /^\/artists\/(?!panel)[^/?#]+$/, '/exhibitions': /^\/exhibitions\/(?!unpublished)[^/?#]+$/ },
  admin: { '/admin/artworks': /^\/admin\/artworks\/[^/?#]+$/, '/admin/exhibitions': /^\/admin\/exhibitions\/[^/?#]+$/, '/admin/users': /^\/admin\/users\/[^/?#]+$/ },
};

const SPANISH_HINT = /[áéíóúñ¿¡]|\b(el|la|los|las|de|del|para|por|con|sin|una?|tus?|sus?|obras?|artistas?|exposici[oó]n(es)?|buscar|guardar|cancelar|cerrar|ver|volver|agregar|eliminar|editar|aún|todav[ií]a|aqu[ií]|nuevo|nueva|cuenta|correo|contraseña|inicio|sesi[oó]n|seleccion\w*|subir|precio|estado|fecha|nombre)\b/i;
const ENGLISH_HINT = /\b(the|and|of|to|your|you|with|for|from|this|that|please|could|not|no longer|log in|sign up|save|cancel|close|delete|edit|add|search|loading|password|email|artworks?|artists?|exhibitions?|account|roles?|select|upload|status|price)\b/i;
const IGNORE = /^(ES|EN|English|Español|Galería del Ox|GALERÍA DEL OX|Ox Gallery|OX GALLERY|Instagram|Facebook|LinkedIn|TikTok|YouTube|X \/ Twitter|Admin|CV|PDF|WebP|USD|URL|Email|Slug|Statement|OK|Virtual|Total|Original|Portfolio|Placeholder|Preview|Logo|Slide|Label|Close)$/i;

const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©' })[e] || m;
});

function texts(html) {
  const out = [];
  const body = html.replace(/<script\b[\s\S]*?<\/script>/gi, ' ').replace(/<style\b[\s\S]*?<\/style>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  const re = /<[/!][^>]*>|<([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s>=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*\/?>|([^<]+)/g;
  let m;
  while ((m = re.exec(body))) {
    if (m[3]) {
      const t = decode(m[3]).replace(/\s+/g, ' ').trim();
      if (t && /\p{L}/u.test(t)) out.push({ kind: 'text', t });
    } else if (m[2]) {
      const attrRe = /([^\s>=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
      let a;
      while ((a = attrRe.exec(m[2]))) {
        const name = a[1].toLowerCase();
        if (!['alt', 'title', 'placeholder', 'aria-label'].includes(name)) continue;
        const t = decode(a[3] != null ? a[3] : a[4]).replace(/\s+/g, ' ').trim();
        if (t && /\p{L}/u.test(t)) out.push({ kind: `@${name}`, t });
      }
    }
  }
  return out;
}

function scriptLiterals(html) {
  const out = [];
  const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    const lit = /(['"])((?:\\.|(?!\1)[^\\\n])*)\1/g;
    let l;
    while ((l = lit.exec(m[1]))) {
      const s = l[2];
      if (/\p{L}/u.test(s) && /[ áéíóúñ¿¡…]|\.\.\./i.test(s) && !/[<>{}=;]|https?:|\.(js|css)\b/.test(s)) out.push({ kind: 'script', t: s });
    }
  }
  return out;
}

async function login(creds) {
  const r = await fetch(`${BASE}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(creds),
    redirect: 'manual',
  });
  const set = r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get('set-cookie')];
  const jwt = (set || []).map((c) => (c || '').split(';')[0]).find((c) => c.startsWith('jwt='));
  if (!jwt) throw new Error(`login failed for ${creds.email}: ${r.status} ${await r.text()}`);
  return jwt;
}

async function get(path, cookie, lang) {
  const r = await fetch(BASE + path, {
    headers: { Accept: 'text/html', Cookie: [cookie, `lang=${lang}`].filter(Boolean).join('; ') },
    redirect: 'manual',
  });
  return { status: r.status, location: r.headers.get('location'), html: r.status === 200 ? await r.text() : '' };
}

(async () => {
  const failures = [];
  const leftovers = { en: new Map(), es: new Map() };
  const checked = new Set();
  const pageItems = new Map();
  const unchanged = new Map();
  let pages = 0;

  for (const [who, creds] of Object.entries(USERS)) {
    const cookie = creds ? await login(creds) : null;
    const list = [...PAGES[who]];
    for (const [listing, pattern] of Object.entries(DISCOVER[who] || {})) {
      const { html } = await get(listing, cookie, 'es');
      const found = [...new Set([...html.matchAll(/href="([^"]+)"/g)].map((x) => x[1].split('#')[0]).filter((h) => pattern.test(h)))];
      list.push(...found.slice(0, 4));
    }
    for (const path of list) {
      for (const lang of ['es', 'en']) {
        const key = `${who} ${lang} ${path}`;
        if (checked.has(key)) continue;
        checked.add(key);
        const res = await get(path, cookie, lang);
        pages += 1;
        if (res.status >= 500) { failures.push(`${res.status} ${key}`); continue; }
        if (res.status !== 200) { console.log(`   ${res.status} ${key}${res.location ? ` -> ${res.location}` : ''}`); continue; }
        const htmlLang = (res.html.match(/<html[^>]*\blang="([a-z]+)"/) || [])[1];
        if (htmlLang !== lang) failures.push(`wrong <html lang> (${htmlLang}) ${key}`);
        const items = [...texts(res.html), ...scriptLiterals(res.html)];
        if (lang === 'es') { pageItems.set(`${who} ${path}`, new Set(items.map((x) => `${x.kind}\t${x.t}`))); }
        else {
          const esItems = pageItems.get(`${who} ${path}`) || new Set();
          for (const { kind, t } of items) {
            const k = `${kind}\t${t}`;
            if (esItems.has(k) && !IGNORE.test(t) && /\p{Ll}{3}/u.test(t) && !unchanged.has(k)) unchanged.set(k, `${who} ${path}`);
          }
        }
        for (const { kind, t } of items) {
          if (IGNORE.test(t) || t.length < 2) continue;
          const suspicious = lang === 'en' ? SPANISH_HINT.test(t) : (ENGLISH_HINT.test(t) && !SPANISH_HINT.test(t));
          if (!suspicious) continue;
          const map = leftovers[lang];
          const k = `${kind}\t${t}`;
          if (!map.has(k)) map.set(k, `${who} ${path}`);
        }
      }
    }
  }

  // ?lang= switches language, saves it in a cookie and redirects to the clean URL
  {
    const r = await fetch(`${BASE}/artworks?lang=en&page=1`, { redirect: 'manual', headers: { Accept: 'text/html' } });
    const cookies = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).join(';');
    if (r.status !== 302 || r.headers.get('location') !== '/artworks?page=1' || !/lang=en/.test(cookies)) {
      failures.push(`?lang=en switch: got ${r.status} -> ${r.headers.get('location')} cookie=${cookies}`);
    }
  }
  // API messages follow the language
  {
    const r = await fetch(`${BASE}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Cookie: 'lang=es' },
      body: JSON.stringify({ email: 'nobody@test.com', password: 'WrongPass1' }),
    });
    const body = await r.json().catch(() => ({}));
    console.log(`API (es) login error message: ${body.message}`);
    if (/Email or password/i.test(body.message || '')) failures.push(`API message not translated to Spanish: ${body.message}`);
  }

  console.log(`\nChecked ${pages} page renders.`);
  for (const lang of ['en', 'es']) {
    const map = leftovers[lang];
    console.log(`\n===== ${lang === 'en' ? 'Spanish text on English pages' : 'English text on Spanish pages'}: ${map.size} =====`);
    for (const [k, where] of [...map.entries()].sort()) console.log(`${k}\t${where}`);
  }
  console.log(`\n===== Same text on Spanish and English pages (content or missed UI): ${unchanged.size} =====`);
  for (const [k, where] of [...unchanged.entries()].sort()) console.log(`${k}\t${where}`);
  console.log(`\n===== Failures: ${failures.length} =====`);
  failures.forEach((f) => console.log(f));
  process.exit(failures.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
