const catchAsync = require('@utils/catchAsync');
const crypto = require('crypto');
const PasswordResetToken = require('@models/passwordResetTokenModel');
const Artwork = require('@models/artworkModel');
const User = require('@models/userModel');
const Exhibition = require('@models/exhibitionModel');
const Favorite = require('@models/favoriteModel');
const { hasRole } = require('@utils/roleUtils');
const { getSafeInternalPath } = require('@utils/http');
const { consumeContactFormCookie } = require('@utils/contactForm');

// Utilities optimizadas
const { viewsCache } = require('@utils/cache');
const { getAllTechniques, getGlobalPriceBounds, getArtistTechniques, getArtistPriceBounds } = require('@utils/aggregationHelpers');
const { findArtistByIdOrSlug, getRelatedArtworks, buildArtistStats } = require('@utils/artistHelpers');
const { findArtworkByIdOrSlug, getPopularArtworks } = require('@utils/artworkHelpers');

// Vista de todos los artistas
exports.getArtistsView = catchAsync(async (req, res) => {
  const q = req.query;
  const search = (q.q || '').trim();
  const { getSort } = require('@utils/sortUtils');
  const { getArtistsWithArtworksAndCount } = require('@utils/artistsWithArtworks');
  
  // Normaliza el sort para artistas
  let artistSortParam = q.sort;
  if (!artistSortParam || (artistSortParam !== 'name_asc' && artistSortParam !== 'name_desc' && artistSortParam !== 'recent' && artistSortParam !== 'oldest')) {
    artistSortParam = 'name_asc';
  }
  const artistSort = getSort(artistSortParam, 'artist');
  
  // Paginación: usa artistPage para SSR paginator
  const artistPage = Number(req.query.artistPage) || 1;
  const perPage = 15;
  const skip = (artistPage - 1) * perPage;

  // Usar utility para obtener artistas con obras aprobadas
  const { artists, total: totalArtists } = await getArtistsWithArtworksAndCount(
    User, 
    search, 
    artistSort, 
    skip, 
    perPage
  );
  
  const totalPages = Math.max(1, Math.ceil(totalArtists / perPage));
  
  res.status(200).render('public/artists/index', {
    title: 'Artistas',
    artists,
    totalArtists,
    page: artistPage,
    perPage,
    totalPages,
    q
  });
});


// /search?q=texto y filtros
const { buildArtworkFilter, getArtworkSort } = require('@utils/artworkSearch');
const { getPaginationParams } = require('@utils/pagination');
const { getPriceRanges } = require('@utils/priceUtils');

exports.getSearchResults = catchAsync(async (req, res) => {
  const q = req.query;
  const search = (q.q || '').trim();

  // 1. Construcción de filtro y sort
  const artworkFilter = buildArtworkFilter(q);
  const sort = getArtworkSort(q.sort);

  // --- PAGINATION LOGIC ---
  const { page, perPage, skip } = getPaginationParams(req.query, 15, 100);

  // Consultas paralelas (sin ratings)
  const [
    totalArtworks,
    artworksRaw,
    techniquesAgg,
    boundsAgg
  ] = await Promise.all([
    Artwork.countDocuments(artworkFilter),
    Artwork.find(artworkFilter)
      .select('title slug imageUrl imagePublicId imageWidth_px imageHeight_px technique width_cm height_cm size completedAt views favoritesCount artist availability price_cents')
      .populate({ path: 'artist', select: 'name' })
      .sort(sort)
      .skip(skip)
      .limit(perPage)
      .lean(),
    Artwork.aggregate([
      { $match: { status: 'published', hiddenByAdmin: false, deletedAt: null, availability: { $in: ['for_sale', 'reserved'] } } },
      { $group: { _id: '$technique', technique: { $first: '$technique' } } },
      { $project: { _id: 0, technique: 1 } },
      { $sort: { technique: 1 } }
    ]).hint({ status: 1, deletedAt: 1, technique: 1 }),
    Artwork.aggregate([
      { $match: { status: 'published', hiddenByAdmin: false, deletedAt: null, availability: { $in: ['for_sale', 'reserved'] } } },
      { $group: { _id: null, minPriceCents: { $min: '$price_cents' }, maxPriceCents: { $max: '$price_cents' } } },
      { $project: { _id: 0, minPriceCents: 1, maxPriceCents: 1 } }
    ]).hint({ status: 1, deletedAt: 1, createdAt: -1 })
  ]);

  // Construir media para artworks en resultados de búsqueda
  const { buildPublicSrcSet } = require('@utils/media');
  const artworks = artworksRaw.map(a => {
    try {
      if (a.imagePublicId) {
        a._media = buildPublicSrcSet(a.imagePublicId, {
          widths: [400,800,1200],
          sizes: '(max-width: 768px) 90vw, (max-width: 1200px) 45vw, 33vw',
          type: 'upload'
        });
      } else if (a.imageUrl) {
        a._media = buildPublicSrcSet(a.imageUrl, {
          widths: [400,800,1200],
          sizes: '(max-width: 768px) 90vw, (max-width: 1200px) 45vw, 33vw',
          type: 'fetch'
        });
      }
    } catch (_) {}
    return a;
  });

  const totalPages = Math.max(1, Math.ceil(totalArtworks / perPage));
  const techniques = techniquesAgg.map(m => m.technique).filter(Boolean);
  const bounds = boundsAgg[0] || { minPriceCents: null, maxPriceCents: null };
  const { appliedPrice, priceBounds } = getPriceRanges(q, bounds);

  // --- ARTISTAS: Filtros, paginación y orden ---
  const { getSort } = require('@utils/sortUtils');
  const { getArtistsWithArtworksAndCount } = require('@utils/artistsWithArtworks');
  
  // Normaliza el sort para artistas (evita errores por casing o valores vacíos)
  let artistSortParam = q.sort;
  if (!artistSortParam || (artistSortParam !== 'name_asc' && artistSortParam !== 'name_desc' && artistSortParam !== 'recent' && artistSortParam !== 'oldest')) {
    artistSortParam = 'name_asc';
  }
  const artistSort = getSort(artistSortParam, 'artist');

  // Paginación
  const { page: artistPage, perPage: artistPerPage, skip: artistSkip } = getPaginationParams({
    page: q.artistPage || q.page,
    perPage: q.artistPerPage || 15
  }, 15, 100);

  // Usar utility para obtener artistas con obras aprobadas
  const { artists: matchingArtists, total: totalArtists } = await getArtistsWithArtworksAndCount(
    User, 
    search, 
    artistSort, 
    artistSkip, 
    artistPerPage
  );

  const artistTotalPages = Math.max(1, Math.ceil(totalArtists / artistPerPage));

  // --- Filtros y orden para exposiciones ---
  const { buildExhibitionFilter, getExhibitionSort, getExhibitionDateBounds } = require('@utils/exhibitionSearch');
  const exhibitionFilter = buildExhibitionFilter(q, search);
  // Solo exposiciones publicadas y no eliminadas en resultados de búsqueda
  exhibitionFilter.status = 'published';
  exhibitionFilter.deletedAt = null;
  const exhibitionSort = getExhibitionSort(q.sort);
  
  // Paginación para exposiciones
  const { page: exhibitionPage, perPage: exhibitionPerPage, skip: exhibitionSkip } = getPaginationParams({
    page: q.exhibitionPage || q.page,
    perPage: q.exhibitionPerPage || 10
  }, 10, 50);

  // Bounds de fechas disponibles (basado en filtros base, sin rango aplicado)
  const baseExhFilterForBounds = buildExhibitionFilter({ ex_type: q.ex_type || q.type }, search);
  baseExhFilterForBounds.status = 'published';
  baseExhFilterForBounds.deletedAt = null;
  const exhibitionDateBounds = await getExhibitionDateBounds(Exhibition, baseExhFilterForBounds);

  const totalExhibitions = await Exhibition.countDocuments(exhibitionFilter);
  const exhibitions = await Exhibition.find(exhibitionFilter)
    .sort(exhibitionSort)
    .skip(exhibitionSkip)
    .limit(exhibitionPerPage);
  const exhibitionTotalPages = Math.max(1, Math.ceil(totalExhibitions / exhibitionPerPage));

  res.status(200).render('public/search/index', {
    title: search ? `Buscar: ${search}` : 'Buscar',
    artworks,
    artists: matchingArtists,
    exhibitions,
    totalArtworks,
    totalArtists,
    totalExhibitions,
    artistPage,
    exhibitionPage,
    exhibitionTotalPages,
    artistTotalPages,
    search,
    q,
    priceBounds,
    appliedPrice,
    techniques,
    page,
    perPage,
    totalPages,
    skip,
    exhibitionDateBounds
  });
});

// Vista de exposiciones públicas (listado con filtros y paginación)
exports.getExhibitionsView = catchAsync(async (req, res) => {
  const q = req.query;
  const search = (q.q || '').trim();

  // Utils específicos de exposiciones
  const { buildExhibitionFilter, getExhibitionSort, getExhibitionDateBounds } = require('@utils/exhibitionSearch');
  const { getPaginationParams } = require('@utils/pagination');

  // Filtro y orden (solo publicadas)
  const exhibitionFilter = buildExhibitionFilter(q, search);
  exhibitionFilter.status = 'published';
  exhibitionFilter.deletedAt = null;
  const exhibitionSort = getExhibitionSort(q.sort);

  // Paginación (usa exhibitionPage para coherencia con parciales)
  const { page: exhibitionPage, perPage: exhibitionPerPage, skip: exhibitionSkip } = getPaginationParams({
    page: q.exhibitionPage || q.page,
    perPage: q.exhibitionPerPage || 10
  }, 10, 50);

  // Bounds de fechas disponibles (basado en filtros base, sin rango aplicado)
  const baseExhFilterForBounds = buildExhibitionFilter({ type: q.type }, search);
  baseExhFilterForBounds.status = 'published';
  baseExhFilterForBounds.deletedAt = null;
  const exhibitionDateBounds = await getExhibitionDateBounds(Exhibition, baseExhFilterForBounds);

  // Consulta principal
  const totalExhibitions = await Exhibition.countDocuments(exhibitionFilter);
  const exhibitions = await Exhibition.find(exhibitionFilter)
    .sort(exhibitionSort)
    .skip(exhibitionSkip)
    .limit(exhibitionPerPage);
  const exhibitionTotalPages = Math.max(1, Math.ceil(totalExhibitions / exhibitionPerPage));

  res.status(200).render('public/exhibitions/index', {
    title: 'Exposiciones · Galería del Ox',
    exhibitions,
    totalExhibitions,
    exhibitionPage,
    exhibitionTotalPages,
    q,
    search,
    exhibitionDateBounds
  });
});

// Página de inicio
exports.getHome = catchAsync(async (req, res) => {
  // Intentar mostrar obras de la exposición más reciente publicada
  // y listar las 3 exposiciones más recientes en la home
  let artworks = [];
  let latestExhibition = null;
  let latestExhibitions = [];

  try {
    latestExhibition = await viewsCache.getOrCompute('home-latest-exhibition', async () => {
      return Exhibition.findOne({ status: 'published', deletedAt: null })
        .sort({ startDate: -1, endDate: -1, createdAt: -1 })
        .select('title slug startDate endDate coverImage')
        .lean();
    }, 60 * 1000);

    if (latestExhibition) {
      artworks = await Artwork.find({
        exhibitions: latestExhibition._id,
        status: 'published', hiddenByAdmin: false,
        deletedAt: null
      })
        .select('title slug imageUrl imagePublicId imageWidth_px imageHeight_px technique width_cm height_cm artist availability price_cents')
        .sort({ createdAt: -1 })
        .limit(18)
        .populate({ path: 'artist', select: 'name role roles' })
        .lean();
      // Solo obras de artistas (con artista asignado y rol de artista)
      artworks = artworks.filter(a => a.artist && a.artist.name &&
        (a.artist.role === 'artist' || (Array.isArray(a.artist.roles) && a.artist.roles.includes('artist'))));
      const { buildPublicSrcSet } = require('@utils/media');
      artworks = artworks.map(a => {
        try {
          if (a.imagePublicId) {
            a._media = buildPublicSrcSet(a.imagePublicId, { widths: [400,800,1200], sizes: '(max-width: 768px) 90vw, (max-width: 1200px) 45vw, 33vw', type: 'upload' });
          } else if (a.imageUrl) {
            a._media = buildPublicSrcSet(a.imageUrl, { widths: [400,800,1200], sizes: '(max-width: 768px) 90vw, (max-width: 1200px) 45vw, 33vw', type: 'fetch' });
          }
        } catch(_) {}
        return a;
      });
    }
    // También: obtener las 3 exposiciones más recientes publicadas
    latestExhibitions = await viewsCache.getOrCompute('home-latest-exhibitions-3', async () => {
      return Exhibition.find({ status: 'published', deletedAt: null })
        .sort({ startDate: -1, endDate: -1, createdAt: -1 })
        .limit(3)
        .select('title slug description location startDate endDate coverImage')
        .lean();
    }, 60 * 1000);
  } catch (e) {
    // fallback silencioso a recientes
  }

  const artworksFromExhibition = Boolean(latestExhibition && artworks && artworks.length);
  if (!artworks || artworks.length === 0) {
    // Sin exposición reciente: Selección Ox; si aún no hay obras curadas,
    // las más recientes publicadas para que la portada nunca quede vacía.
    const { getCuratedArtworks, getRecentArtworks } = require('@utils/artworkHelpers');
    artworks = await getCuratedArtworks(Artwork, 18);
    if (!artworks.length) artworks = await getRecentArtworks(Artwork, 18);
  }

  // Franja "Para ti" (solo con sesión). Si falla, la home se muestra igual.
  let personal = null;
  const currentUser = res.locals && res.locals.currentUser;
  if (currentUser) {
    try {
      const { buildPersonalFeed } = require('@utils/personalFeed');
      personal = await buildPersonalFeed(currentUser);
    } catch (e) {
      try { console.warn('[home] personal feed failed:', e.message); } catch (_) {}
    }
  }

  res.status(200).render('public/home/index', {
    title: 'Inicio · Galería del Ox',
    personal,
    artworks,
    artworksFromExhibition,
    latestExhibition,
    latestExhibitions
  });
});



// Vista: Editar cuenta (perfil del usuario)
exports.getMyAccount = (req, res) => {
  return res.status(200).render('public/account/index', {
    title: 'Editar cuenta'
  });
};

// -------------------- Home Personalizada --------------------
// -------------------- Actividad del usuario --------------------
exports.getActivity = catchAsync(async (req, res) => {
  const currentUser = res.locals && res.locals.currentUser;
  if (!currentUser) {
    const returnTo = encodeURIComponent(req.originalUrl || '/activity');
    return res.redirect(`/login?returnTo=${returnTo}`);
  }

  const uid = currentUser.id || currentUser._id;
  const ArtworkView = require('@models/artworkViewModel');
  const Follow = require('@models/followModel');

  // 1) Obras vistas recientemente (según ArtworkView)
  let recentViewedArtworks = [];
  let recentViews = [];
  try {
    recentViews = await ArtworkView.find({ user: uid })
      .sort({ createdAt: -1 })
      .limit(50)
      .populate({
        path: 'artwork',
        select: 'title slug imageUrl imagePublicId imageWidth_px imageHeight_px technique width_cm height_cm size completedAt views favoritesCount artist availability price_cents exhibitions',
        populate: { path: 'artist', select: 'name' }
      })
      .lean();

    const seen = new Set();
    for (const v of recentViews) {
      const a = v && v.artwork;
      if (!a) continue;
      const key = String(a._id || '');
      if (seen.has(key)) continue;
      seen.add(key);
      recentViewedArtworks.push(a);
    }
  } catch (_) {}

  // 2) Obras con like
  let likedArtworks = [];
  try {
    const likes = await Favorite.find({ user: uid })
      .sort({ createdAt: -1 })
      .limit(50)
      .populate({
        path: 'artwork',
        select: 'title slug imageUrl imagePublicId imageWidth_px imageHeight_px technique width_cm height_cm size completedAt views favoritesCount artist availability price_cents status hiddenByAdmin deletedAt',
        populate: { path: 'artist', select: 'name' }
      })
      .lean();
    likedArtworks = likes
      .map(l => l && l.artwork)
      .filter(a => a && a.status === 'published' && !a.hiddenByAdmin && a.deletedAt == null);
  } catch (_) {}

  // 3) Artistas seguidos
  let followedArtists = [];
  try {
    const follows = await Follow.find({ follower: uid })
      .sort({ createdAt: -1 })
      .limit(48)
      .populate({ path: 'artist', select: 'name slug profileImage followersCount' })
      .lean();
    followedArtists = follows.map(f => f && f.artist).filter(Boolean);
  } catch (_) {}

  // 4) Exposiciones relacionadas a tus obras vistas recientemente
  let recentExhibitions = [];
  try {
    const exIds = [];
    const exSet = new Set();
    for (const v of recentViews) {
      const a = v && v.artwork;
      if (!a || !Array.isArray(a.exhibitions)) continue;
      for (const exId of a.exhibitions) {
        const idStr = String(exId);
        if (!exSet.has(idStr)) {
          exSet.add(idStr);
          exIds.push(idStr);
        }
      }
    }
    if (exIds.length) {
      const exDocs = await Exhibition.find({ _id: { $in: exIds }, status: 'published', deletedAt: null })
        .select('title slug description startDate endDate coverImage location')
        .lean();
      const map = new Map(exDocs.map(e => [String(e._id), e]));
      recentExhibitions = exIds.map(id => map.get(String(id))).filter(Boolean);
    }
  } catch (_) {}

  // Preparar media responsiva para obras
  const { buildPublicSrcSet } = require('@utils/media');
  const mapArtMedia = a => {
    try {
      if (a && a.imagePublicId) {
        a._media = buildPublicSrcSet(a.imagePublicId, { widths: [400,800,1200], sizes: '(max-width: 768px) 90vw, (max-width: 1200px) 45vw, 33vw', type: 'upload' });
      } else if (a && a.imageUrl) {
        a._media = buildPublicSrcSet(a.imageUrl, { widths: [400,800,1200], sizes: '(max-width: 768px) 90vw, (max-width: 1200px) 45vw, 33vw', type: 'fetch' });
      }
    } catch (_) {}
    return a;
  };
  recentViewedArtworks = (recentViewedArtworks || []).map(mapArtMedia);
  likedArtworks = (likedArtworks || []).map(mapArtMedia);

  return res.status(200).render('personal/activity', {
    title: 'Tu actividad · Galería del Ox',
    recentViewedArtworks,
    likedArtworks,
    followedArtists,
    recentExhibitions
  });
});

// Listado completo: Obras (vistas o me gusta)
exports.getActivityWorks = catchAsync(async (req, res) => {
  const currentUser = res.locals && res.locals.currentUser;
  const uid = currentUser && (currentUser.id || currentUser._id);
  const tab = (req.query.tab === 'likes') ? 'likes' : 'views';
  const { page, perPage, skip } = getPaginationParams(req.query, 15, 15);

  const ArtworkView = require('@models/artworkViewModel');
  let artworks = [];

  if (tab === 'likes') {
    const likes = await Favorite.find({ user: uid })
      .sort({ createdAt: -1 })
      .populate({ path: 'artwork', select: 'title slug imageUrl imagePublicId imageWidth_px imageHeight_px technique width_cm height_cm size completedAt views favoritesCount artist availability price_cents status hiddenByAdmin deletedAt', populate: { path: 'artist', select: 'name' } })
      .lean();
    artworks = likes.map(l => l.artwork).filter(a => a && a.status === 'published' && !a.hiddenByAdmin && a.deletedAt == null);
  } else {
    const views = await ArtworkView.find({ user: uid })
      .sort({ createdAt: -1 })
      .populate({ path: 'artwork', select: 'title slug imageUrl imagePublicId imageWidth_px imageHeight_px technique width_cm height_cm size completedAt views favoritesCount artist availability price_cents', populate: { path: 'artist', select: 'name' } })
      .lean();
    const seen = new Set();
    artworks = [];
    for (const v of views) {
      const a = v && v.artwork; if (!a) continue;
      const key = String(a._id || ''); if (seen.has(key)) continue; seen.add(key);
      artworks.push(a);
    }
  }

  const { buildPublicSrcSet } = require('@utils/media');
  artworks = artworks.map(a => {
    try {
      if (a.imagePublicId) a._media = buildPublicSrcSet(a.imagePublicId, { widths: [400,800,1200], sizes: '(max-width: 768px) 90vw, (max-width: 1200px) 45vw, 33vw', type: 'upload' });
      else if (a.imageUrl) a._media = buildPublicSrcSet(a.imageUrl, { widths: [400,800,1200], sizes: '(max-width: 768px) 90vw, (max-width: 1200px) 45vw, 33vw', type: 'fetch' });
    } catch (_) {}
    return a;
  });

  // Paginación en memoria para actividad: 15 por página
  const totalArtworks = artworks.length;
  const totalPages = Math.max(1, Math.ceil(totalArtworks / perPage));
  artworks = artworks.slice(skip, skip + perPage);
  // Exponer variables a la vista (mantener firma de render existente)
  try {
    res.locals.page = page;
    res.locals.perPage = perPage;
    res.locals.totalPages = totalPages;
    res.locals.totalArtworks = totalArtworks;
    // Para el partial de paginación reutilizado
    res.locals.search = '';
    res.locals.q = {};
  } catch (_) {}

  return res.status(200).render('personal/activityWorks', {
    title: `Obras · ${tab === 'likes' ? 'Tus me gusta' : 'Vistas recientemente'} · Galería del Ox`,
    tab,
    artworks
  });
});

// Listado completo: Artistas seguidos
exports.getActivityArtists = catchAsync(async (req, res) => {
  const currentUser = res.locals && res.locals.currentUser;
  const uid = currentUser && (currentUser.id || currentUser._id);
  const Follow = require('@models/followModel');
  const follows = await Follow.find({ follower: uid })
    .sort({ createdAt: -1 })
    .populate({ path: 'artist', select: 'name slug profileImage followersCount' })
    .lean();
  const artists = follows.map(f => f.artist).filter(Boolean);
  return res.status(200).render('personal/activityArtists', {
    title: 'Artistas que sigues · Galería del Ox',
    artists
  });
});

// Listado completo: Exposiciones recientes relacionadas
exports.getActivityExhibitions = catchAsync(async (req, res) => {
  const currentUser = res.locals && res.locals.currentUser;
  const uid = currentUser && (currentUser.id || currentUser._id);
  const ArtworkView = require('@models/artworkViewModel');

  const views = await ArtworkView.find({ user: uid })
    .sort({ createdAt: -1 })
    .populate({ path: 'artwork', select: 'exhibitions' })
    .lean();

  const exSet = new Set();
  const exOrder = [];
  for (const v of views) {
    const a = v && v.artwork; if (!a || !Array.isArray(a.exhibitions)) continue;
    for (const ex of a.exhibitions) {
      const id = String(ex);
      if (!exSet.has(id)) { exSet.add(id); exOrder.push(id); }
    }
  }
  let exhibitions = [];
  if (exOrder.length) {
    const exDocs = await Exhibition.find({ _id: { $in: exOrder }, status: 'published', deletedAt: null })
      .select('title slug description startDate endDate coverImage location')
      .lean();
    const map = new Map(exDocs.map(e => [String(e._id), e]));
    exhibitions = exOrder.map(id => map.get(id)).filter(Boolean);
  }

  return res.status(200).render('personal/activityExhibitions', {
    title: 'Exposiciones vistas recientemente · Galería del Ox',
    exhibitions
  });
});

// Vista para reset password (prevalida el enlace)
exports.getResetPassword = catchAsync(async (req, res) => {
  const { uid, token, type, policyError } = req.query;
  const isNewPassword = type === 'new';

  // Si faltan datos mínimos, muestra la página con error genérico
  if (!uid || !token) {
    return res.render('public/auth/resetPassword', {
      uid,
      token,
      isNewPassword,
      error: 'El enlace no es válido o ya venció. Solicita uno nuevo.',
      linkInvalid: true,
      policyError,
      hideFooter: true
    });
  }

  // Validar token (no usado y no expirado)
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const resetToken = await PasswordResetToken.findOne({
    userId: uid,
    tokenHash,
    expiresAt: { $gt: Date.now() },
    used: false
  });

  if (!resetToken) {
    // Redirige a página dedicada para enlace inválido/expirado/ya usado
    return res.redirect(303, '/reset-link-invalid');
  }

  return res.render('public/auth/resetPassword', {
    uid,
    token,
    isNewPassword,
    policyError,
    hideFooter: true
  });
});

// Página dedicada: enlace de restablecimiento inválido/expirado/ya usado
exports.getResetLinkInvalid = (req, res) => {
  res.status(410).render('public/auth/resetLinkInvalid', {
    title: 'Enlace no válido · Galería del Ox'
  });
};

// Vista para sign in

exports.getSignUp = (req, res) => {
  const safeReturnTo = getSafeInternalPath(req.query.returnTo || req.query.next);
  res.render('public/auth/loginSignUp', {
    title: 'Registrarse · Galería del Ox',
    hideNavbar: true,
    hideFooter: true,
    mode: 'signUp',
    error: req.query.error,
    success: req.query.success,
    returnTo: safeReturnTo
  });
};


// Vista para login
exports.getLogin = (req, res) => {
  const safeReturnTo = getSafeInternalPath(req.query.returnTo || req.query.next);
  res.render('public/auth/loginSignUp', {
    title: 'Iniciar sesión · Galería del Ox',
    hideNavbar: true,
    hideFooter: true,
    mode: 'login',
    error: req.query.error,
    success: req.query.success,
    returnTo: safeReturnTo
  });
};

// Vista para "Olvidé mi contraseña"
exports.getForgotPassword = (req, res) => {
  res.render('public/auth/forgotPassword', {
    title: 'Recuperar contraseña · Galería del Ox',
    hideFooter: true,
    error: req.query.error,
    success: req.query.success
  });
};


// Vista de bienvenida (primera vez): pregunta de intención, elegir obras que
// gustan (favoritos + seguir artistas) o lista para artistas, y tarjeta de miembro.
exports.getWelcome = catchAsync(async (req, res) => {
  const user = res.locals.currentUser; // ruta protegida con ensureLoggedInView

  // Obras para elegir: publicadas, con imagen y de artistas; mezcladas para variedad
  let picks = await Artwork.find({ status: 'published', hiddenByAdmin: false, deletedAt: null, imageUrl: { $exists: true, $ne: '' } })
    .select('_id title slug imageUrl artist')
    .sort({ createdAt: -1 })
    .limit(24)
    .populate({ path: 'artist', select: 'name' })
    .lean();
  picks = picks.filter((a) => a.artist && a.artist.name);
  for (let i = picks.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [picks[i], picks[j]] = [picks[j], picks[i]];
  }
  picks = picks.slice(0, 12);

  // Número de miembro: posición de la cuenta por fecha de creación
  let memberNumber = null;
  let memberSince = null;
  const account = user ? await User.findById(user.id).select('createdAt').lean() : null;
  if (account && account.createdAt) {
    memberNumber = await User.countDocuments({ createdAt: { $lte: account.createdAt } });
    memberSince = new Date(account.createdAt);
  }

  res.status(200).render('public/auth/welcome', {
    title: 'Bienvenido · Galería del Ox',
    hideFooter: true,
    picks,
    memberNumber,
    memberSince,
    isArtist: hasRole(user, 'artist')
  });
});




// controllers/viewsController.js
exports.getArtworks = catchAsync(async (req, res) => {
  const { normArr } = require('@utils/normalizer');
  const { readMinCentsFromQuery, readMaxCentsFromQuery } = require('@utils/priceQuery');
  const { canonicalizeQuery } = require('@utils/queryCanonicalizer');
  const { inArr } = require('@utils/arrayUtils');
  const { toNumber } = require('@utils/numberUtils');
  const { getSort } = require('@utils/sortUtils');
  const { swapIfGreater } = require('@utils/boundsUtils');

  // --- PAGINATION LOGIC ---
  const DEFAULT_PER_PAGE = 24;
  const MAX_PER_PAGE = 100;
  const page = Math.max(1, parseInt(req.query.page || '1', 10));
  const perPage = Math.max(1, Math.min(MAX_PER_PAGE, parseInt(req.query.perPage || DEFAULT_PER_PAGE, 10)));
  const skip = (page - 1) * perPage;

  const q = req.query;
  const filter = {};

  // Availability filter (no default: show all unless user selects)
  (function applyAvailability() {
    const raw = (q.avail ?? '').toString().toLowerCase();
    let mode = '';
    if (raw.includes('unavailable')) mode = 'unavailable';
    else if (raw.includes('available')) mode = 'available';
    if (mode === 'unavailable') {
      // No en venta: incluye reservadas, vendidas, en préstamo o no a la venta
      filter.availability = { $in: ['reserved', 'sold', 'not_for_sale', 'on_loan'] };
    } else if (mode === 'available') {
      // En venta (no incluye reservadas)
      filter.availability = { $in: ['for_sale'] };
    }
  })();

  // Facetas básicas (normalizadas)
  const typesN = normArr(q.type);
  const techsN  = normArr(q.technique);
  if (typesN.length) filter.type_norm      = { $in: typesN };
  if (techsN.length) filter.technique_norm = { $in: techsN };

  // Rango de tamaño (cm)
  const minw = toNumber(q.minw), maxw = toNumber(q.maxw), minh = toNumber(q.minh), maxh = toNumber(q.maxh);
  if (minw || maxw) filter.width_cm  = { ...(minw?{$gte:minw}:{}), ...(maxw?{$lte:maxw}:{}) };
  if (minh || maxh) filter.height_cm = { ...(minh?{$gte:minh}:{}), ...(maxh?{$lte:maxh}:{}) };

  // Orientación
  const orientations = inArr(q.orientation);
  if (orientations.length) {
    const ors = [];
    if (orientations.includes('horizontal')) ors.push({ $expr: { $gt: ['$width_cm', '$height_cm'] } });
    if (orientations.includes('vertical'))   ors.push({ $expr: { $gt: ['$height_cm', '$width_cm'] } });
    if (orientations.includes('cuadrado'))   ors.push({ $expr: { $eq: ['$width_cm', '$height_cm'] } });
    if (ors.length) filter.$or = ors;
  }

  // Base: publicadas, visibles y no borradas (sin imponer disponibilidad por defecto)
  const baseMatch = { 
    status: 'published', hiddenByAdmin: false, 
    deletedAt: null, 
    ...filter 
  };

  // 1) Bounds (min/max) desde BD sin rango aplicado
  const boundsAgg = await Artwork.aggregate([
    { $match: baseMatch },
    { $group: { _id: null, minPriceCents: { $min: '$price_cents' }, maxPriceCents: { $max: '$price_cents' } } },
    { $project: { _id: 0, minPriceCents: 1, maxPriceCents: 1 } }
  ]).hint({ status: 1, deletedAt: 1, createdAt: -1 }); // Forzar uso del índice principal

  const bounds = boundsAgg[0] || { minPriceCents: null, maxPriceCents: null };

  // 2) Obtener técnicas únicas desde la base de datos (solo aprobados y no borrados)
  const techniques = await getAllTechniques(Artwork);

  let minCents = readMinCentsFromQuery(q);
  let maxCents = readMaxCentsFromQuery(q);

  if (minCents === null && bounds.minPriceCents != null) minCents = bounds.minPriceCents;
  if (maxCents === null && bounds.maxPriceCents != null) maxCents = bounds.maxPriceCents;

  [minCents, maxCents] = swapIfGreater(minCents, maxCents);

  if (minCents != null || maxCents != null) {
    const pf = {};
    if (minCents != null) pf.$gte = minCents;
    if (maxCents != null) pf.$lte = maxCents;
    filter.price_cents = pf;
  }

  // 3) Ordenación
  const sort = getSort(q.sort);

  // 4) Consulta final: paginada
  const [totalArtworks, artworksRaw] = await Promise.all([
    Artwork.countDocuments({ status: 'published', hiddenByAdmin: false, deletedAt: null, ...filter }),
    Artwork.findPublic(filter)
      .select('title slug imageUrl imagePublicId imageWidth_px imageHeight_px technique width_cm height_cm size completedAt views favoritesCount artist availability price_cents')
      .sort(sort)
      .skip(skip)
      .limit(perPage)
      .populate({ path: 'artist', select: 'name' })
      .lean()
  ]);
  const { buildPublicSrcSet } = require('@utils/media');
  const artworks = artworksRaw.map(a => {
    try {
      if (a.imagePublicId) {
        a._media = buildPublicSrcSet(a.imagePublicId, {
          widths: [400,800,1200],
          sizes: '(max-width: 768px) 90vw, (max-width: 1200px) 45vw, 33vw',
          type: 'upload'
        });
      } else if (a.imageUrl) {
        a._media = buildPublicSrcSet(a.imageUrl, {
          widths: [400,800,1200],
          sizes: '(max-width: 768px) 90vw, (max-width: 1200px) 45vw, 33vw',
          type: 'fetch'
        });
      }
    } catch (_) {}
    return a;
  });

  const totalPages = Math.max(1, Math.ceil(totalArtworks / perPage));

  // Para la vista
  const priceBounds = {
    minUSD: bounds.minPriceCents != null ? bounds.minPriceCents / 100 : null,
    maxUSD: bounds.maxPriceCents != null ? bounds.maxPriceCents / 100 : null,
    minCents: bounds.minPriceCents,
    maxCents: bounds.maxPriceCents
  };
  const appliedPrice = {
    minUSD: minCents != null ? minCents / 100 : null,
    maxUSD: maxCents != null ? maxCents / 100 : null
  };

  // �‡ï¸ Canonicalización de la query (opcional pero recomendado)
  // Construye una query sin vacíos ni defaults y redirige si difiere de la original.
  const redirectUrl = canonicalizeQuery(req, appliedPrice, priceBounds);
  if (redirectUrl) {
    return res.redirect(302, redirectUrl);
  }

  // Render si ya es canónica
  res.status(200).render('public/artworks/index', {
    title: 'Obras',
    artworks,
    q,
    priceBounds,   // rango total desde BD
    appliedPrice,  // rango aplicado (query o defaults)
    techniques,    // técnicas únicas para filtros
    page,
    perPage,
    totalPages,
    skip,
    totalArtworks
  });
});

// Vista ¿Quiénes somos?
exports.getAbout = (req, res) => {
  res.status(200).render('public/static/about', {
    title: '¿Quiénes somos? · Galería del Ox'
  });
};

// Vista de detalle de obra individual
exports.getArtworkDetail = catchAsync(async (req, res, next) => {
  const { id } = req.params;
  
  // Usar utility para buscar artwork
  const { artwork, shouldRedirect, redirectUrl } = await findArtworkByIdOrSlug(Artwork, id);
  
  if (shouldRedirect) {
    // Usa 302 para evitar cache permanente del navegador al cambiar slug
    return res.redirect(302, redirectUrl);
  }

  // Contador de vistas se actualiza solo vía script diario

  // Buscar obras relacionadas del mismo artista
  let relatedArtworks = await getRelatedArtworks(Artwork, artwork.artist._id, artwork._id, 6);
  try {
    const { buildPublicSrcSet } = require('@utils/media');
    relatedArtworks = relatedArtworks.map(a => {
      const obj = a.toObject ? a.toObject() : a;
      try {
        if (obj.imagePublicId) {
          obj._media = buildPublicSrcSet(obj.imagePublicId, { widths: [400,800,1200], sizes: '(max-width: 768px) 90vw, (max-width: 1200px) 45vw, 33vw', type: 'upload' });
        } else if (obj.imageUrl) {
          obj._media = buildPublicSrcSet(obj.imageUrl, { widths: [400,800,1200], sizes: '(max-width: 768px) 90vw, (max-width: 1200px) 45vw, 33vw', type: 'fetch' });
        }
      } catch(_) {}
      return obj;
    });
  } catch(_) {}

  // Construir media con marca de agua para la imagen principal (solo artworks)
  try {
    const { buildPublicSrcSet } = require('@utils/media');
    if (artwork && artwork.imagePublicId) {
      artwork._media = buildPublicSrcSet(artwork.imagePublicId, {
        widths: [800, 1200, 1600],
        sizes: '(max-width: 992px) 100vw, 800px',
        widthAttr: artwork.imageWidth_px,
        heightAttr: artwork.imageHeight_px,
        type: 'upload'
      });
      artwork._mediaFull = signedWatermarkedUrl(artwork.imagePublicId, 1600, { type: 'upload' });
    }
  } catch (_) {}

  res.status(200).render('public/artworks/detail', {
    title: `${artwork.title} · Galería del Ox`,
    artwork,
    relatedArtworks,
    // Evita overlay global en la vista de detalle para prevenir pantallas en blanco si el JS tarda
    hideGlobalOverlay: true
  });
});

// Vista de detalle de artista individual
exports.getArtistDetail = catchAsync(async (req, res, next) => {
  const { buildArtistArtworkFilter, getArtworkSort } = require('@utils/artworkSearch');
  const { getPaginationParams } = require('@utils/pagination');
  const { getPriceRanges } = require('@utils/priceUtils');
  const Follow = require('@models/followModel');
  
  const artistId = req.params.id;
  const q = req.query;
  
  // Usar utility para buscar artista
  const { artist, shouldRedirect, redirectUrl } = await findArtistByIdOrSlug(User, artistId);
  
  if (shouldRedirect) {
    // Usar 302 para evitar cache permanente del navegador al cambiar slug
    return res.redirect(302, redirectUrl);
  }

  // --- FILTROS Y PAGINACIÓN PARA OBRAS DEL ARTISTA ---
  
  // Filtro base: obras del artista publicadas, visibles y no borradas
  const baseFilter = {
    artist: artist._id,
    status: 'published', hiddenByAdmin: false,
    deletedAt: null
  };

  // Aplicar filtros adicionales (técnica, precio, etc.) sin filtro de availability
  const artworkFilter = buildArtistArtworkFilter(q);
  const combinedFilter = { ...baseFilter, ...artworkFilter };
  
  // Paginación (máximo 9 obras por página)
  const { page, perPage, skip } = getPaginationParams(req.query, 9, 9);
  
  // Ordenamiento
  const sort = getArtworkSort(q.sort) || { createdAt: -1 };

  // Consultas paralelas usando utilities optimizadas
  const [
    totalArtworks,
    artworksRaw,
    allArtworks, // Para estadísticas generales
    techniques,
    bounds
  ] = await Promise.all([
    // Total con filtros aplicados
    Artwork.countDocuments(combinedFilter),
    // Obras paginadas con filtros
    Artwork.find(combinedFilter)
      .select('title slug imageUrl imagePublicId imageWidth_px imageHeight_px technique width_cm height_cm size completedAt views favoritesCount artist availability price_cents createdAt')
      .populate({ path: 'artist', select: 'name' })
      .sort(sort)
      .skip(skip)
      .limit(perPage)
      .lean(),
    // Todas las obras del artista para estadísticas (sin filtros adicionales)
    Artwork.find(baseFilter).populate({ path: 'artist', select: 'name' }),
    // Técnicas disponibles del artista (usando utility con cache)
    getArtistTechniques(Artwork, artist._id),
    // Rangos de precio del artista (usando utility con cache)
    getArtistPriceBounds(Artwork, artist._id)
  ]);

  const totalPages = Math.max(1, Math.ceil(totalArtworks / perPage));
  const { buildPublicSrcSet } = require('@utils/media');
  const artworksMapped = artworksRaw.map(a => {
    try {
      if (a.imagePublicId) {
        a._media = buildPublicSrcSet(a.imagePublicId, { widths: [400,800,1200], sizes: '(max-width: 768px) 90vw, (max-width: 1200px) 45vw, 33vw', type: 'upload' });
      } else if (a.imageUrl) {
        a._media = buildPublicSrcSet(a.imageUrl, { widths: [400,800,1200], sizes: '(max-width: 768px) 90vw, (max-width: 1200px) 45vw, 33vw', type: 'fetch' });
      }
    } catch(_) {}
    return a;
  });
  const { appliedPrice, priceBounds } = getPriceRanges(q, bounds);

  // Estado de seguimiento del usuario actual (si hay sesión)
  let isFollowing = false;
  try {
    const currentUser = res.locals && res.locals.currentUser;
    if (currentUser && currentUser.id) {
      isFollowing = !!(await Follow.exists({ follower: currentUser.id, artist: artist._id }));
    }
  } catch (_) {}

  // Usar utility para construir estadísticas
  const stats = buildArtistStats(allArtworks);

  // Obra destacada del hero: la más guardada en favoritos (luego más vista, luego más reciente)
  let featured = null;
  try {
    const top = allArtworks
      .filter(a => a && (a.imagePublicId || a.imageUrl))
      .sort((a, b) => ((b.favoritesCount || 0) - (a.favoritesCount || 0))
        || ((b.views || 0) - (a.views || 0))
        || (new Date(b.createdAt) - new Date(a.createdAt)))[0];
    if (top) {
      const media = top.imagePublicId
        ? buildPublicSrcSet(top.imagePublicId, { widths: [800, 1200, 1600], sizes: '(max-width: 991px) 90vw, 50vw', type: 'upload' })
        : buildPublicSrcSet(top.imageUrl, { type: 'fetch' });
      const w = Number(top.imageWidth_px) || 0;
      const h = Number(top.imageHeight_px) || 0;
      const when = top.completedAt || top.createdAt;
      featured = {
        href: `/artworks/${top.slug || top._id}`,
        title: top.title,
        technique: top.technique,
        year: when ? new Date(when).getFullYear() : null,
        media,
        width: w || undefined,
        height: h || undefined,
        ar: w && h ? Math.round((w / h) * 1000) / 1000 : 0.8
      };
    }
  } catch (_) { featured = null; }

  res.status(200).render('public/artists/detail', {
    title: `${artist.name} · Galería del Ox`,
    artist,
    artworks: artworksMapped, // Obras paginadas y filtradas
    stats, // Solo técnicas y total de obras
    techniques, // Para filtros
    priceBounds, // Para filtros de precio
    appliedPrice, // Precios aplicados
    page,
    perPage,
    totalPages,
    totalArtworks, // Total filtrado
    q, // Query params para filtros
    actionUrl: `/artists/${artist.slug || artist._id}`, // Para formularios de filtro
    isFollowing,
    featured,
    hideGlobalOverlay: true
  });
});

// Vista de detalle de exposición individual
exports.getExhibitionDetail = catchAsync(async (req, res, next) => {
  const Exhibition = require('@models/exhibitionModel');
  const Artwork = require('@models/artworkModel');
  const idOrSlug = req.params.id;

  // Intentar por ObjectId primero, luego por slug
  let exhibition = null;
  const isObjectId = /^[0-9a-fA-F]{24}$/.test(String(idOrSlug));
  if (isObjectId) {
    exhibition = await Exhibition.findOne({ _id: idOrSlug, status: 'published', deletedAt: null })
      .populate({ path: 'createdBy', select: 'name slug' })
      .populate({ path: 'participants.user', select: 'name slug' })
      .lean();
  }
  if (!exhibition) {
    exhibition = await Exhibition.findOne({ slug: idOrSlug, status: 'published', deletedAt: null })
      .populate({ path: 'createdBy', select: 'name slug' })
      .populate({ path: 'participants.user', select: 'name slug' })
      .lean();
  }

  if (!exhibition) {
    return res.status(404).render('public/error/index', {
      title: 'Exposición no encontrada',
      msg: 'No pudimos encontrar esta exposición.'
    });
  }

  // Redirección canónica a slug si llegó por ObjectId y la exposición tiene slug
  if (isObjectId && exhibition.slug) {
    return res.redirect(301, `/exhibitions/${exhibition.slug}`);
  }

  // Cargar obras asociadas, mostrando solo publicadas, visibles y no eliminadas (paginadas)
  const { getPaginationParams } = require('@utils/pagination');
  const { page, perPage, skip } = getPaginationParams(req.query, 18, 60);
  let artworks = [];
  let totalArtworks = 0;
  if (Array.isArray(exhibition.artworks) && exhibition.artworks.length) {
    const baseFilter = {
      _id: { $in: exhibition.artworks },
      status: 'published', hiddenByAdmin: false,
      deletedAt: null
    };
    [totalArtworks, artworks] = await Promise.all([
      Artwork.countDocuments(baseFilter),
      Artwork.find(baseFilter)
        .select('title slug imageUrl imagePublicId imageWidth_px imageHeight_px technique width_cm height_cm artist availability price_cents views favoritesCount')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(perPage)
        .populate({ path: 'artist', select: 'name' })
        .lean()
    ]);
    const { buildPublicSrcSet } = require('@utils/media');
    artworks = artworks.map(a => {
      try {
        if (a.imagePublicId) {
          a._media = buildPublicSrcSet(a.imagePublicId, { widths: [400,800,1200], sizes: '(max-width: 768px) 90vw, (max-width: 1200px) 45vw, 33vw', type: 'upload' });
        } else if (a.imageUrl) {
          a._media = buildPublicSrcSet(a.imageUrl, { widths: [400,800,1200], sizes: '(max-width: 768px) 90vw, (max-width: 1200px) 45vw, 33vw', type: 'fetch' });
        }
      } catch(_) {}
      return a;
    });
  }
  const totalPages = Math.max(1, Math.ceil(totalArtworks / perPage));

  return res.status(200).render('public/exhibitions/detail', {
    title: `${exhibition.title} · Galería del Ox`,
    exhibition,
    artworks,
    totalArtworks,
    totalPages,
    page,
    perPage
  });
});

// Panel de artista: muestra el propio perfil del artista autenticado
exports.getMyArtistPanel = catchAsync(async (req, res, next) => {
  const currentUser = (res.locals && res.locals.currentUser) || null;
  if (!currentUser) {
    const returnTo = encodeURIComponent(req.originalUrl || '/artists/panel');
    return res.redirect(`/login?returnTo=${returnTo}`);
  }
  if (!hasRole(currentUser, 'artist')) {
    return res.status(403).render('public/auth/unauthorized', {
      title: 'Acceso no autorizado · Galería del Ox',
      message: 'Debes ser artista para acceder a tu panel.'
    });
  }

  const { getPlanForUser, getEffectivePlanId, remaining } = require('@config/plans');
  const { publishBlockers } = require('@utils/planLimits');
  const ArtworkView = require('@models/artworkViewModel');
  const { buildPublicSrcSet } = require('@utils/media');

  const artist = await User.findById(currentUser.id)
    .select('name bio profileImage coverImage createdAt slug location plan planExpiresAt +roles')
    .lean();
  if (!artist) return res.redirect('/login?returnTo=%2Fartists%2Fpanel');

  const planId = getEffectivePlanId(artist);
  const plan = getPlanForUser(artist);
  const PLAN_LABELS = { free: 'Plan Gratis', pro: 'Plan Pro', founder: 'Plan Fundador' };

  // Todas las obras del artista que no están en la papelera
  const works = await Artwork.find({ artist: artist._id, deletedAt: null, status: { $in: ['published', 'unpublished'] } })
    .select('title slug imageUrl imagePublicId imageWidth_px imageHeight_px technique width_cm height_cm status curated curationRequest hiddenByAdmin views favoritesCount createdAt updatedAt')
    .sort({ updatedAt: -1 })
    .lean();

  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const prevMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const ids = works.map((w) => w._id);
  const [viewsThisMonth, viewsPrevMonth, curationUsed] = await Promise.all([
    ids.length ? ArtworkView.countDocuments({ artwork: { $in: ids }, createdAt: { $gte: monthStart } }) : 0,
    ids.length ? ArtworkView.countDocuments({ artwork: { $in: ids }, createdAt: { $gte: prevMonthStart, $lt: monthStart } }) : 0,
    Artwork.countCurationRequestsThisMonth(artist._id, now)
  ]);

  const FIELD_LABELS = { title: 'título', imageUrl: 'imagen', width_cm: 'medidas', height_cm: 'medidas', technique: 'técnica' };
  const curationLeft = remaining(plan.curationRequestsPerMonth, curationUsed);
  const toCard = (w) => {
    const cr = w.curationRequest || {};
    const requestedThisMonth = Boolean(cr.requestedAt && new Date(cr.requestedAt) >= monthStart);
    let chip = null;
    if (w.status === 'published') {
      if (w.hiddenByAdmin) chip = { label: 'Oculta por la galería', kind: 'hidden' };
      else if (w.curated) chip = { label: '★ Selección Ox', kind: 'curated' };
      else if (cr.status === 'pending') chip = { label: 'Postulada', kind: 'pending' };
    } else {
      chip = { label: 'Sin publicar', kind: 'draft' };
    }
    const missing = w.status === 'unpublished'
      ? Array.from(new Set(publishBlockers(w).missing.map((f) => FIELD_LABELS[f] || f)))
      : [];
    const canRequestCuration = w.status === 'published' && !w.hiddenByAdmin && !w.curated &&
      cr.status !== 'pending' && !requestedThisMonth && (curationLeft === null || curationLeft > 0);
    let media = null;
    try {
      if (w.imagePublicId) media = buildPublicSrcSet(w.imagePublicId, { widths: [400, 800], sizes: '(max-width: 768px) 90vw, 280px', type: 'upload' });
      else if (w.imageUrl) media = buildPublicSrcSet(w.imageUrl, { widths: [400, 800], sizes: '(max-width: 768px) 90vw, 280px', type: 'fetch' });
    } catch (_) {}
    return {
      _id: String(w._id),
      title: w.title || '(Sin título)',
      slug: w.slug,
      imageUrl: w.imageUrl,
      media,
      technique: w.technique,
      size: (w.width_cm && w.height_cm) ? `${w.height_cm} × ${w.width_cm} cm` : '',
      views: Number(w.views) || 0,
      favorites: Number(w.favoritesCount) || 0,
      status: w.status,
      chip,
      missing,
      canRequestCuration,
      declinedNote: cr.status === 'declined' && cr.note ? cr.note : ''
    };
  };
  const published = works.filter((w) => w.status === 'published').map(toCard);
  const unpublished = works.filter((w) => w.status === 'unpublished').map(toCard);

  const pct = (n, max) => (max ? Math.min(100, Math.round((n / max) * 100)) : 100);
  const fmtMax = (max) => (max === null || max === undefined ? 'Sin límite' : max);
  const stats = [
    {
      label: 'Obras publicadas',
      value: plan.maxPublished === null ? String(published.length) : `${published.length} / ${plan.maxPublished}`,
      pct: pct(published.length, plan.maxPublished),
      hint: PLAN_LABELS[planId],
      tone: 'yellow'
    },
    {
      label: 'Vistas este mes',
      value: String(viewsThisMonth),
      pct: pct(viewsThisMonth, Math.max(viewsThisMonth, viewsPrevMonth, 1)),
      hint: `Mes pasado: ${viewsPrevMonth}`,
      tone: 'orange'
    },
    {
      label: 'Favoritos',
      value: String(works.reduce((n, w) => n + (Number(w.favoritesCount) || 0), 0)),
      pct: 100,
      hint: 'En todas tus obras',
      tone: 'blue'
    },
    {
      label: 'Postulaciones a Selección Ox',
      value: plan.curationRequestsPerMonth === null ? String(curationUsed) : `${curationUsed} / ${plan.curationRequestsPerMonth}`,
      pct: pct(curationUsed, plan.curationRequestsPerMonth),
      hint: curationLeft === null ? 'Sin límite este mes' : `Te quedan ${curationLeft} este mes`,
      tone: 'yellow'
    }
  ];

  const steps = [
    { label: 'Foto de perfil', done: Boolean(artist.profileImage), href: '/edit-profile' },
    { label: 'Portada', done: Boolean(artist.coverImage), href: '#', modal: '#artistCoverModal' },
    { label: 'Escribe tu biografía', done: Boolean(artist.bio && artist.bio.trim()), href: '/edit-profile' },
    { label: 'Publica tu primera obra', done: published.length > 0, href: '/artists/panel/artworks/new' },
    { label: 'Postula a Selección Ox', done: works.some((w) => w.curated || (w.curationRequest && w.curationRequest.requestedAt)), href: '/artists/panel?tab=published' }
  ];
  const stepsDone = steps.filter((st) => st.done).length;

  const tab = req.query.tab === 'unpublished' ? 'unpublished' : 'published';

  return res.status(200).render('public/artists/panel', {
    title: 'Mi panel · Galería del Ox',
    artist,
    isMyPanel: true,
    planId,
    planLabel: PLAN_LABELS[planId],
    planExpiresAt: planId !== 'free' ? artist.planExpiresAt : null,
    proPlan: require('@config/plans').PLANS.pro,
    fmtMax,
    stats,
    steps,
    stepsDone,
    tab,
    published,
    unpublished
  });
});


// Flujo paso a paso para crear una nueva obra (artista autenticado)
exports.getArtistCreateArtworkWizard = catchAsync(async (req, res, next) => {
  const currentUser = (res.locals && res.locals.currentUser) || null;
  if (!currentUser) {
    const returnTo = encodeURIComponent(req.originalUrl || '/artists/panel');
    return res.redirect(`/login?returnTo=${returnTo}`);
  }
  if (!hasRole(currentUser, 'artist')) {
    return res.status(403).render('public/auth/unauthorized', {
      title: 'Acceso no autorizado · Galería del Ox',
      message: 'Debes ser artista para crear una obra.'
    });
  }

  // Reutilizamos la informaci�n b�sica del artista para el encabezado del flujo
  const artist = await User.findById(currentUser.id)
    .select('name bio profileImage coverImage')
    .lean();

  return res.status(200).render('public/artists/artwork-wizard', {
    title: 'Agregar nueva obra',
    artist,
    isMyPanel: true
  });
});

// Vista: exposicion privada o no publicada
exports.getExhibitionUnpublished = (req, res) => {
  return res.status(403).render('public/exhibitions/unpublished', {
    title: 'Exposición privada · Galería del Ox'
  });
};




// Sobrescribe getContact en español y añade flags de feedback
exports.getContact = (req, res) => {
  const success = !!req.query.success;
  const error = req.query.error;
  const formData = consumeContactFormCookie(req, res);

  res.status(200).render('public/static/contact', {
    title: 'Contacto · Galería del Ox',
    success,
    error,
    formData
  });
};

// Página informativa: Vender mi arte (planes y activación inmediata)
exports.getBecomeArtist = catchAsync(async (req, res) => {
  const currentUser = res.locals && res.locals.currentUser;
  if (currentUser && hasRole(currentUser, 'artist')) {
    return res.redirect(302, '/artists/panel');
  }
  const { PLANS } = require('@config/plans');
  return res.status(200).render('public/static/become-artist', {
    title: 'Vender mi arte · Galería del Ox',
    currentUser,
    plans: { free: PLANS.free, pro: PLANS.pro },
    error: req.query.error
  });
});

