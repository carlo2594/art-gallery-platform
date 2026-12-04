// utils/personalFeed.js
// "Para ti": the personal band shown on the home page to signed-in users.
// Each rail only appears when it has something to say (MIN_ITEMS), and an
// artwork never appears twice on the page. Rails, in order of priority:
//   1. fromFollowed  – latest works by artists the user follows
//   2. continue      – works the user viewed recently
//   3. favorites     – saved works, with their availability
//   4. becauseLiked  – same artist / technique as the user's latest favorite
// Plus role shortcuts: admin to-do counts, artist weekly stats.

const Artwork = require('@models/artworkModel');
const Favorite = require('@models/favoriteModel');
const Follow = require('@models/followModel');
const ArtworkView = require('@models/artworkViewModel');
const ArtistApplication = require('@models/artistApplicationModel');
const { hasRole } = require('@utils/roleUtils');

const MIN_ITEMS = 3;
const RAIL_SIZE = 8;
const CARD_FIELDS = '_id title slug imageUrl imageWidth_px imageHeight_px artist availability price_cents technique createdAt';
const PUBLIC = { status: 'approved', deletedAt: null };

function cardQuery(filter) {
  return Artwork.find({ ...PUBLIC, ...filter })
    .select(CARD_FIELDS)
    .populate({ path: 'artist', select: 'name' })
    .lean();
}

/** Keep order, drop works already used on the page, cap the size. */
function take(list, used, size = RAIL_SIZE) {
  const out = [];
  for (const a of list) {
    if (!a || !a.imageUrl || !a.artist || !a.artist.name) continue;
    const id = String(a._id);
    if (used.has(id)) continue;
    out.push(a);
    if (out.length >= size) break;
  }
  if (out.length >= MIN_ITEMS) out.forEach((a) => used.add(String(a._id)));
  return out.length >= MIN_ITEMS ? out : [];
}

async function buildPersonalFeed(currentUser) {
  const uid = currentUser.id || currentUser._id;
  const used = new Set();

  const [follows, favorites, views] = await Promise.all([
    Follow.find({ follower: uid }).select('artist').lean(),
    Favorite.find({ user: uid }).sort({ createdAt: -1 }).limit(40).select('artwork').lean(),
    ArtworkView.find({ user: uid }).sort({ createdAt: -1 }).limit(60).select('artwork').lean()
  ]);

  const followedIds = follows.map((f) => f.artist).filter(Boolean);
  const favoriteIds = favorites.map((f) => String(f.artwork));
  const viewedIds = [...new Set(views.map((v) => String(v.artwork)))].slice(0, 20);

  // 1. Latest works by followed artists
  const followedWorks = followedIds.length
    ? await cardQuery({ artist: { $in: followedIds } }).sort({ createdAt: -1 }).limit(24)
    : [];
  const fromFollowed = take(followedWorks, used);

  // 2. Continue where you left off (keep the viewing order)
  const viewedDocs = viewedIds.length ? await cardQuery({ _id: { $in: viewedIds } }) : [];
  const byId = new Map(viewedDocs.map((a) => [String(a._id), a]));
  const continueRail = take(viewedIds.map((id) => byId.get(id)), used);

  // 3. Favorites (keep the saving order)
  const favDocs = favoriteIds.length ? await cardQuery({ _id: { $in: favoriteIds } }) : [];
  const favById = new Map(favDocs.map((a) => [String(a._id), a]));
  const favoritesRail = take(favoriteIds.map((id) => favById.get(id)), used);

  // 4. Because you liked <latest favorite>: same artist or same technique
  let becauseLiked = [];
  let becauseOf = null;
  const seed = favoriteIds.map((id) => favById.get(id)).find(Boolean);
  if (seed) {
    const or = [{ artist: seed.artist._id }];
    if (seed.technique) or.push({ technique: seed.technique });
    const similar = await cardQuery({ _id: { $nin: favoriteIds }, $or: or }).sort({ createdAt: -1 }).limit(24);
    becauseLiked = take(similar, used);
    if (becauseLiked.length) becauseOf = { title: seed.title, slug: seed.slug, _id: seed._id };
  }

  // Role shortcuts
  let admin = null;
  if (hasRole(currentUser, 'admin')) {
    const [pendingWorks, pendingApps] = await Promise.all([
      Artwork.countDocuments({ status: 'submitted', deletedAt: null }),
      ArtistApplication.countDocuments({ status: { $in: ['pending', 'under_review'] } })
    ]);
    admin = { pendingWorks, pendingApps };
  }

  let artist = null;
  if (hasRole(currentUser, 'artist')) {
    const mine = await Artwork.find({ artist: uid, deletedAt: null }).select('_id favoritesCount status').lean();
    const ids = mine.map((a) => a._id);
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const weekViews = ids.length
      ? await ArtworkView.countDocuments({ artwork: { $in: ids }, createdAt: { $gte: weekAgo } })
      : 0;
    artist = {
      works: mine.filter((a) => a.status === 'approved').length,
      weekViews,
      favorites: mine.reduce((n, a) => n + (Number(a.favoritesCount) || 0), 0)
    };
  }

  const rails = [
    { key: 'followed', title: 'Lo último de tus artistas', more: '/activity/artists', items: fromFollowed },
    { key: 'continue', title: 'Retoma donde quedaste', more: '/activity/works', items: continueRail },
    { key: 'favorites', title: 'Tus favoritos', more: '/activity/works', items: favoritesRail },
    { key: 'because', title: 'Porque te gustó', becauseOf, more: '/artworks', items: becauseLiked }
  ].filter((r) => r.items.length);

  return {
    rails,
    admin,
    artist,
    counts: {
      newFromFollowed: fromFollowed.length,
      follows: followedIds.length,
      favorites: favoriteIds.length
    },
    isEmpty: rails.length === 0
  };
}

module.exports = { buildPersonalFeed, MIN_ITEMS };
