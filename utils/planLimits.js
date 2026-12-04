// utils/planLimits.js
// Validaciones de límites del plan de artista (ver config/plans.js).
// Cada función devuelve null si la acción está permitida, o un objeto
// { code, message, limit } listo para responder con planLimitResponse().

const { getPlanForUser, isUnderLimit, PUBLISH_REQUIREMENTS } = require('@config/plans');
const { hasRole } = require('@utils/roleUtils');

const FIELD_LABELS = {
  title: 'título',
  imageUrl: 'imagen',
  width_cm: 'ancho',
  height_cm: 'alto',
  technique: 'técnica',
};

/** Carga el usuario con los campos de plan. */
async function loadPlanOwner(userId) {
  const User = require('@models/userModel');
  const user = await User.findById(userId).select('name plan planExpiresAt +roles').lean();
  return { user, plan: getPlanForUser(user) };
}

/** Los admins no tienen límites de plan cuando actúan sobre obras. */
function bypassesLimits(actor) {
  return hasRole(actor, 'admin');
}

/** Campos que faltan para poder publicar (o calidad de imagen insuficiente). */
function publishBlockers(art) {
  const missing = [];
  for (const field of PUBLISH_REQUIREMENTS.requiredFields) {
    const v = art[field];
    const empty = v === undefined || v === null || (typeof v === 'string' && v.trim() === '') ||
      ((field === 'width_cm' || field === 'height_cm') && !(Number(v) > 0));
    if (empty) missing.push(field);
  }
  const minSide = PUBLISH_REQUIREMENTS.minImageLongSidePx;
  const w = Number(art.imageWidth_px);
  const h = Number(art.imageHeight_px);
  const lowRes = Boolean(minSide && w > 0 && h > 0 && Math.max(w, h) < minSide);
  return { missing, lowRes, minSide };
}

function publishBlockersError(art) {
  const { missing, lowRes, minSide } = publishBlockers(art);
  if (missing.length) {
    return {
      status: 400,
      code: 'MISSING_FIELDS',
      message: `Completa estos datos antes de publicar: ${missing.map((f) => FIELD_LABELS[f] || f).join(', ')}.`,
      missing,
    };
  }
  if (lowRes) {
    return {
      status: 400,
      code: 'LOW_RESOLUTION',
      message: `La imagen es muy pequeña. El lado más largo debe medir al menos ${minSide} px.`,
      minSide,
    };
  }
  return null;
}

/** ¿Puede el artista publicar una obra más? */
async function checkCanPublish(Artwork, artistId, excludeArtworkId) {
  const { plan } = await loadPlanOwner(artistId);
  const filter = { artist: artistId, status: 'published', deletedAt: null };
  if (excludeArtworkId) filter._id = { $ne: excludeArtworkId };
  const count = await Artwork.countDocuments(filter);
  if (isUnderLimit(plan.maxPublished, count)) return null;
  return {
    status: 403,
    code: 'PLAN_LIMIT_PUBLISHED',
    message: `Tu plan permite ${plan.maxPublished} obras publicadas. Despublica alguna o pásate a Pro para publicar más.`,
    limit: plan.maxPublished,
    plan: plan.id,
  };
}

/** ¿Puede el artista guardar una obra no publicada más? */
async function checkCanCreateUnpublished(Artwork, artistId) {
  const { plan } = await loadPlanOwner(artistId);
  const count = await Artwork.countDocuments({ artist: artistId, status: 'unpublished', deletedAt: null });
  if (isUnderLimit(plan.maxUnpublished, count)) return null;
  return {
    status: 403,
    code: 'PLAN_LIMIT_UNPUBLISHED',
    message: `Tu plan permite ${plan.maxUnpublished} obras sin publicar. Publica o elimina alguna, o pásate a Pro.`,
    limit: plan.maxUnpublished,
    plan: plan.id,
  };
}

/** ¿Cabe esta cantidad de fotos en una obra? */
async function checkImagesCount(artistId, imagesCount) {
  const { plan } = await loadPlanOwner(artistId);
  if (imagesCount <= plan.maxImagesPerArtwork) return null;
  return {
    status: 403,
    code: 'PLAN_LIMIT_IMAGES',
    message: `Tu plan permite ${plan.maxImagesPerArtwork} foto(s) por obra.`,
    limit: plan.maxImagesPerArtwork,
    plan: plan.id,
  };
}

/** ¿Le quedan postulaciones a Selección Ox este mes? */
async function checkCanRequestCuration(Artwork, artistId, now = new Date()) {
  const { plan } = await loadPlanOwner(artistId);
  const count = await Artwork.countCurationRequestsThisMonth(artistId, now);
  if (isUnderLimit(plan.curationRequestsPerMonth, count)) return null;
  return {
    status: 403,
    code: 'PLAN_LIMIT_CURATION',
    message: `Ya usaste tus ${plan.curationRequestsPerMonth} postulación(es) a Selección Ox de este mes.`,
    limit: plan.curationRequestsPerMonth,
    plan: plan.id,
  };
}

/** Responde un error de límite con el formato { status, error: { code, message, ... } }. */
function planLimitResponse(res, err) {
  const { status = 403, ...error } = err;
  return res.status(status).json({ status: 'fail', error });
}

module.exports = {
  loadPlanOwner,
  bypassesLimits,
  publishBlockers,
  publishBlockersError,
  checkCanPublish,
  checkCanCreateUnpublished,
  checkImagesCount,
  checkCanRequestCuration,
  planLimitResponse,
};
