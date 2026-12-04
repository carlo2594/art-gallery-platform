// config/plans.js
// Fuente única de verdad para los planes de artista y sus límites.
// Para ajustar el modelo de negocio, cambia los números aquí; la lógica
// (middlewares, controladores, vistas) solo debe leer de este archivo.
//
// Convención: `null` significa "sin límite".

const PLAN_IDS = ['free', 'pro', 'founder'];
const DEFAULT_PLAN = 'free';

const PLANS = {
  free: {
    id: 'free',
    // Obras visibles en el perfil del artista
    maxPublished: 5,
    // Obras guardadas sin publicar (borradores)
    maxUnpublished: 3,
    // Fotos por obra, incluyendo la principal
    maxImagesPerArtwork: 1,
    // Postulaciones a "Selección Ox" por mes calendario
    curationRequestsPerMonth: 1,
    detailedStats: false,     // solo total de vistas
    customProfile: false,     // portada, bio larga, todas las redes, sitio web
    canApplyToExhibitions: false,
    priorityCuration: false,
    badge: null,
  },
  pro: {
    id: 'pro',
    maxPublished: 100,        // "ilimitado" con tope anti-abuso
    maxUnpublished: null,
    maxImagesPerArtwork: 5,
    curationRequestsPerMonth: 5,
    detailedStats: true,
    customProfile: true,
    canApplyToExhibitions: true,
    priorityCuration: true,
    badge: 'pro',
  },
};

// Plan Fundador: mismos beneficios que Pro, asignado a mano a los primeros
// artistas (sin pago). Se distingue solo por la insignia.
PLANS.founder = { ...PLANS.pro, id: 'founder', badge: 'founder' };

// Directorio de artistas (/artists): un artista aparece cuando tiene al menos
// 1 obra publicada aprobada por el admin (Selección Ox), en cualquier plan.
// Ver utils/artistsWithArtworks.js.

// Requisitos mínimos para publicar una obra (aplican a todos los planes).
// Es el control de calidad automático: no hay revisión humana para publicar.
const PUBLISH_REQUIREMENTS = {
  requiredFields: ['title', 'imageUrl', 'width_cm', 'height_cm', 'technique'],
  // Lado más largo mínimo de la imagen principal, en px (null = sin mínimo).
  // Solo se valida si conocemos las medidas de la imagen.
  minImageLongSidePx: 1200,
};

/**
 * Devuelve el id del plan vigente de un usuario.
 * Si el plan pagado venció (planExpiresAt en el pasado), cae a 'free'.
 */
function getEffectivePlanId(user, now = new Date()) {
  if (!user) return DEFAULT_PLAN;
  const id = PLAN_IDS.includes(user.plan) ? user.plan : DEFAULT_PLAN;
  if (id === DEFAULT_PLAN) return id;
  if (user.planExpiresAt && new Date(user.planExpiresAt) <= now) return DEFAULT_PLAN;
  return id;
}

/** Devuelve el objeto de límites del plan vigente del usuario. */
function getPlanForUser(user, now = new Date()) {
  return PLANS[getEffectivePlanId(user, now)];
}

/** true si `count` aún está por debajo del límite (null = sin límite). */
function isUnderLimit(limit, count) {
  if (limit === null || limit === undefined) return true;
  return Number(count) < Number(limit);
}

/** Cupo restante para un límite (null = sin límite). */
function remaining(limit, count) {
  if (limit === null || limit === undefined) return null;
  return Math.max(0, Number(limit) - Number(count));
}

module.exports = {
  PLAN_IDS,
  DEFAULT_PLAN,
  PLANS,
  PUBLISH_REQUIREMENTS,
  getEffectivePlanId,
  getPlanForUser,
  isUnderLimit,
  remaining,
};
