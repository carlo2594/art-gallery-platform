// utils/exhibitionDates.js
// Shared helpers to show an exhibition's timing in templates (home "La sala",
// exhibitions list). Exposed to every view as `exhibitionDates` (app.locals).

function toDate(v) {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Where the exhibition stands today.
 * @returns {'current'|'upcoming'|'past'}
 */
function exhibitionState(expo, now = Date.now()) {
  const start = toDate(expo && expo.startDate);
  const end = toDate(expo && expo.endDate);
  if (start && start.getTime() > now) return 'upcoming';
  if (end && end.getTime() < now) return 'past';
  return 'current';
}

/**
 * "22 nov – 5 dic 2025" / "Nov 22 – Dec 5, 2025"; years on both sides when
 * they differ. Returns '' when there is no start date.
 */
function formatDateRange(startDate, endDate, locale = 'es-ES') {
  const start = toDate(startDate);
  const end = toDate(endDate);
  if (!start) return '';
  const dm = { day: 'numeric', month: 'short' };
  const dmy = { day: 'numeric', month: 'short', year: 'numeric' };
  if (!end) return start.toLocaleDateString(locale, dmy);
  if (start.getFullYear() !== end.getFullYear()) {
    return `${start.toLocaleDateString(locale, dmy)} – ${end.toLocaleDateString(locale, dmy)}`;
  }
  return `${start.toLocaleDateString(locale, dm)} – ${end.toLocaleDateString(locale, dm)} ${end.getFullYear()}`;
}

/** Year an exhibition belongs to in the archive (its end, else its start). */
function exhibitionYear(expo) {
  const d = toDate(expo && (expo.endDate || expo.startDate));
  return d ? d.getFullYear() : null;
}

module.exports = { exhibitionState, formatDateRange, exhibitionYear };
