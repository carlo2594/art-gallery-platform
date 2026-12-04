const { PLANS } = require('@config/plans');
const PAID_PLANS = Object.keys(PLANS).filter((id) => id !== 'free');

/**
 * Utility para obtener artistas que tienen obras publicadas
 * Centraliza la lógica de aggregation para reutilización en múltiples controladores
 */

/**
 * Construye el pipeline base para obtener artistas con obras publicadas
 * @param {string} search - Término de búsqueda (opcional)
 * @returns {Array} Pipeline de aggregation de MongoDB
 */
function buildArtistsWithArtworksPipeline(search = '') {
  const pipeline = [
    // Match solo usuarios que son artistas (considerando legacy `role`)
    { $match: { $or: [{ roles: 'artist' }, { role: 'artist' }] } }
  ];

  // Aplicar filtros de búsqueda si existen
  if (search && search.trim()) {
    pipeline.push({
      $match: {
        $or: [
          { name: { $regex: search.trim(), $options: 'i' } },
          { bio: { $regex: search.trim(), $options: 'i' } }
        ]
      }
    });
  }

  // Agregar el lookup y filtro de obras publicadas
  pipeline.push(
    // Lookup para contar obras publicadas de cada artista
    {
      $lookup: {
        from: 'artworks',
        let: { artistId: '$_id' },
        pipeline: [
          {
            $match: {
              $expr: { $eq: ['$artist', '$$artistId'] },
              status: 'published', hiddenByAdmin: false,
              deletedAt: null
            }
          },
          { $count: 'approvedCount' }
        ],
        as: 'artworkStats'
      }
    },
    
    // Gratis: mínimo de obras publicadas para aparecer (config/plans.js).
    // Pro/Fundador vigente: basta con 1 obra publicada.
    {
      $match: {
        'artworkStats.0.approvedCount': { $gt: 0 },
        $or: [
          { 'artworkStats.0.approvedCount': { $gte: PLANS.free.minPublishedForDirectory } },
          {
            plan: { $in: PAID_PLANS },
            $or: [{ planExpiresAt: null }, { planExpiresAt: { $gt: new Date() } }]
          }
        ]
      }
    },
    
    // Agregar el conteo de obras para uso posterior si es necesario
    {
      $addFields: {
        approvedArtworksCount: { $ifNull: [{ $arrayElemAt: ['$artworkStats.approvedCount', 0] }, 0] }
      }
    },
    
    // Remover el campo temporal
    { $unset: 'artworkStats' }
  );

  return pipeline;
}

/**
 * Obtiene el conteo total de artistas con obras publicadas
 * @param {Object} UserModel - Modelo de usuario de Mongoose
 * @param {string} search - Término de búsqueda (opcional)
 * @returns {Promise<number>} Número total de artistas
 */
async function countArtistsWithArtworks(UserModel, search = '') {
  const pipeline = buildArtistsWithArtworksPipeline(search);
  pipeline.push({ $count: 'total' });
  
  const result = await UserModel.aggregate(pipeline);
  return result[0]?.total || 0;
}

/**
 * Obtiene artistas con obras publicadas con paginación y ordenamiento
 * @param {Object} UserModel - Modelo de usuario de Mongoose
 * @param {string} search - Término de búsqueda (opcional)
 * @param {Object} sort - Objeto de ordenamiento de MongoDB
 * @param {number} skip - Número de documentos a saltar
 * @param {number} limit - Número máximo de documentos a devolver
 * @returns {Promise<Array>} Array de artistas
 */
async function getArtistsWithArtworks(UserModel, search = '', sort = { name: 1 }, skip = 0, limit = 15) {
  const pipeline = buildArtistsWithArtworksPipeline(search);
  
  // Agregar sort, skip y limit
  pipeline.push(
    { $sort: sort },
    { $skip: skip },
    { $limit: limit },
    // Solo para la página actual: muestra de obras y exposiciones publicadas
    ...buildArtistShowcaseStages()
  );

  return await UserModel.aggregate(pipeline);
}

/**
 * Etapas que agregan a cada artista (ya paginado):
 * - previewArtworks: hasta 3 obras publicadas recientes (título, slug, imagen)
 * - exhibitionsCount: exposiciones publicadas que incluyen alguna de sus obras
 * Se agregan después de $limit para no recorrer artistas de otras páginas.
 * @returns {Array} Etapas de aggregation
 */
function buildArtistShowcaseStages() {
  return [
    {
      $lookup: {
        from: 'artworks',
        let: { artistId: '$_id' },
        pipeline: [
          { $match: { $expr: { $eq: ['$artist', '$$artistId'] }, status: 'published', hiddenByAdmin: false, deletedAt: null } },
          { $sort: { createdAt: -1 } },
          { $project: { _id: 1, title: 1, slug: 1, imageUrl: 1, exhibitions: 1 } }
        ],
        as: '_works'
      }
    },
    {
      $lookup: {
        from: 'exhibitions',
        let: {
          ids: {
            $reduce: {
              input: '$_works.exhibitions',
              initialValue: [],
              in: { $setUnion: ['$$value', { $ifNull: ['$$this', []] }] }
            }
          }
        },
        pipeline: [
          { $match: { $expr: { $in: ['$_id', '$$ids'] }, status: 'published', deletedAt: null } },
          { $count: 'n' }
        ],
        as: '_expos'
      }
    },
    {
      $addFields: {
        previewArtworks: {
          $map: {
            input: { $slice: ['$_works', 3] },
            as: 'w',
            in: { _id: '$$w._id', title: '$$w.title', slug: '$$w.slug', imageUrl: '$$w.imageUrl' }
          }
        },
        exhibitionsCount: { $ifNull: [{ $arrayElemAt: ['$_expos.n', 0] }, 0] }
      }
    },
    { $unset: ['_works', '_expos', 'password'] }
  ];
}

/**
 * Función combinada que obtiene tanto el total como los artistas paginados
 * @param {Object} UserModel - Modelo de usuario de Mongoose
 * @param {string} search - Término de búsqueda (opcional)
 * @param {Object} sort - Objeto de ordenamiento de MongoDB
 * @param {number} skip - Número de documentos a saltar
 * @param {number} limit - Número máximo de documentos a devolver
 * @returns {Promise<Object>} Objeto con { artists, total }
 */
async function getArtistsWithArtworksAndCount(UserModel, search = '', sort = { name: 1 }, skip = 0, limit = 15) {
  const [artists, total] = await Promise.all([
    getArtistsWithArtworks(UserModel, search, sort, skip, limit),
    countArtistsWithArtworks(UserModel, search)
  ]);

  return { artists, total };
}

module.exports = {
  buildArtistsWithArtworksPipeline,
  buildArtistShowcaseStages,
  countArtistsWithArtworks,
  getArtistsWithArtworks,
  getArtistsWithArtworksAndCount
};
