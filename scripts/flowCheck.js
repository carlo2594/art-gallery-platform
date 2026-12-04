// scripts/flowCheck.js
// Prueba de punta a punta de los flujos de artista contra un servidor con la
// base de datos de prueba (scripts/seedTestData.js): activar perfil de artista,
// crear y publicar obras con los límites del plan, postular a Selección Ox,
// curaduría y moderación del admin, y cambio de plan.
// Usado por .github/workflows/i18n-check.yml. Sale con código 1 si algo falla.
// Uso: node scripts/flowCheck.js http://localhost:3000
/* eslint-disable no-console */
const BASE = process.argv[2] || 'http://localhost:3000';
const PASSWORD = 'SeedPass1';
const IMG = 'https://res.cloudinary.com/demo/image/upload/sample.jpg';

let failures = 0;
let passes = 0;

function check(name, ok, detail) {
  if (ok) {
    passes++;
    console.log(`  ok   ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` -> ${detail}` : ''}`);
  }
}

async function login(email) {
  const r = await fetch(`${BASE}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
    redirect: 'manual',
  });
  const set = r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get('set-cookie')];
  const jwt = (set || []).map((c) => (c || '').split(';')[0]).find((c) => c.startsWith('jwt='));
  if (!jwt) throw new Error(`login failed for ${email}: ${r.status} ${await r.text()}`);
  return jwt;
}

async function api(method, path, cookie, body) {
  const headers = { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' };
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(BASE + path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  let json = null;
  try { json = await r.json(); } catch (_) {}
  return { status: r.status, json, code: json && json.error && json.error.code, data: json && json.data };
}

async function page(path, cookie) {
  const r = await fetch(BASE + path, {
    headers: { Accept: 'text/html', Cookie: [cookie, 'lang=es'].filter(Boolean).join('; ') },
    redirect: 'manual',
  });
  return { status: r.status, location: r.headers.get('location') || '', html: r.status === 200 ? await r.text() : '' };
}

function artworkBody(title, extra = {}) {
  return { title, technique: 'óleo', width_cm: 40, height_cm: 50, images: [IMG], ...extra };
}

async function create(cookie, title, extra) {
  const res = await api('POST', '/api/v1/artworks', cookie, artworkBody(title, extra));
  return res;
}

async function main() {
  console.log(`[flowCheck] ${BASE}`);

  // ---------- 1. Activar perfil de artista (sin solicitud) ----------
  console.log('\n1. Activar perfil de artista');
  const user = await login('collector1@test.com');
  const before = await page('/become-artist', user);
  check('un coleccionista ve "Vender mi arte"', before.status === 200, `status ${before.status}`);
  const become = await api('POST', '/api/v1/users/me/become-artist', user);
  check('activar perfil de artista responde 200', become.status === 200, `status ${become.status}`);
  check('el usuario ahora tiene rol artista', become.data && (become.data.roles || []).includes('artist'));
  const after = await page('/become-artist', user);
  check('un artista es enviado a su panel', after.status === 302 && after.location.includes('/artists/panel'), `${after.status} ${after.location}`);
  const panel = await page('/artists/panel', user);
  check('el panel del artista carga', panel.status === 200, `status ${panel.status}`);

  // Los datos de prueba pueden asignarle obras a este usuario: mandarlas a la
  // papelera para que la prueba de límites empiece desde cero.
  for (const st of ['published', 'unpublished']) {
    const existing = await api('GET', `/api/v1/artworks/status/${st}`, user);
    for (const a of existing.data || []) await api('PATCH', `/api/v1/artworks/${a._id}/trash`, user);
  }
  const leftover = await api('GET', '/api/v1/artworks/status/published', user);
  check('el artista empieza sin obras publicadas', (leftover.data || []).length === 0, `${(leftover.data || []).length}`);

  const me = await api('GET', '/api/v1/users/me', user);
  const artistName = (me.data && me.data.name) || '';

  // ---------- 2. Límites del plan Gratis ----------
  console.log('\n2. Límites del plan Gratis (5 publicadas, 3 sin publicar, 1 foto)');
  const twoPhotos = await create(user, 'Dos fotos', { images: [IMG, IMG + '?v=2'] });
  check('Gratis no permite 2 fotos por obra', twoPhotos.status === 403 && twoPhotos.code === 'PLAN_LIMIT_IMAGES', `${twoPhotos.status} ${twoPhotos.code}`);

  const ids = {};
  for (const t of ['A', 'B', 'C']) {
    const r = await create(user, `Prueba ${t}`);
    ids[t] = r.data && r.data._id;
    check(`crear obra ${t} (queda sin publicar)`, r.status === 201 && r.data.status === 'unpublished', `${r.status} ${r.data && r.data.status}`);
  }
  const fourth = await create(user, 'Prueba D');
  check('la 4.ª obra sin publicar se bloquea', fourth.status === 403 && fourth.code === 'PLAN_LIMIT_UNPUBLISHED', `${fourth.status} ${fourth.code}`);

  for (const t of ['A', 'B', 'C']) {
    const r = await api('PATCH', `/api/v1/artworks/${ids[t]}/publish`, user);
    check(`publicar obra ${t}`, r.status === 200 && r.data.status === 'published', `${r.status} ${r.code || ''}`);
  }
  for (const t of ['D', 'E', 'F']) {
    const r = await create(user, `Prueba ${t}`);
    ids[t] = r.data && r.data._id;
    check(`crear obra ${t}`, r.status === 201, `status ${r.status}`);
  }
  for (const t of ['D', 'E']) {
    const r = await api('PATCH', `/api/v1/artworks/${ids[t]}/publish`, user);
    check(`publicar obra ${t}`, r.status === 200, `${r.status} ${r.code || ''}`);
  }
  const sixth = await api('PATCH', `/api/v1/artworks/${ids.F}/publish`, user);
  check('la 6.ª obra publicada se bloquea', sixth.status === 403 && sixth.code === 'PLAN_LIMIT_PUBLISHED', `${sixth.status} ${sixth.code}`);

  const noTech = await create(user, 'Sin técnica', { technique: '' });
  ids.G = noTech.data && noTech.data._id;
  const pubNoTech = await api('PATCH', `/api/v1/artworks/${ids.G}/publish`, user);
  check('no se publica sin técnica', pubNoTech.status === 400 && pubNoTech.code === 'MISSING_FIELDS', `${pubNoTech.status} ${pubNoTech.code}`);

  // ---------- 3. Visibilidad pública ----------
  console.log('\n3. Visibilidad pública');
  const pubA = await api('GET', `/api/v1/artworks/${ids.A}`);
  check('una obra publicada es pública', pubA.status === 200, `status ${pubA.status}`);
  const pubF = await api('GET', `/api/v1/artworks/${ids.F}`);
  check('una obra sin publicar no es pública', pubF.status === 404, `status ${pubF.status}`);
  const mine = await api('GET', '/api/v1/artworks/status/unpublished', user);
  check('el artista ve sus obras sin publicar', mine.status === 200 && Array.isArray(mine.data) && mine.data.length === 2, `${mine.status} ${mine.data && mine.data.length}`);

  const dirBefore = await page(`/artists?q=${encodeURIComponent(artistName)}`);
  check('con obras publicadas pero sin aprobar, el artista no sale en /artists', dirBefore.status === 200 && !dirBefore.html.includes(`ox-artist__name" translate="no">${artistName}<`), `status ${dirBefore.status}`);

  // ---------- 4. Selección Ox ----------
  console.log('\n4. Postulaciones a Selección Ox');
  const reqA = await api('PATCH', `/api/v1/artworks/${ids.A}/curation-request`, user);
  check('postular obra A', reqA.status === 200 && reqA.data.curationRequest && reqA.data.curationRequest.status === 'pending', `${reqA.status} ${reqA.code || ''}`);
  const reqB = await api('PATCH', `/api/v1/artworks/${ids.B}/curation-request`, user);
  check('Gratis: la 2.ª postulación del mes se bloquea', reqB.status === 403 && reqB.code === 'PLAN_LIMIT_CURATION', `${reqB.status} ${reqB.code}`);
  const reqF = await api('PATCH', `/api/v1/artworks/${ids.F}/curation-request`, user);
  check('no se postula una obra sin publicar', reqF.status === 400, `status ${reqF.status}`);

  const other = await login('artista1@test.com');
  const steal = await api('PATCH', `/api/v1/artworks/${ids.A}/unpublish`, other);
  check('otro artista no puede tocar la obra', steal.status === 403, `status ${steal.status}`);
  const notAdmin = await api('PATCH', `/api/v1/artworks/${ids.A}/curate`, other);
  check('un artista no puede curar', notAdmin.status === 403, `status ${notAdmin.status}`);

  // ---------- 5. Admin: curaduría, moderación y planes ----------
  console.log('\n5. Admin');
  const admin = await login('admin@test.com');
  const queue = await page('/admin/artworks?curation=pending', admin);
  check('la cola de postulaciones muestra la obra A', queue.status === 200 && queue.html.includes('Prueba A'), `status ${queue.status}`);
  const curate = await api('PATCH', `/api/v1/artworks/${ids.A}/curate`, admin);
  check('aceptar A en Selección Ox', curate.status === 200 && curate.data.curated === true, `${curate.status}`);
  const dirAfter = await page(`/artists?q=${encodeURIComponent(artistName)}`);
  check('con 1 obra aprobada, el artista sale en /artists', dirAfter.status === 200 && dirAfter.html.includes(`ox-artist__name" translate="no">${artistName}<`), `status ${dirAfter.status}`);
  const curatedList = await api('GET', '/api/v1/artworks?curated=1');
  const curatedIds = ((curatedList.data) || []).map((a) => String(a._id));
  check('A aparece en el listado de Selección Ox', curatedIds.includes(String(ids.A)));

  const hide = await api('PATCH', `/api/v1/artworks/${ids.B}/hide`, admin, { note: 'Prueba de moderación' });
  check('ocultar obra B', hide.status === 200 && hide.data.hiddenByAdmin === true, `${hide.status}`);
  const pubB = await api('GET', `/api/v1/artworks/${ids.B}`);
  check('una obra oculta no es pública', pubB.status === 404, `status ${pubB.status}`);
  const unhide = await api('PATCH', `/api/v1/artworks/${ids.B}/unhide`, admin);
  const pubB2 = await api('GET', `/api/v1/artworks/${ids.B}`);
  check('mostrar de nuevo la obra B', unhide.status === 200 && pubB2.status === 200, `${unhide.status} ${pubB2.status}`);

  const adminPub = await api('PATCH', `/api/v1/artworks/${ids.F}/publish`, admin);
  check('el admin puede publicar aunque el artista esté en el límite', adminPub.status === 200, `${adminPub.status} ${adminPub.code || ''}`);

  const artistId = become.data && become.data._id;
  const badPlan = await api('PATCH', `/api/v1/users/${artistId}/plan`, admin, { plan: 'gold' });
  check('un plan inválido se rechaza', badPlan.status === 400, `status ${badPlan.status}`);
  const setPro = await api('PATCH', `/api/v1/users/${artistId}/plan`, admin, { plan: 'pro' });
  check('cambiar el plan a Pro', setPro.status === 200 && setPro.data.plan === 'pro', `${setPro.status}`);
  const reqB2 = await api('PATCH', `/api/v1/artworks/${ids.B}/curation-request`, user);
  check('con Pro sí puede postular otra obra', reqB2.status === 200, `${reqB2.status} ${reqB2.code || ''}`);
  const decline = await api('PATCH', `/api/v1/artworks/${ids.B}/curation-decline`, admin, { note: 'Gracias, esta vez no.' });
  check('rechazar la postulación de B', decline.status === 200 && decline.data.curationRequest.status === 'declined', `${decline.status}`);
  const reqB3 = await api('PATCH', `/api/v1/artworks/${ids.B}/curation-request`, user);
  check('no se repostula la misma obra en el mes', reqB3.status === 400, `status ${reqB3.status}`);

  // ---------- 6. Despublicar ----------
  console.log('\n6. Despublicar');
  const unpub = await api('PATCH', `/api/v1/artworks/${ids.A}/unpublish`, user);
  check('despublicar A la saca de Selección Ox', unpub.status === 200 && unpub.data.status === 'unpublished' && unpub.data.curated === false, `${unpub.status}`);

  console.log(`\n[flowCheck] ${passes} ok, ${failures} fallas`);
  process.exit(failures ? 1 : 0);
}

main().catch((err) => {
  console.error('[flowCheck] Error:', err);
  process.exit(1);
});
