// scripts/migrateArtistPlans.js
// Migración al modelo sin revisión previa (Fases 1–2):
//
//   Obras:
//     approved                              -> published (+ publishedAt)
//     draft | submitted | under_review | rejected -> unpublished
//     trashed                               -> sin cambio
//     + curated (por defecto: las que estaban aprobadas entran a Selección Ox)
//     + hiddenByAdmin = false
//     - se elimina el subdocumento `review` (flujo viejo)
//   Usuarios:
//     + plan = 'free' donde no exista
//
// Por defecto es DRY-RUN: solo muestra lo que haría.
//
// Uso:
//   node scripts/migrateArtistPlans.js                 # simulación
//   node scripts/migrateArtistPlans.js --apply         # aplica cambios
//   node scripts/migrateArtistPlans.js --apply --no-curate-approved
//
// Con --apply, primero copia artworks y users a colecciones
// `<nombre>_backup_premigration_<fecha>` en la misma base. Para revertir:
//   en Atlas Data Explorer o mongosh, vaciar `artworks` y copiar de vuelta
//   el respaldo (db.artworks_backup_...aggregate([{ $out: 'artworks' }])).
//   Igual para users. Borra los respaldos cuando ya no los necesites.

require('module-alias/register');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const { PLANS } = require('@config/plans');

const ENV = (process.env.NODE_ENV || 'development').toLowerCase();
const rootDir = path.resolve(__dirname, '..');
const envPath = path.join(rootDir, `.env.${ENV}`);
if (fs.existsSync(envPath)) {
  require('dotenv').config({ path: envPath });
} else {
  require('dotenv').config();
}

const TAG = '[migrateArtistPlans]';
const OLD_UNPUBLISHED = ['draft', 'submitted', 'under_review', 'rejected'];

function parseArgs(argv) {
  const args = { apply: false, curateApproved: true };
  for (const a of argv.slice(2)) {
    if (a === '--apply') args.apply = true;
    else if (a === '--no-curate-approved') args.curateApproved = false;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv);
  const DB = process.env.DATABASE.replace('<db_password>', process.env.DATABASE_PASSWORD);
  const dbName = process.env.DB_NAME;

  console.log(`${TAG} Conectando a MongoDB (${ENV})...`);
  await mongoose.connect(DB, { dbName });
  console.log(`${TAG} Conectado. Modo: ${args.apply ? 'APLICAR' : 'DRY-RUN (no se cambia nada)'}`);

  // Se usan las colecciones directamente: el enum de `status` en el modelo ya
  // no acepta los valores viejos, así que Mongoose no serviría para leerlos.
  const artworks = mongoose.connection.collection('artworks');
  const users = mongoose.connection.collection('users');

  /* ---------- Diagnóstico ---------- */
  const byStatus = await artworks
    .aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }, { $sort: { _id: 1 } }])
    .toArray();
  console.log(`${TAG} Obras por estado actual:`);
  byStatus.forEach((r) => console.log(`   ${String(r._id).padEnd(14)} ${r.n}`));

  const usersWithoutPlan = await users.countDocuments({ plan: { $exists: false } });
  console.log(`${TAG} Usuarios sin plan: ${usersWithoutPlan}`);

  // Artistas que quedarían por encima del límite del plan Gratis
  const freeMax = PLANS.free.maxPublished;
  const overLimit = await artworks
    .aggregate([
      { $match: { status: 'approved', deletedAt: null } },
      { $group: { _id: '$artist', n: { $sum: 1 } } },
      { $match: { n: { $gt: freeMax } } },
      { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'u' } },
      { $project: { n: 1, name: { $arrayElemAt: ['$u.name', 0] } } },
      { $sort: { n: -1 } },
    ])
    .toArray();
  if (overLimit.length) {
    console.log(
      `${TAG} AVISO: ${overLimit.length} artista(s) tendrán más de ${freeMax} obras publicadas ` +
        `(límite Gratis). No se despublica nada; considera asignarles el plan 'founder':`
    );
    overLimit.forEach((r) => console.log(`   ${r.name || r._id}: ${r.n} obras`));
  }

  if (!args.apply) {
    console.log(`${TAG} DRY-RUN terminado. Usa --apply para ejecutar la migración.`);
    await mongoose.connection.close();
    return;
  }

  /* ---------- Respaldo dentro de la misma base ---------- */
  // Copia completa de artworks y users antes de cambiar nada. Para revertir,
  // se restaura desde estas colecciones (ver comentario al inicio del archivo).
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
  for (const name of ['artworks', 'users']) {
    const backupName = `${name}_backup_premigration_${stamp}`;
    await mongoose.connection.collection(name).aggregate([{ $match: {} }, { $out: backupName }]).toArray();
    const [orig, copy] = await Promise.all([
      mongoose.connection.collection(name).countDocuments({}),
      mongoose.connection.collection(backupName).countDocuments({}),
    ]);
    if (orig !== copy) throw new Error(`Respaldo incompleto de ${name}: ${copy}/${orig}. No se aplicó nada.`);
    console.log(`${TAG} Respaldo creado: ${backupName} (${copy} documentos)`);
  }

  /* ---------- Obras ---------- */
  const now = new Date();

  // approved -> published (pipeline update para reutilizar fechas existentes)
  const r1 = await artworks.updateMany({ status: 'approved' }, [
    {
      $set: {
        status: 'published',
        publishedAt: { $ifNull: ['$publishedAt', '$review.reviewedAt', '$updatedAt', '$createdAt'] },
        curated: { $ifNull: ['$curated', args.curateApproved] },
        curatedAt: args.curateApproved ? { $ifNull: ['$curatedAt', now] } : '$curatedAt',
      },
    },
  ]);
  console.log(`${TAG} approved -> published: ${r1.modifiedCount}`);

  const r2 = await artworks.updateMany(
    { status: { $in: OLD_UNPUBLISHED } },
    { $set: { status: 'unpublished', curated: false } }
  );
  console.log(`${TAG} draft/submitted/rejected -> unpublished: ${r2.modifiedCount}`);

  const r3 = await artworks.updateMany({ curated: { $exists: false } }, { $set: { curated: false } });
  const r4 = await artworks.updateMany(
    { hiddenByAdmin: { $exists: false } },
    { $set: { hiddenByAdmin: false } }
  );
  const r5 = await artworks.updateMany({ review: { $exists: true } }, { $unset: { review: '' } });
  console.log(
    `${TAG} curated por defecto: ${r3.modifiedCount}, hiddenByAdmin por defecto: ${r4.modifiedCount}, ` +
      `review eliminado: ${r5.modifiedCount}`
  );

  /* ---------- Usuarios ---------- */
  const r6 = await users.updateMany(
    { plan: { $exists: false } },
    { $set: { plan: 'free', planExpiresAt: null } }
  );
  console.log(`${TAG} usuarios con plan 'free': ${r6.modifiedCount}`);

  /* ---------- Verificación ---------- */
  const leftovers = await artworks.countDocuments({
    status: { $nin: ['unpublished', 'published', 'trashed'] },
  });
  if (leftovers) console.warn(`${TAG} ATENCIÓN: ${leftovers} obra(s) con estado no reconocido.`);
  else console.log(`${TAG} OK: todas las obras tienen un estado válido.`);

  await mongoose.connection.close();
  console.log(`${TAG} Conexión cerrada.`);
}

main().catch(async (err) => {
  try { console.error(`${TAG} Error:`, err); } catch (_) {}
  try { await mongoose.connection.close(); } catch (_) {}
  process.exit(1);
});
