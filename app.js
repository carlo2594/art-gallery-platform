// app.js
const express       = require('express');
const path          = require('path');
const helmet        = require('helmet');
const compression   = require('compression');
const cookieParser  = require('cookie-parser');
const attachUserToViews = require('./middlewares/attachUserToViews');
const i18n          = require('./middlewares/i18n');
const { RAW: I18N_DICTS, SUPPORTED: I18N_LANGS } = require('./utils/i18n');
const morgan        = require('morgan');

const sanitize            = require('@middlewares/sanitize');
const ensureDbReady       = require('@middlewares/ensureDbReady'); // ⬅️ nuevo middleware
const globalErrorHandler  = require('@controllers/errorController');

const app = express();

// Render runs behind a proxy: trust it so req.ip and rate limiting see the real client IP
app.set('trust proxy', 1);

/* --------------------- Middlewares globales --------------------- */

// Habilitar cache de vistas en producción
if ((process.env.NODE_ENV || '').toLowerCase() === 'production') {
  try { app.set('view cache', true); } catch (_) {}
}

// Logging en desarrollo
if (process.env.NODE_ENV === 'development') {
  app.use(morgan('dev'));
}

// Seguridad HTTP + Content-Security-Policy
// CSP_REPORT_ONLY=true -> el navegador solo reporta (no bloquea); útil para probar cambios.
const CDN = ['https://cdn.jsdelivr.net', 'https://unpkg.com', 'https://cdnjs.cloudflare.com'];
app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      reportOnly: process.env.CSP_REPORT_ONLY === 'true',
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'", ...CDN, 'https://challenges.cloudflare.com'],
        scriptSrcAttr: ["'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', ...CDN],
        fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com', ...CDN],
        imgSrc: ["'self'", 'data:', 'blob:', 'https://res.cloudinary.com'],
        connectSrc: ["'self'", 'https://challenges.cloudflare.com', ...CDN],
        frameSrc: ['https://challenges.cloudflare.com'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'self'"]
      }
    },
    crossOriginResourcePolicy: { policy: 'cross-origin' }
  })
);
// Compresión HTTP para respuestas más ligeras
app.use(compression());
app.use(cookieParser());
// Idioma (es/en): elige el idioma y traduce páginas y mensajes de la API
app.use(i18n);

// Diccionario para el navegador (traduce el texto que agregan los scripts)
const I18N_VERSION = require('crypto').createHash('sha1').update(JSON.stringify(I18N_DICTS)).digest('hex').slice(0, 10);
// Versión de los archivos CSS/JS: cambia en cada deploy para que el navegador
// (y cualquier caché intermedio) descargue siempre la versión nueva.
const ASSET_VERSION = (process.env.RENDER_GIT_COMMIT || '').slice(0, 8) || Date.now().toString(36);
app.use((req, res, next) => { res.locals.i18nVersion = I18N_VERSION; res.locals.assetVersion = ASSET_VERSION; next(); });
app.get('/i18n/:lang.json', (req, res) => {
  const lang = String(req.params.lang || '').toLowerCase();
  if (!I18N_LANGS.includes(lang)) return res.status(404).end();
  res.set('Cache-Control', 'public, max-age=31536000, immutable');
  res.type('application/json').send(JSON.stringify(I18N_DICTS[lang] || {}));
});

app.use(attachUserToViews);
// Parsers: must run BEFORE sanitize so the request body actually gets cleaned
app.use(express.json({ limit: '10kb' }));
app.use(express.urlencoded({ extended: true, limit: '10kb' })); // necesario para procesar formularios HTML
app.use(sanitize);

// Meta/URL helpers disponibles en todas las vistas
app.use((req, res, next) => {
  try {
    const envUrl = process.env.FRONTEND_URL;
    const hostUrl = `${req.protocol}://${req.get('host')}`;
    res.locals.siteUrlPrefix = (envUrl && /^https?:\/\//i.test(envUrl)) ? envUrl : hostUrl;
    res.locals.turnstileSiteKey = process.env.TURNSTILE_SITE_KEY || '';
  } catch (_) {
    // noop
  }
  next();
});

// ⛔️ Bloquear peticiones hasta que la BD esté conectada
app.use(ensureDbReady);

// Vistas
app.set('view engine', 'pug');
app.set('views', path.join(__dirname, 'views'));
app.locals.basedir = path.join(__dirname, 'views'); // ← añadimos esto
// Helpers de fechas/estado de exposiciones disponibles en todas las vistas
app.locals.exhibitionDates = require('./utils/exhibitionDates');


// Archivos estáticos (forzar charset UTF-8 en JS/CSS)
const setUtf8Headers = (res, filePath) => {
  try {
    if (filePath.endsWith('.js')) res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    else if (filePath.endsWith('.css')) res.setHeader('Content-Type', 'text/css; charset=utf-8');
    // Cache estático razonable para activos comunes
    if (/\.(?:js|css|png|jpg|jpeg|gif|svg|webp|ico|woff2?)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=604800'); // 7 días
    }
  } catch (_) {}
};
app.use(express.static(path.join(__dirname, 'public'), { setHeaders: setUtf8Headers, maxAge: '7d' }));
// Servir Bootstrap desde node_modules para CSS/JS locales
app.use('/bootstrap', express.static(path.join(__dirname, 'node_modules', 'bootstrap', 'dist'), { setHeaders: setUtf8Headers, maxAge: '7d' }));

// admin.js estático concatenado en /public/js/admin.js


/* ----------------------- Rutas principales ---------------------- */
require('./routes')(app);

/* -------------------- Manejo global de errores ------------------ */
app.use(globalErrorHandler);

module.exports = app;
