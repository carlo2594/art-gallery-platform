// =======================
// IMPORTS Y CONSTANTES
// =======================
const AppError = require('@utils/appError');
const filterObject = require('@utils/filterObject');
const sendResponse = require('@utils/sendResponse');
const { sendMail } = require('@services/mailer');
const { renderEmailLayout } = require('@services/emailLayout');
const { upload, deleteImage } = require('@utils/cloudinaryImage');
const Artwork = require('@models/artworkModel');
const arrayUnique = require('@utils/arrayUnique');
const isValidObjectId = require('@utils/isValidObjectId');
const catchAsync = require('@utils/catchAsync');
const { toCentsOrThrow } = require('@utils/priceInput');
const { getInvalidFields, isEmptyBody } = require('@utils/validation');
const { hasRole } = require('@utils/roleUtils');
// Reglas de proporción deshabilitadas: utilidades no-op para compatibilidad
const verifyAspect = () => ({ ok: true });
const buildTransformedUrl = (secureUrl) => secureUrl;
const getAspectPolicy = () => 'none';
const buildAspectErrorPayload = () => ({ code: 'ASPECT_VALIDATION_DISABLED' });

// Estados que se pueden consultar (la papelera no se lista por estos endpoints)
const QUERYABLE_STATUS = ['unpublished', 'published'];
const MAX_NOTE_LENGTH = 300;

const { curationSubject, curationText, curationHtml } = require('@services/emailTemplates');
const {
  bypassesLimits,
  publishBlockers,
  publishBlockersError,
  checkCanPublish,
  checkCanCreateUnpublished,
  checkImagesCount,
  checkCanRequestCuration,
  planLimitResponse
} = require('@utils/planLimits');

// Normaliza texto para filtros (sin tildes, minúsculas)
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

// =======================
// HELPERS
// =======================
function checkAlreadyInStatus(res, art, status, mensaje) {
  // Allow idempotent state changes: never block
  return false;
}

function buildArtworkPublicUrl(req, art) {
  if (!art) return '';
  const slugOrId = art.slug || art._id;
  if (!slugOrId) return '';
  const baseFromEnv = (process.env.FRONTEND_URL || '').replace(/\/+$/, '');
  if (baseFromEnv) return `${baseFromEnv}/artworks/${slugOrId}`;
  try {
    if (req && typeof req.get === 'function') {
      const host = req.get('host');
      if (host) {
        const protocol = req.protocol || 'https';
        return `${protocol}://${host}/artworks/${slugOrId}`;
      }
    }
  } catch (_) {}
  return '';
}

// moved to @utils/priceInput


/* ------------------------------------------------------------------ */
/*  Disponibilidad y Ventas                                           */
/* ------------------------------------------------------------------ */

// PATCH /:id/mark-sold - Marcar obra como vendida (admin)
exports.markArtworkSold = catchAsync(async (req, res, next) => {
  if (!isValidObjectId(req.params.id)) {
    return next(new AppError('ID de obra inválido', 400));
  }

  const artwork = await Artwork.findOne({ _id: req.params.id, deletedAt: null })
    .populate({ path: 'artist', select: 'name +email' });
  if (!artwork) {
    return next(new AppError('Obra no encontrada', 404));
  }

  if (artwork.availability === 'sold') {
    return next(new AppError('La obra ya está marcada como vendida', 400));
  }

  const saleData = {
    price_cents: req.body.price_cents,
    currency: req.body.currency,
    buyerName: req.body.buyerName,
    buyerEmail: req.body.buyerEmail,
    channel: req.body.channel,
    orderId: req.body.orderId
  };

  await artwork.markSold(saleData);

  if (artwork.artist && artwork.artist.email) {
    const artworkUrl = buildArtworkPublicUrl(req, artwork);
    const soldHtml = renderEmailLayout({
      previewText: `Your artwork "${artwork.title}" has been sold.`,
      title: 'Your artwork has been sold!',
      greeting: artwork.artist.name || '',
      bodyLines: [
        `We are excited to let you know that your artwork "${artwork.title}" has been sold.`,
        'We will reach out soon to coordinate the next steps.'
      ],
      actionLabel: artworkUrl ? 'View artwork' : undefined,
      actionUrl: artworkUrl
    });

    try {
      await sendMail({
        to: artwork.artist.email,
        subject: `Your artwork "${artwork.title}" has been sold!`,
        text: `Hi ${artwork.artist.name},\n\nWe are happy to let you know that your artwork "${artwork.title}" has been sold successfully.\n\nCongratulations on this sale.\n\nWe will be in touch shortly to coordinate the next steps.\n\nBest,\nOx Gallery Team`,
        html: soldHtml
      });
    } catch (emailError) {
      console.error('Error enviando email de venta:', emailError);
    }
  }

  sendResponse(res, artwork, 'Obra marcada como vendida correctamente.');
});

// PATCH /:id/reserve - Reservar obra (admin)
exports.reserveArtwork = catchAsync(async (req, res, next) => {
  if (!isValidObjectId(req.params.id)) {
    return next(new AppError('ID de obra inválido', 400));
  }

  const artwork = await Artwork.findOne({ _id: req.params.id, deletedAt: null });
  if (!artwork) {
    return next(new AppError('Obra no encontrada', 404));
  }

  if (artwork.availability === 'reserved') {
    return next(new AppError('La obra ya está reservada', 400));
  }
  if (artwork.availability === 'sold') {
    return next(new AppError('No se puede reservar una obra vendida', 400));
  }

  const reserveUntil = req.body.reservedUntil ? new Date(req.body.reservedUntil) : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  await artwork.reserve(reserveUntil);
  sendResponse(res, artwork, 'Obra reservada correctamente.');
});

// PATCH /:id/unreserve - Quitar reserva (admin)
exports.unreserveArtwork = catchAsync(async (req, res, next) => {
  if (!isValidObjectId(req.params.id)) {
    return next(new AppError('ID de obra inválido', 400));
  }
  const artwork = await Artwork.findOne({ _id: req.params.id, deletedAt: null });
  if (!artwork) {
    return next(new AppError('Obra no encontrada', 404));
  }
  if (artwork.availability !== 'reserved') {
    return next(new AppError('La obra no está reservada', 400));
  }
  await artwork.unreserve();
  sendResponse(res, artwork, 'Reserva removida correctamente.');
});

// PATCH /:id/not-for-sale - Marcar como no disponible para venta (admin)
exports.setNotForSale = catchAsync(async (req, res, next) => {
  if (!isValidObjectId(req.params.id)) {
    return next(new AppError('ID de obra inválido', 400));
  }
  const artwork = await Artwork.findOne({ _id: req.params.id, deletedAt: null });
  if (!artwork) {
    return next(new AppError('Obra no encontrada', 404));
  }
  await artwork.setNotForSale();
  sendResponse(res, artwork, 'Obra marcada como no disponible para venta.');
});

// PATCH /:id/on-loan - Marcar como en préstamo (admin)
exports.setOnLoan = catchAsync(async (req, res, next) => {
  if (!isValidObjectId(req.params.id)) {
    return next(new AppError('ID de obra inválido', 400));
  }
  const artwork = await Artwork.findOne({ _id: req.params.id, deletedAt: null });
  if (!artwork) {
    return next(new AppError('Obra no encontrada', 404));
  }
  await artwork.setOnLoan();
  sendResponse(res, artwork, 'Obra marcada como en préstamo.');
});

// PATCH /:id/for-sale - Volver a poner en venta (admin)
exports.setForSale = catchAsync(async (req, res, next) => {
  if (!isValidObjectId(req.params.id)) {
    return next(new AppError('ID de obra inválido', 400));
  }
  const artwork = await Artwork.findOne({ _id: req.params.id, deletedAt: null });
  if (!artwork) {
    return next(new AppError('Obra no encontrada', 404));
  }
  if (artwork.availability === 'sold') {
    return next(new AppError('No se puede poner en venta una obra vendida', 400));
  }
  artwork.availability = 'for_sale';
  artwork.reservedUntil = undefined;
  await artwork.save();
  sendResponse(res, artwork, 'Obra puesta en venta correctamente.');
});




/* ------------------------------------------------------------------ */
/*  Lectura                                                           */
/* ------------------------------------------------------------------ */

exports.getAllArtworks = catchAsync(async (req, res, next) => {
  let filter = { deletedAt: null };

  const statusParam = req.query.status;
  const isAdmin = Boolean(req.user && hasRole(req.user, 'admin'));
  if (statusParam) {
    if (!QUERYABLE_STATUS.includes(statusParam))
      return next(new AppError('El parámetro de estado es inválido.', 400));

    if (
      statusParam !== 'published' &&
      (!req.user || (!isAdmin && req.query.artist !== 'my'))
    ) {
      return next(new AppError('No tienes autorización para ver este estado.', 403));
    }

    filter.status = statusParam;
  } else {
    if (req.query.include !== 'all') filter.status = 'published';
    else if (!isAdmin)
      return next(new AppError('El parámetro include=all es solo para administradores.', 403));
  }

  // El público nunca ve obras ocultas por un admin
  if (!isAdmin && req.query.artist !== 'my') filter.hiddenByAdmin = false;

  // Solo Selección Ox: ?curated=1
  if (req.query.curated === '1' || req.query.curated === 'true') filter.curated = true;

  if (req.query.artist === 'my') {
    if (!req.user) return next(new AppError('Debes iniciar sesión.', 401));
    filter.artist = req.user.id;
    if (!statusParam) delete filter.status;
  }


  // Filtros normalizados
  const normArr = a => (Array.isArray(a) ? a : a ? [a] : []).map(norm);
  if (req.query.type)      filter.type_norm      = { $in: normArr(req.query.type) };
  if (req.query.technique) filter.technique_norm = { $in: normArr(req.query.technique) };

  // Filtro por precio (acepta minPrice/maxPrice en USD o minPriceCents/maxPriceCents)
  const priceFilter = {};
  const hasMinUSD = req.query.minPrice !== undefined;
  const hasMaxUSD = req.query.maxPrice !== undefined;
  const hasMinCts = req.query.minPriceCents !== undefined;
  const hasMaxCts = req.query.maxPriceCents !== undefined;

  if (hasMinUSD)  priceFilter.$gte = Math.max(0, Math.round(Number(String(req.query.minPrice).replace(/[$,\s]/g, '')) * 100));
  if (hasMaxUSD)  priceFilter.$lte = Math.max(0, Math.round(Number(String(req.query.maxPrice).replace(/[$,\s]/g, '')) * 100));
  if (hasMinCts)  priceFilter.$gte = Math.max(0, parseInt(req.query.minPriceCents, 10));
  if (hasMaxCts)  priceFilter.$lte = Math.max(0, parseInt(req.query.maxPriceCents, 10));

  if (Object.keys(priceFilter).length) {
    filter.price_cents = priceFilter;
  }

  const docs = await Artwork.find(filter).populate('artist exhibitions');
  sendResponse(res, docs, 'Obras encontradas.');
});

exports.getArtwork = catchAsync(async (req, res, next) => {
  if (!isValidObjectId(req.params.id)) {
    return next(new AppError('ID de obra inválido.', 400));
  }
  const art = await Artwork.findOne({ _id: req.params.id }).populate('artist exhibitions');
  if (!art) return next(new AppError('Obra no encontrada.', 404));

  sendResponse(res, art, 'Detalle de la obra.');
});

/* ------------------------------------------------------------------ */
/*  Crear                                                             */
/* ------------------------------------------------------------------ */

exports.createArtwork = catchAsync(async (req, res, next) => {
  // Toda obra nueva empieza sin publicar; el artista la publica después
  delete req.body.status;
  const draftOnly = (() => {
    try {
      const raw = String(req.body._draftOnly || req.body.mode || '').toLowerCase();
      return raw === '1' || raw === 'true' || raw === 'draft';
    } catch (_) { return false; }
  })();
  try { delete req.body._draftOnly; delete req.body.mode; } catch (_) {}

  // Permitimos amount (USD) o price_cents (entero)
  const allowed = [
    'title', 'description', 'type', 'width_cm', 'height_cm', 'technique',
    'exhibitions', 'amount', 'price_cents', 'images', 'completedAt'
  ];
  // Permitir que admin indique el artista destino
  if (req.user && hasRole(req.user, 'admin')) allowed.push('artist');

  if (!draftOnly && isEmptyBody(req.body)) {
    return res.status(400).json({
      status: 'fail',
      error: { code: 'INVALID_BODY', message: 'El cuerpo de la solicitud no puede estar vacío.' }
    });
  }

  const invalidFields = getInvalidFields(req.body, allowed);
  if (invalidFields.length > 0) {
    return res.status(400).json({
      status: 'fail',
      error: { code: 'INVALID_FIELDS', message: `Campos no permitidos: ${invalidFields.join(', ')}` }
    });
  }

  if (!('title' in req.body) || typeof req.body.title !== 'string' || req.body.title.trim() === '') {
    return res.status(400).json({
      status: 'fail',
      error: { code: 'INVALID_TITLE', message: 'El campo "title" es obligatorio.' }
    });
  }

  if (!draftOnly) {
    if (!req.file && (!req.body.images || req.body.images.length === 0)) {
      return res.status(400).json({
        status: 'fail',
        error: { code: 'NO_IMAGE', message: 'Debes subir al menos una imagen.' }
      });
    }
  }

  // Precio (opcional): si viene amount (USD) o price_cents lo normalizamos
  let priceCents;
  if (req.body.amount !== undefined && req.body.amount !== null && req.body.amount !== '') {
    priceCents = toCentsOrThrow(req.body.amount, 'amount');
  } else if (
    req.body.price_cents !== undefined &&
    req.body.price_cents !== null &&
    req.body.price_cents !== ''
  ) {
    const parsed = parseInt(req.body.price_cents, 10);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return next(new AppError('"price_cents" debe ser un entero no negativo.', 400));
    }
    priceCents = parsed;
  }

  // Sube la imagen principal a Cloudinary
  let imageResult = null;
  if (req.file) {
    if (req.file.path) {
      imageResult = await upload(req.file.path);
    } else if (req.file.buffer) {
      const { uploadBuffer } = require('@utils/cloudinaryImage');
      imageResult = await uploadBuffer(req.file.buffer);
    }
  }
  const widthCm = (req.body.width_cm !== undefined && req.body.width_cm !== '') ? Number(req.body.width_cm) : undefined;
  const heightCm = (req.body.height_cm !== undefined && req.body.height_cm !== '') ? Number(req.body.height_cm) : undefined;
  const imgW = imageResult ? imageResult.width : undefined;
  const imgH = imageResult ? imageResult.height : undefined;

  // Validar dimensiones (obligatorio solo si no es borrador)
  if (!draftOnly) {
    if (!isFinite(widthCm) || !isFinite(heightCm) || widthCm <= 0 || heightCm <= 0) {
      return res.status(400).json({
        status: 'fail',
        error: { code: 'INVALID_DIMENSIONS', message: 'Las dimensiones declaradas deben ser mayores a cero y finitas.' }
      });
    }
  }

  let imageUrlToSave = imageResult ? imageResult.secure_url : (req.body.images && req.body.images[0]);
  let imagePublicId = imageResult ? imageResult.public_id : undefined;
  let imageWidth_px = imgW;
  let imageHeight_px = imgH;

  // Sin validación de aspecto: usamos secure_url tal cual

  const data = filterObject(req.body, ...allowed);
  // Normalizar completedAt si viene como string (YYYY-MM-DD)
  if (typeof data.completedAt === 'string') {
    if (data.completedAt.trim() === '') {
      delete data.completedAt;
    } else {
      const d = new Date(data.completedAt);
      if (isNaN(d.getTime())) {
        delete data.completedAt;
      } else {
        data.completedAt = d;
      }
    }
  }
  // Asignar artista: si es admin y envía artist válido, usarlo; si no, usar el propio
  if (req.user && hasRole(req.user, 'admin') && req.body && req.body.artist) {
    const isValidObjectId = require('@utils/isValidObjectId');
    if (!isValidObjectId(req.body.artist)) {
      return next(new AppError('ID de artista inválido.', 400));
    }
    data.artist = req.body.artist;
  } else {
    data.artist = req.user.id;
  }
  data.status = 'unpublished';
  if (imageUrlToSave) data.imageUrl = imageUrlToSave;
  if (imagePublicId)  data.imagePublicId = imagePublicId;
  if (imageWidth_px)  data.imageWidth_px = imageWidth_px;
  if (imageHeight_px) data.imageHeight_px = imageHeight_px;
  if (typeof priceCents === 'number') data.price_cents = priceCents; // <-- guarda el precio en centavos si vino

  // Si se subieron imágenes adicionales, guárdalas en el array images
  if (req.body.images && Array.isArray(req.body.images)) {
    data.images = arrayUnique([imageUrlToSave, ...req.body.images.filter(Boolean)]);
  } else if (imageUrlToSave) {
    data.images = [imageUrlToSave];
  }

  // Límites del plan (los admins no tienen límites)
  if (!bypassesLimits(req.user)) {
    const limitErr =
      (await checkCanCreateUnpublished(Artwork, data.artist)) ||
      (await checkImagesCount(data.artist, (data.images || []).length));
    if (limitErr) {
      // La imagen ya se subió: limpiarla para no dejar archivos huérfanos
      try { if (imagePublicId) await deleteImage(imagePublicId); } catch (_) {}
      return planLimitResponse(res, limitErr);
    }
  }

  const artwork = await Artwork.create(data);
  sendResponse(res, artwork, 'Obra creada correctamente.', 201);
});

/* ------------------------------------------------------------------ */
/*  Actualizar (whitelist, ignora papelera)                            */
/* ------------------------------------------------------------------ */

exports.updateArtwork = catchAsync(async (req, res, next) => {
  if (!isValidObjectId(req.params.id)) {
    return next(new AppError('ID de obra inválido.', 400));
  }

  // Normalizar completedAtYear (legacy del wizard)
  if (Object.prototype.hasOwnProperty.call(req.body, 'completedAtYear')) {
    const yearNum = Number(req.body.completedAtYear);
    const currentYear = new Date().getFullYear();
    if (Number.isFinite(yearNum) && yearNum >= 1800 && yearNum <= currentYear) {
      req.body.completedAt = new Date(Date.UTC(yearNum, 0, 1));
    }
    delete req.body.completedAtYear;
  }

  // El artista puede editar campos básicos; admin además exhibitions e images.
  const artistAllowed = ['title', 'description', 'type', 'width_cm', 'height_cm', 'technique', 'amount', 'price_cents', 'completedAt'];
  // Admin también puede cambiar exposiciones, galería de imágenes y estado
  const adminAllowed  = [...artistAllowed, 'exhibitions', 'images', 'status'];
  const allowedFields = hasRole(req.user, 'admin') ? adminAllowed : artistAllowed;

  // Limpiar flags/meta que puedan venir del formulario
  try { delete req.body._draftOnly; delete req.body.mode; } catch (_) {}

  if (Object.keys(req.body).some(key => !allowedFields.includes(key))) {
    return res.status(400).json({
      status: 'fail',
      error: { code: 'INVALID_FIELDS', message: 'La solicitud contiene campos no permitidos.' }
    });
  }

  const dataToUpdate = filterObject(req.body, ...allowedFields);
  const requestedStatus = Object.prototype.hasOwnProperty.call(dataToUpdate, 'status') ? String(dataToUpdate.status) : undefined;
  if (Object.prototype.hasOwnProperty.call(dataToUpdate, 'status')) delete dataToUpdate.status;
  // Validar título si viene en actualización
  if (Object.prototype.hasOwnProperty.call(dataToUpdate, 'title')) {
    if (typeof dataToUpdate.title !== 'string' || dataToUpdate.title.trim() === '') {
      return res.status(400).json({
        status: 'fail',
        error: { code: 'INVALID_TITLE', message: 'El campo "title" es obligatorio y no puede estar vacío.' }
      });
    }
  }
  // Normalizar completedAt si viene en actualización (solo admin)
  if ('completedAt' in dataToUpdate) {
    if (typeof dataToUpdate.completedAt === 'string') {
      if (dataToUpdate.completedAt.trim() === '') {
        delete dataToUpdate.completedAt;
      } else {
        const d = new Date(dataToUpdate.completedAt);
        if (isNaN(d.getTime())) {
          delete dataToUpdate.completedAt;
        } else {
          dataToUpdate.completedAt = d;
        }
      }
    }
  }
  const art = await Artwork.findOne({ _id: req.params.id, deletedAt: null })
    .populate({ path: 'artist', select: 'name +email' });
  if (!art) return next(new AppError('Obra no encontrada o está en la papelera.', 404));

  // ---- Precio (si viene) ----
  if ('amount' in dataToUpdate && dataToUpdate.amount !== '' && dataToUpdate.amount !== undefined) {
    art.price_cents = toCentsOrThrow(dataToUpdate.amount, 'amount');
    delete dataToUpdate.amount;
  } else if ('price_cents' in dataToUpdate) {
    const parsed = parseInt(dataToUpdate.price_cents, 10);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return next(new AppError('"price_cents" debe ser un entero no negativo.', 400));
    }
    art.price_cents = parsed;
    delete dataToUpdate.price_cents;
  }

  // Si viene una nueva imagen, reemplaza la anterior sin validar aspecto
  if (req.file) {
    let imageResult;
    if (req.file.path) {
      imageResult = await upload(req.file.path);
    } else if (req.file.buffer) {
      const { uploadBuffer } = require('@utils/cloudinaryImage');
      imageResult = await uploadBuffer(req.file.buffer);
    }
    try { if (art.imagePublicId) await deleteImage(art.imagePublicId); } catch {}
    art.imageUrl = imageResult.secure_url;
    art.imagePublicId = imageResult.public_id;
    art.imageWidth_px = imageResult.width;
    art.imageHeight_px = imageResult.height;
    // (3) Si hay un array de images, actualiza también la galería
    if (Array.isArray(art.images)) {
      if (!art.images.includes(art.imageUrl)) {
        art.images.unshift(art.imageUrl);
      }
    } else {
      art.images = [art.imageUrl];
    }
  }
  // Si NO suben imagen nueva pero cambian width_cm/height_cm y hay px guardados
  else if ((dataToUpdate.width_cm || dataToUpdate.height_cm) && art.imageWidth_px && art.imageHeight_px) {
    const widthCm = Number(dataToUpdate.width_cm ?? art.width_cm);
    const heightCm = Number(dataToUpdate.height_cm ?? art.height_cm);
    const imgW = art.imageWidth_px;
    const imgH = art.imageHeight_px;
    const tolerance = Number(process.env.ASPECT_TOLERANCE) || 0.03;
    const padBg = process.env.CLOUDINARY_PAD || 'white';
    const aspect = verifyAspect({ widthCm, heightCm, imgW, imgH, tolerance });
    if (false) {
      const payload = buildAspectErrorPayload({ widthCm, heightCm, imgW, imgH, secureUrl: art.imageUrl, tolerance, padBg });
      return res.status(400).json({ status: 'fail', error: payload });
    }
    // Si es pad/fill, podrías actualizar la URL, pero solo si lo deseas
  }

  // (3) Si el admin envía un array de images, actualiza la galería
  if (hasRole(req.user, 'admin') && Array.isArray(dataToUpdate.images)) {
    art.images = arrayUnique([art.imageUrl, ...dataToUpdate.images.filter(Boolean)]);
    delete dataToUpdate.images;
  }

  // Asignar el resto de cambios primero (sin status)
  Object.assign(art, dataToUpdate);

  // Una obra publicada no puede quedarse sin un dato obligatorio al editarla
  // (solo se revisan los campos que vienen en esta edición, para no bloquear obras antiguas)
  if (art.status === 'published' && !requestedStatus) {
    const { missing } = publishBlockers(art);
    const removed = missing.filter((f) => Object.prototype.hasOwnProperty.call(dataToUpdate, f));
    if (removed.length) {
      return planLimitResponse(res, publishBlockersError(art));
    }
  }

  // Si el admin solicitó cambio de estado, manejar transiciones (sin límites de plan)
  let alreadySaved = false;
  if (hasRole(req.user, 'admin') && requestedStatus) {
    if (!Artwork.STATUS.includes(requestedStatus)) {
      return next(new AppError('Estado solicitado inválido.', 400));
    }

    if (requestedStatus === 'trashed') {
      await art.moveToTrash(req.user._id);
      alreadySaved = true;
    } else if (requestedStatus === 'unpublished') {
      if (art.deletedAt) await art.restore();
      else await art.unpublish();
      alreadySaved = true;
    } else if (requestedStatus === 'published') {
      const blockErr = publishBlockersError(art);
      if (blockErr && blockErr.code === 'MISSING_FIELDS') return planLimitResponse(res, blockErr);
      if (art.deletedAt) { art.deletedAt = undefined; art.deletedBy = undefined; }
      await art.publish();
      alreadySaved = true;
    }
  }

  // Guardar si no se guardó ya dentro de una transición especial
  if (!alreadySaved) {
    await art.save({ validateModifiedOnly: true });
  }

  sendResponse(res, art, 'Obra actualizada correctamente.');
});

/* ------------------------------------------------------------------ */
/*  Papelera (soft-delete)                                            */
/* ------------------------------------------------------------------ */

/** PATCH /:id/trash  → mueve a papelera (TTL 30 días) */
exports.moveToTrash = catchAsync(async (req, res, next) => {
  const artwork = await Artwork.findById(req.params.id);
  if (!artwork) return res.status(404).json({ message: 'Obra no encontrada.' });

  if (checkAlreadyInStatus(res, artwork, 'trashed', 'La obra ya está en la papelera.')) return;

  await artwork.moveToTrash(req.user._id);

  sendResponse(res, artwork, 'La obra fue movida a la papelera correctamente.');
});

exports.restoreArtwork = catchAsync(async (req, res, next) => {
  if (!isValidObjectId(req.params.id)) {
    return next(new AppError('ID de obra inválido.', 400));
  }
  const art = await Artwork.findById(req.params.id);
  if (!art) return next(new AppError('Obra no encontrada.', 404));

  if (!art.deletedAt) return sendResponse(res, art, 'La obra no está en la papelera.');

  if (!bypassesLimits(req.user)) {
    const limitErr = await checkCanCreateUnpublished(Artwork, art.artist);
    if (limitErr) return planLimitResponse(res, limitErr);
  }

  await art.restore();
  sendResponse(res, art, 'La obra fue restaurada y quedó sin publicar.');
});

/* ------------------------------------------------------------------ */
/*  Publicación (artista dueño o admin)                               */
/* ------------------------------------------------------------------ */

async function findActiveArtwork(id) {
  if (!isValidObjectId(id)) return null;
  return Artwork.findOne({ _id: id, deletedAt: null })
    .populate({ path: 'artist', select: 'name +email' });
}

function artistIdOf(art) {
  return (art.artist && art.artist._id) || art.artist;
}

/** PATCH /:id/publish  unpublished → published */
exports.publishArtwork = catchAsync(async (req, res, next) => {
  const art = await findActiveArtwork(req.params.id);
  if (!art) return next(new AppError('Obra no encontrada.', 404));
  if (art.status === 'published') return sendResponse(res, art, 'La obra ya está publicada.');

  const blockErr = publishBlockersError(art);
  if (blockErr) return planLimitResponse(res, blockErr);

  if (!bypassesLimits(req.user)) {
    const limitErr = await checkCanPublish(Artwork, artistIdOf(art), art._id);
    if (limitErr) return planLimitResponse(res, limitErr);
  }

  await art.publish();
  sendResponse(res, art, 'La obra fue publicada.');
});

/** PATCH /:id/unpublish  published → unpublished */
exports.unpublishArtwork = catchAsync(async (req, res, next) => {
  const art = await findActiveArtwork(req.params.id);
  if (!art) return next(new AppError('Obra no encontrada.', 404));
  if (art.status === 'unpublished') return sendResponse(res, art, 'La obra ya está sin publicar.');

  await art.unpublish();
  sendResponse(res, art, 'La obra ya no está publicada.');
});

/* ------------------------------------------------------------------ */
/*  Selección Ox                                                      */
/* ------------------------------------------------------------------ */

async function notifyArtist(req, art, type, note = '') {
  if (!art.artist || !art.artist.email) return;
  try {
    const artworkUrl = buildArtworkPublicUrl(req, art);
    const payload = { type, artistName: art.artist.name, artworkTitle: art.title, note, artworkUrl };
    await sendMail({
      to: art.artist.email,
      subject: curationSubject(type),
      text: curationText(payload),
      html: curationHtml(payload)
    });
  } catch (err) {
    try { console.error(`Error enviando email (${type}):`, err.message); } catch (_) {}
  }
}

function readNote(req) {
  const raw = req.body && (req.body.note ?? req.body.reason);
  return typeof raw === 'string' ? raw.trim() : '';
}

/** PATCH /:id/curation-request  el artista postula su obra (dueño) */
exports.requestCuration = catchAsync(async (req, res, next) => {
  const art = await findActiveArtwork(req.params.id);
  if (!art) return next(new AppError('Obra no encontrada.', 404));

  if (art.status !== 'published' || art.hiddenByAdmin) {
    return next(new AppError('Solo puedes postular obras publicadas.', 400));
  }
  if (art.curated) return sendResponse(res, art, 'La obra ya forma parte de Selección Ox.');
  if (art.curationRequest && art.curationRequest.status === 'pending') {
    return sendResponse(res, art, 'La obra ya está postulada.');
  }

  // Una misma obra se puede postular una vez por mes
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const lastRequest = art.curationRequest && art.curationRequest.requestedAt;
  if (lastRequest && lastRequest >= monthStart) {
    return next(new AppError('Ya postulaste esta obra este mes. Podrás volver a hacerlo el próximo mes.', 400));
  }

  if (!bypassesLimits(req.user)) {
    const limitErr = await checkCanRequestCuration(Artwork, artistIdOf(art), now);
    if (limitErr) return planLimitResponse(res, limitErr);
  }

  await art.requestCuration();
  sendResponse(res, art, 'Tu obra fue postulada a Selección Ox.');
});

/** PATCH /:id/curate  admin agrega la obra a Selección Ox */
exports.curateArtwork = catchAsync(async (req, res, next) => {
  const art = await findActiveArtwork(req.params.id);
  if (!art) return next(new AppError('Obra no encontrada.', 404));
  if (art.status !== 'published' || art.hiddenByAdmin) {
    return next(new AppError('Solo se pueden seleccionar obras publicadas y visibles.', 400));
  }
  if (art.curated) return sendResponse(res, art, 'La obra ya forma parte de Selección Ox.');

  await art.curate(req.user._id || req.user.id);
  await notifyArtist(req, art, 'curated', readNote(req));
  sendResponse(res, art, 'La obra fue agregada a Selección Ox.');
});

/** PATCH /:id/curation-decline  admin rechaza la postulación */
exports.declineCuration = catchAsync(async (req, res, next) => {
  const art = await findActiveArtwork(req.params.id);
  if (!art) return next(new AppError('Obra no encontrada.', 404));
  if (!art.curationRequest || art.curationRequest.status !== 'pending') {
    return next(new AppError('La obra no tiene una postulación pendiente.', 400));
  }
  const note = readNote(req);
  if (note.length > MAX_NOTE_LENGTH) {
    return next(new AppError(`La nota no puede superar ${MAX_NOTE_LENGTH} caracteres.`, 400));
  }

  await art.declineCuration(req.user._id || req.user.id, note);
  await notifyArtist(req, art, 'declined', note);
  sendResponse(res, art, 'La postulación fue rechazada.');
});

/** PATCH /:id/uncurate  admin saca la obra de Selección Ox */
exports.uncurateArtwork = catchAsync(async (req, res, next) => {
  const art = await findActiveArtwork(req.params.id);
  if (!art) return next(new AppError('Obra no encontrada.', 404));
  await art.uncurate();
  sendResponse(res, art, 'La obra salió de Selección Ox.');
});

/* ------------------------------------------------------------------ */
/*  Moderación (admin)                                                */
/* ------------------------------------------------------------------ */

/** PATCH /:id/hide  oculta la obra aunque esté publicada */
exports.hideArtwork = catchAsync(async (req, res, next) => {
  const art = await findActiveArtwork(req.params.id);
  if (!art) return next(new AppError('Obra no encontrada.', 404));
  const reason = readNote(req);
  if (reason.length > MAX_NOTE_LENGTH) {
    return next(new AppError(`La razón no puede superar ${MAX_NOTE_LENGTH} caracteres.`, 400));
  }
  if (art.hiddenByAdmin) return sendResponse(res, art, 'La obra ya está oculta.');

  await art.hide(req.user._id || req.user.id, reason);
  await notifyArtist(req, art, 'hidden', reason);
  sendResponse(res, art, 'La obra fue ocultada.');
});

/** PATCH /:id/unhide */
exports.unhideArtwork = catchAsync(async (req, res, next) => {
  const art = await findActiveArtwork(req.params.id);
  if (!art) return next(new AppError('Obra no encontrada.', 404));
  await art.unhide();
  sendResponse(res, art, 'La obra vuelve a ser visible.');
});

/* ------------------------------------------------------------------ */
/*  Obtener obras por estado                                          */
/* ------------------------------------------------------------------ */

exports.getArtworksByStatus = catchAsync(async (req, res, next) => {
  const { status } = req.params;
  if (!QUERYABLE_STATUS.includes(status)) {
    return next(new AppError('El estado solicitado es inválido.', 400));
  }

  let filter = { status, deletedAt: null };

  // Si no es admin, solo puede ver sus propias obras
  if (!hasRole(req.user, 'admin')) {
    filter.artist = req.user.id;
  }

  const artworks = await Artwork.find(filter).populate('artist exhibitions');
  sendResponse(res, artworks, `Obras con estado: ${status}.`);
});

exports.getPublicArtwork = catchAsync(async (req, res, next) => {
  if (!isValidObjectId(req.params.id)) {
    return next(new AppError('ID de obra inválido.', 400));
  }
  const art = await Artwork.findOne({
    _id: req.params.id,
    ...Artwork.PUBLIC_FILTER
  }).populate('artist exhibitions');
  if (!art) return next(new AppError('Obra no encontrada o no publicada.', 404));

  sendResponse(res, art, 'Detalle de la obra.');
});
