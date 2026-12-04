const mongoose = require("mongoose");

// Helper de normalización (quita tildes, pasa a minúsculas, recorta)
const norm = (s) =>
  (s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

// Estados de la obra (modelo sin revisión previa):
// - unpublished: solo la ve el artista (borrador)
// - published:   visible en el perfil del artista y en la sección Obras
// - trashed:     en papelera (soft delete)
// La curaduría ("Selección Ox") y la moderación van en campos aparte.
const STATUS = ["unpublished", "published", "trashed"];
const CURATION_REQUEST_STATUS = ["pending", "declined"];
const AVAILABILITY = [
  "for_sale",
  "reserved",
  "sold",
  "not_for_sale",
  "on_loan",
];
const THIRTY_DAYS = 60 * 60 * 24 * 30; // segundos

const roundDimension = (value) => {
  if (value === null || value === undefined || value === "") return value;
  const num = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(num)) return value;
  return Math.round(num * 100) / 100;
};

const artworkSchema = new mongoose.Schema(
  {
    /* ------ Basics ------ */
    title: {
      type: String,
      required: true,
      trim: true,
      minlength: [1, "El título debe tener al menos 1 caracter."],
      maxlength: [50, "El título no puede superar 50 caracteres."],
    },
    slug: { type: String }, // URL-friendly version of title (índice único definido explícitamente abajo)
    description: {
      type: String,
      trim: true,
      maxlength: [200, "La descripción no puede superar 200 caracteres."],
    },
    completedAt: { type: Date }, // Fecha en que el artista terminó la obra

    /* ------ Relations ------ */
    artist: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true, // (2) Indexación para búsquedas por artista
    },
    exhibitions: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Exhibition",
      },
    ],

    /* ------ Media & meta ------ */
    // Campos para imagen en Cloudinary
    imageUrl: {
      type: String,
      required: function () {
        return this.status === "published";
      },
    }, // URL pública
    imagePublicId: { type: String }, // ID de Cloudinary
    imageWidth_px: { type: Number }, // opcional
    imageHeight_px: { type: Number }, // opcional

    // (3) Galería de imágenes adicional
    // Incluye la imagen principal en la posición 0.
    // El máximo por obra depende del plan (config/plans.js → maxImagesPerArtwork).
    images: [{ type: String }],

    size: { type: String }, // texto derivado de width_cm/height_cm
    technique: { type: String },
    // (1) Validaciones adicionales para dimensiones y precio
    width_cm: {
      type: Number,
      required: function () {
        return this.status === "published";
      },
      min: 0.01,
      set: roundDimension,
    },
    height_cm: {
      type: Number,
      required: function () {
        return this.status === "published";
      },
      min: 0.01,
      set: roundDimension,
    },

    // --- Precio en USD (centavos) ---
    // Guarda siempre en centavos para evitar flotantes (ej. $3499.50 -> 349950)
    price_cents: {
      type: Number,
      min: 0,
      index: true,
    },

    // --- Disponibilidad y venta ---
    availability: {
      type: String,
      enum: AVAILABILITY,
      default: "not_for_sale",
      index: true,
    },
    soldAt: { type: Date },
    reservedUntil: { type: Date },
    sale: {
      price_cents: { type: Number, min: 0 },
      currency: { type: String, default: "USD" },
      buyerName: { type: String, trim: true },
      buyerEmail: { type: String, trim: true },
      channel: { type: String, enum: ["online", "gallery", "fair", "private"] },
      orderId: { type: String, trim: true },
    },

    // Campos normalizados para búsquedas/indexación
    title_norm: { type: String },
    type_norm: { type: String, index: true },
    technique_norm: { type: String, index: true },

    /* ------ Metrics (inmutables) ------ */
    views: { type: Number, default: 0 },
    favoritesCount: { type: Number, default: 0 },

    // Fecha de creación en inglés (formato largo)
    createdAt_en: { type: String },

    /* ------ Publicación ------ */
    status: { type: String, enum: STATUS, default: "unpublished", index: true },
    publishedAt: { type: Date },

    /* ------ Curaduría: "Selección Ox" ------ */
    // true = la obra aparece en la portada / exposiciones curadas
    curated: { type: Boolean, default: false, index: true },
    curatedAt: { type: Date },
    curatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    // Postulación del artista a Selección Ox (si fue aceptada, se limpia y curated = true)
    curationRequest: {
      status: { type: String, enum: CURATION_REQUEST_STATUS },
      requestedAt: { type: Date },
      reviewedAt: { type: Date },
      reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      note: {
        type: String,
        trim: true,
        maxlength: [300, "La nota no puede superar 300 caracteres."],
      },
    },

    /* ------ Moderación ------ */
    // Oculta por un admin: no se muestra aunque el artista la tenga publicada
    hiddenByAdmin: { type: Boolean, default: false, index: true },
    hiddenReason: {
      type: String,
      trim: true,
      maxlength: [300, "La razón no puede superar 300 caracteres."],
    },
    hiddenAt: { type: Date },
    hiddenBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },

    /* ------ Soft-delete (papelera) ------ */
    deletedAt: { type: Date, default: null },
    deletedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      select: false,
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

/* (2) Índices adicionales */
// Índice único para slug (para SEO y URLs amigables)
artworkSchema.index({ slug: 1 }, { unique: true, sparse: true });

// Índices básicos existentes
artworkSchema.index({ artist: 1, status: 1 });
artworkSchema.index({ favoritesCount: -1 });
artworkSchema.index({ exhibitions: 1 });
// Index para obras por exposición + visibilidad (acelera detalle y home)
artworkSchema.index({ exhibitions: 1, status: 1, deletedAt: 1, createdAt: -1 });

// Nuevos índices compuestos optimizados para viewsController
// 1. Índice principal para consultas de obras aprobadas (getArtworks, getSearchResults)
artworkSchema.index({ status: 1, deletedAt: 1, createdAt: -1 });

// 2. Índice para filtros combinados en búsquedas
artworkSchema.index({
  status: 1,
  deletedAt: 1,
  technique_norm: 1,
  type_norm: 1,
  price_cents: 1,
});

// 3. Índice crítico para getArtistDetail - consultas por artista
artworkSchema.index({
  artist: 1,
  status: 1,
  deletedAt: 1,
  createdAt: -1,
});

// 4. Índice para filtros de dimensiones
artworkSchema.index({
  status: 1,
  deletedAt: 1,
  width_cm: 1,
  height_cm: 1,
});

// 5. Índice para ordenamiento por popularidad (getHome)
artworkSchema.index({
  deletedAt: 1,
  views: -1,
});

// 6. Índice para agregaciones de técnicas y precios
artworkSchema.index({
  status: 1,
  deletedAt: 1,
  technique: 1,
});

// 7. Índices para disponibilidad y ventas
artworkSchema.index({
  availability: 1,
  status: 1,
  deletedAt: 1,
  createdAt: -1,
});
artworkSchema.index({ availability: 1, price_cents: 1 });
// Selección Ox: portada y exposiciones curadas
artworkSchema.index({
  curated: 1,
  status: 1,
  hiddenByAdmin: 1,
  deletedAt: 1,
  createdAt: -1,
});
// Cola de postulaciones para el admin y conteo mensual por artista
artworkSchema.index({ "curationRequest.status": 1, "curationRequest.requestedAt": 1 });
artworkSchema.index({ artist: 1, "curationRequest.requestedAt": -1 });
// Index para búsqueda por título normalizado (admin)
artworkSchema.index({ title_norm: 1 });

/* Índices existentes */
artworkSchema.index({ deletedAt: 1 }, { expireAfterSeconds: THIRTY_DAYS }); // TTL: purga 30 días después de ir a la papelera
artworkSchema.index({ type_norm: 1, technique_norm: 1 });

/* ====== Virtuals ====== */
// Lectura conveniente del precio en dólares (USD)
artworkSchema.virtual("price").get(function () {
  if (typeof this.price_cents !== "number") return null;
  return this.price_cents / 100;
});

// (6) Virtual para aspect ratio
artworkSchema.virtual("aspectRatio").get(function () {
  if (
    typeof this.width_cm === "number" &&
    typeof this.height_cm === "number" &&
    this.height_cm !== 0
  ) {
    return this.width_cm / this.height_cm;
  }
  return null;
});

/* (6) Virtual para nombre del artista si está populado */
artworkSchema.virtual("artistName").get(function () {
  if (this.populated("artist") && this.artist && this.artist.name) {
    return this.artist.name;
  }
  return undefined;
});

/* ====== Métodos de Publicación (artista) ====== */
// Los límites del plan se validan en el controlador/middleware antes de llamar estos métodos.

artworkSchema.methods.publish = function () {
  if (this.status === "trashed") return this;
  this.status = "published";
  if (!this.publishedAt) this.publishedAt = new Date();
  return this.save();
};

artworkSchema.methods.unpublish = function () {
  if (this.status === "trashed") return this;
  this.status = "unpublished";
  // Una obra no publicada no puede estar en la vitrina curada
  this.curated = false;
  // Cancela una postulación pendiente, pero conserva requestedAt para que
  // siga contando en el cupo mensual del plan.
  if (this.curationRequest && this.curationRequest.status === "pending") {
    this.curationRequest.status = undefined;
  }
  return this.save({ validateBeforeSave: false });
};

/* ====== Métodos de Curaduría: Selección Ox ====== */

// artista: postular la obra (debe estar publicada).
// El cupo mensual se cuenta por requestedAt (una por obra); el controlador debe
// impedir volver a postular una obra que ya se postuló en el mes en curso.
artworkSchema.methods.requestCuration = function () {
  if (this.curated) return this;
  if (this.curationRequest && this.curationRequest.status === "pending") return this;
  this.curationRequest = { status: "pending", requestedAt: new Date() };
  return this.save();
};

// admin: aceptar (desde una postulación o directo)
artworkSchema.methods.curate = function (adminId) {
  this.curated = true;
  this.curatedAt = new Date();
  this.curatedBy = adminId;
  if (this.curationRequest && this.curationRequest.requestedAt) {
    this.curationRequest.status = undefined;
    this.curationRequest.reviewedAt = new Date();
    this.curationRequest.reviewedBy = adminId;
  }
  return this.save();
};

// admin: rechazar postulación
artworkSchema.methods.declineCuration = function (adminId, note = "") {
  const prev = this.curationRequest || {};
  this.curationRequest = {
    requestedAt: prev.requestedAt,
    status: "declined",
    reviewedAt: new Date(),
    reviewedBy: adminId,
    note,
  };
  return this.save();
};

// admin: sacar de Selección Ox
artworkSchema.methods.uncurate = function () {
  this.curated = false;
  this.curatedAt = undefined;
  this.curatedBy = undefined;
  return this.save();
};

/* ====== Métodos de Moderación (admin) ====== */

artworkSchema.methods.hide = function (adminId, reason = "") {
  this.hiddenByAdmin = true;
  this.hiddenReason = reason;
  this.hiddenAt = new Date();
  this.hiddenBy = adminId;
  this.curated = false;
  return this.save({ validateBeforeSave: false });
};

artworkSchema.methods.unhide = function () {
  this.hiddenByAdmin = false;
  this.hiddenReason = undefined;
  this.hiddenAt = undefined;
  this.hiddenBy = undefined;
  return this.save({ validateBeforeSave: false });
};

/* ====== Métodos de Trash ====== */

// mover a papelera (soft delete)
artworkSchema.methods.moveToTrash = function (userId) {
  if (this.status === "trashed") return this;
  this.deletedAt = new Date();
  this.deletedBy = userId;
  this.status = "trashed";
  this.curated = false;
  // Evitar validaciones de campos requeridos (imagen, dimensiones, precio) al mandar a papelera
  return this.save({ validateBeforeSave: false });
};

// restaurar desde papelera (vuelve como no publicada)
artworkSchema.methods.restore = function () {
  if (!this.deletedAt) return this;
  this.deletedAt = undefined;
  this.deletedBy = undefined;
  this.status = "unpublished";
  return this.save({ validateBeforeSave: false });
};

/* ====== Métodos de Disponibilidad ====== */

artworkSchema.methods.markSold = function (opts = {}) {
  this.availability = "sold";
  this.soldAt = new Date();
  this.sale = {
    price_cents:
      typeof opts.price_cents === "number"
        ? Math.max(0, Math.round(opts.price_cents))
        : this.price_cents,
    currency: opts.currency || "USD",
    buyerName: opts.buyerName,
    buyerEmail: opts.buyerEmail,
    channel: opts.channel,
    orderId: opts.orderId,
  };
  return this.save();
};

artworkSchema.methods.reserve = function (untilDate) {
  this.availability = "reserved";
  this.reservedUntil =
    untilDate instanceof Date ? untilDate : new Date(untilDate);
  return this.save();
};

artworkSchema.methods.unreserve = function () {
  this.availability = "for_sale";
  this.reservedUntil = undefined;
  return this.save();
};

artworkSchema.methods.setNotForSale = function () {
  this.availability = "not_for_sale";
  return this.save();
};

artworkSchema.methods.setOnLoan = function () {
  this.availability = "on_loan";
  return this.save();
};

/* ====== Estáticos ====== */

// Filtros reutilizables de visibilidad (usar estos en controladores/utils)
const PUBLIC_FILTER = Object.freeze({
  status: "published",
  hiddenByAdmin: false,
  deletedAt: null,
});
const CURATED_FILTER = Object.freeze({ ...PUBLIC_FILTER, curated: true });

// Perfil del artista y sección Obras: publicadas, no ocultas, no en papelera
artworkSchema.statics.findPublic = function (filter = {}) {
  return this.find({ ...PUBLIC_FILTER, ...filter });
};

// Portada y exposiciones: solo Selección Ox
artworkSchema.statics.findCurated = function (filter = {}) {
  return this.find({ ...CURATED_FILTER, ...filter });
};

// Cuenta obras de un artista por estado (para validar límites del plan)
artworkSchema.statics.countByArtistAndStatus = function (artistId, status) {
  return this.countDocuments({ artist: artistId, status, deletedAt: null });
};

// Postulaciones a Selección Ox de un artista en el mes calendario actual
artworkSchema.statics.countCurationRequestsThisMonth = function (artistId, now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  return this.countDocuments({
    artist: artistId,
    "curationRequest.requestedAt": { $gte: start },
  });
};

// Buscar por rango de precio en USD (min/max en dólares)
artworkSchema.statics.findByPriceRange = function ({
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
} = {}) {
  const centsMin = Math.round(min * 100);
  const centsMax = Math.round(max * 100);
  return this.find({ price_cents: { $gte: centsMin, $lte: centsMax } });
};

// Recalcula el contador de favoritos para una obra
artworkSchema.statics.recalculateFavoritesCount = async function (artworkId) {
  const Favorite = require("@models/favoriteModel");
  const count = await Favorite.countDocuments({ artwork: artworkId });
  await this.findByIdAndUpdate(artworkId, { favoritesCount: count });
  return count;
};

/* ====== Hooks ====== */

// Función para generar slug único
function generateSlug(title) {
  return title
    .toString()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // remover acentos
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9 -]/g, "") // remover caracteres especiales
    .replace(/\s+/g, "-") // espacios a guiones
    .replace(/-+/g, "-") // múltiples guiones a uno
    .replace(/^-|-$/g, ""); // remover guiones al inicio y final
}

artworkSchema.pre("save", async function (next) {
  // Generar slug si es nuevo documento o cambió el título
  if (this.isNew || this.isModified("title")) {
    let baseSlug = generateSlug(this.title);
    let slug = baseSlug;
    let counter = 1;

    // Verificar unicidad del slug
    while (await this.constructor.findOne({ slug, _id: { $ne: this._id } })) {
      slug = `${baseSlug}-${counter}`;
      counter++;
    }

    this.slug = slug;
  }

  // Derivar size si hay medidas
  if (typeof this.width_cm === "number" && typeof this.height_cm === "number") {
    this.size = `${this.height_cm} x ${this.width_cm} cm`;
  }
  // Normalizar facetas
  this.title_norm = norm(this.title);
  // `type` no es un campo del esquema: solo recalcular type_norm si viene un tipo,
  // para no borrar el type_norm guardado al editar o publicar una obra.
  if (typeof this.type === "string" && this.type.trim()) this.type_norm = norm(this.type);
  this.technique_norm = norm(this.technique);

  // Asegurar entero y no-negativo para el precio
  if (typeof this.price_cents === "number") {
    this.price_cents = Math.max(0, Math.round(this.price_cents));
  }

  // Calcular fecha de creación en inglés (ej: September 25, 2025)
  if (this.createdAt) {
    const date = new Date(this.createdAt);
    this.createdAt_en = date.toLocaleDateString("en-US", {
      year: "numeric",
      month: "long",
      day: "numeric",
    });
  }

  next();
});

/* ====== Hooks to resync exhibition participants ====== */
// Mark if we should resync participants when visibility changes
artworkSchema.pre("save", function (next) {
  try {
    this._shouldResyncExhibitions = !!(
      this.isModified("status") ||
      this.isModified("deletedAt") ||
      this.isModified("hiddenByAdmin")
    );
  } catch (_) {
    this._shouldResyncExhibitions = false;
  }
  next();
});

artworkSchema.post("save", async function (doc, next) {
  // If status/deletedAt changed, recompute participants for linked exhibitions
  try {
    if (!this._shouldResyncExhibitions) return next();
    const Exhibition = require("@models/exhibitionModel");
    const ArtworkModel = this.constructor;
    const exIds = Array.from(
      new Set((doc.exhibitions || []).map((id) => String(id)))
    );
    if (!exIds.length) return next();

    const exhibitions = await Exhibition.find({ _id: { $in: exIds } });
    for (const ex of exhibitions) {
      const artIds = Array.from(
        new Set((ex.artworks || []).map((id) => String(id)))
      );
      let artistIds = [];
      if (artIds.length) {
        // Only artists from visible artworks
        artistIds = await ArtworkModel.find({
          _id: { $in: artIds },
          ...PUBLIC_FILTER,
        }).distinct("artist");
      }
      const artistSet = new Set(
        (artistIds || []).filter(Boolean).map((x) => String(x))
      );
      const existing = Array.isArray(ex.participants) ? ex.participants : [];
      const keepNonArtist = existing.filter(
        (p) => String((p && p.role) || "").toLowerCase() !== "artista"
      );
      const newArtistParticipants = Array.from(artistSet).map((uid) => ({
        user: uid,
        role: "artista",
      }));
      ex.participants = [...keepNonArtist, ...newArtistParticipants];
      await ex.save({ validateModifiedOnly: true });
    }
    return next();
  } catch (err) {
    try {
      console.error("artwork post-save resync participants error:", err);
    } catch (_) {}
    return next();
  }
});

const Artwork = mongoose.model("Artwork", artworkSchema);
// Constantes accesibles desde el modelo (Artwork.PUBLIC_FILTER, etc.)
Artwork.STATUS = STATUS;
Artwork.PUBLIC_FILTER = PUBLIC_FILTER;
Artwork.CURATED_FILTER = CURATED_FILTER;

module.exports = Artwork;
