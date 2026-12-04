// routes/artworkRoutes.js
const express           = require('express');
const artworkController = require('@controllers/artworkController');
const requireUser       = require('@middlewares/requireUser');
const isOwner           = require('@middlewares/isOwner');
const restrictTo        = require('@middlewares/restrictTo');
const Artwork           = require('@models/artworkModel');
const multer            = require('multer');
const upload            = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
  fileFilter: (req, file, cb) => {
    if (!file || !file.mimetype) return cb(null, false);
    if (/^image\//i.test(file.mimetype)) return cb(null, true);
    cb(new Error('Tipo de archivo no permitido. Se requieren imágenes.'));
  }
});

const router = express.Router();

/* ------------------------------------------------------------------ */
/*  Nuevas Rutas                                                      */
/* ------------------------------------------------------------------ */

// Filtrar artworks por status 
router.get(
  '/status/:status',
  requireUser,
  artworkController.getArtworksByStatus
);

/* ------------------------------------------------------------------ */
/*  Lectura pública                                                    */
/* ------------------------------------------------------------------ */


router.get('/',    artworkController.getAllArtworks); // acepta req.query.status/include
router.get('/:id', artworkController.getPublicArtwork);
/* ------------------------------------------------------------------ */
/*  CRUD básico (usuario logueado)                                     */
/* ------------------------------------------------------------------ */
router.post(
  '/',
  requireUser,
  upload.single('image'),
  artworkController.createArtwork           // siempre inicia sin publicar
);

router.patch(
  '/:id',
  requireUser,
  isOwner(Artwork, 'artist'),               // dueño o admin
  upload.single('image'),
  artworkController.updateArtwork
);

/* ------------------------------------------------------------------ */
/*  Papelera (soft-delete)                                             */
/* ------------------------------------------------------------------ */

// Enviar a la papelera (PATCH /artworks/:id/trash) – dueño o admin
router.patch(
  '/:id/trash',
  requireUser,
  isOwner(Artwork, 'artist'),
  artworkController.moveToTrash
);

// Restaurar desde la papelera (queda sin publicar)
router.patch(
  '/:id/restore',
  requireUser,
  isOwner(Artwork, 'artist'),
  artworkController.restoreArtwork
);

/* ------------------------------------------------------------------ */
/*  Publicación (dueño o admin; aplica límites del plan)               */
/* ------------------------------------------------------------------ */

router.patch(
  '/:id/publish',
  requireUser,
  isOwner(Artwork, 'artist'),
  artworkController.publishArtwork
);

router.patch(
  '/:id/unpublish',
  requireUser,
  isOwner(Artwork, 'artist'),
  artworkController.unpublishArtwork
);

/* ------------------------------------------------------------------ */
/*  Selección Ox                                                       */
/* ------------------------------------------------------------------ */

// El artista postula su obra publicada (cupo mensual según plan)
router.patch(
  '/:id/curation-request',
  requireUser,
  isOwner(Artwork, 'artist'),
  artworkController.requestCuration
);

// Admin: aceptar, rechazar postulación o sacar de Selección Ox
router.patch('/:id/curate',           requireUser, restrictTo('admin'), artworkController.curateArtwork);
router.patch('/:id/curation-decline', requireUser, restrictTo('admin'), artworkController.declineCuration);
router.patch('/:id/uncurate',         requireUser, restrictTo('admin'), artworkController.uncurateArtwork);

/* ------------------------------------------------------------------ */
/*  Moderación (solo admin)                                            */
/* ------------------------------------------------------------------ */

router.patch('/:id/hide',   requireUser, restrictTo('admin'), artworkController.hideArtwork);
router.patch('/:id/unhide', requireUser, restrictTo('admin'), artworkController.unhideArtwork);

/* ------------------------------------------------------------------ */
/*  Gestión de Disponibilidad y Ventas                                */
/* ------------------------------------------------------------------ */

// Marcar como vendida (solo admin)
router.patch(
  '/:id/mark-sold',
  requireUser,
  restrictTo('admin'),
  artworkController.markArtworkSold
);

// Reservar obra (solo admin)
router.patch(
  '/:id/reserve',
  requireUser,
  restrictTo('admin'),
  artworkController.reserveArtwork
);

// Quitar reserva (solo admin)
router.patch(
  '/:id/unreserve',
  requireUser,
  restrictTo('admin'),
  artworkController.unreserveArtwork
);

// Marcar como no disponible para venta (solo admin)
router.patch(
  '/:id/not-for-sale',
  requireUser,
  restrictTo('admin'),
  artworkController.setNotForSale
);

// Marcar como en préstamo (solo admin)
router.patch(
  '/:id/on-loan',
  requireUser,
  restrictTo('admin'),
  artworkController.setOnLoan
);

// Volver a poner en venta (solo admin)
router.patch(
  '/:id/for-sale',
  requireUser,
  restrictTo('admin'),
  artworkController.setForSale
);

// Lectura privada: ver cualquier obra si eres dueño o admin
router.get(
  '/private/:id',
  requireUser,
  isOwner(Artwork, 'artist'),
  artworkController.getArtwork
);

module.exports = router;
