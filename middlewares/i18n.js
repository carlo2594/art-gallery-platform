// middlewares/i18n.js
// Chooses the visitor's language and translates what we send back.
//   ?lang=es|en  switches language (saved in a cookie for a year)
//   cookie 'lang' remembers the choice
//   otherwise the browser's Accept-Language decides (Spanish if unsure)
const { SUPPORTED, pickLang, t, translateHtml, translateJson } = require('@utils/i18n');

const ONE_YEAR = 365 * 24 * 60 * 60 * 1000;

function urlWithLang(req, lang) {
  const [pathname, search = ''] = req.originalUrl.split('?');
  const params = new URLSearchParams(search);
  params.set('lang', lang);
  return `${pathname}?${params.toString()}`;
}

function urlWithoutLang(req) {
  const [pathname, search = ''] = req.originalUrl.split('?');
  const params = new URLSearchParams(search);
  params.delete('lang');
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

module.exports = function i18n(req, res, next) {
  const { lang, fromQuery } = pickLang(req);
  req.lang = lang;

  if (fromQuery) {
    res.cookie('lang', lang, {
      maxAge: ONE_YEAR,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      httpOnly: false,
    });
    // Drop ?lang= from page URLs so each page keeps one address.
    if (req.method === 'GET' && !req.originalUrl.startsWith('/api/') && req.accepts('html')) {
      return res.redirect(302, urlWithoutLang(req));
    }
  }

  res.set('Content-Language', lang);
  res.vary('Cookie');
  res.vary('Accept-Language');

  res.locals.lang = lang;
  res.locals.dateLocale = lang === 'en' ? 'en-US' : 'es-ES';
  res.locals.t = (s) => t(s, lang);
  res.locals.langUrls = Object.fromEntries(SUPPORTED.map((l) => [l, urlWithLang(req, l)]));

  const render = res.render.bind(res);
  res.render = function i18nRender(view, options, callback) {
    if (typeof options === 'function') { callback = options; options = {}; }
    render(view, options, (err, html) => {
      if (err) return callback ? callback(err) : req.next(err);
      const out = translateHtml(html, lang);
      if (callback) return callback(null, out);
      return res.send(out);
    });
  };

  const json = res.json.bind(res);
  res.json = (body) => json(translateJson(body, lang));

  return next();
};
