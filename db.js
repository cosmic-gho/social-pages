const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const ROOT_DIR = __dirname;
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : ROOT_DIR;
const DATA_FILE = path.join(DATA_DIR, 'profiles.json');
const DATABASE_URL = (process.env.DATABASE_URL || '').trim();
const USE_POSTGRES = Boolean(DATABASE_URL);

const VALID_PLATFORMS = ['x', 'instagram', 'tiktok'];

const SEED_DATA = {
  defaultProfileId: 'elonmusk',
  defaultProfiles: {
    x: 'elonmusk',
    instagram: 'ig-instagram',
    tiktok: 'tt-tiktok',
  },
  profiles: [
    {
      id: 'elonmusk',
      platform: 'x',
      name: 'Elon Musk',
      username: '@elonmusk',
      handle: 'elonmusk',
      avatar: 'https://pbs.twimg.com/profile_images/2122506092437504001/NSS4RHyZ_400x400.jpg',
      cover: '',
      bio: '',
      category: '',
      location: '',
      website: '',
      joined: 'September 2009',
      following: '1,410',
      followers: '239.2M',
      likesCount: '0',
      postsCount: '',
      verified: true,
      badgeColor: 'blue',
      posts: [
        {
          id: 'seed-1',
          text: 'True',
          image: '',
          videoUrl: '',
          sourceUrl: '',
          postType: 'post',
          time: '6h',
          replies: '920',
          reposts: '792',
          likes: '7.8K',
          views: '1.8M',
          pinned: false,
        },
        {
          id: 'seed-2',
          text: 'Starlink is awesome',
          image: '',
          videoUrl: '',
          sourceUrl: '',
          postType: 'post',
          time: '8h',
          replies: '1.2K',
          reposts: '3.4K',
          likes: '28K',
          views: '4.1M',
          pinned: false,
        },
      ],
    },
  ],
};

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function normalizePlatform(raw) {
  const p = String(raw || 'x').trim().toLowerCase();
  if (p === 'ig') return 'instagram';
  if (p === 'tt') return 'tiktok';
  return VALID_PLATFORMS.includes(p) ? p : 'x';
}

function sanitizeHandle(raw) {
  return String(raw || '')
    .trim()
    .replace(/^@+/, '')
    .replace(/[^a-zA-Z0-9_.-]/g, '')
    .slice(0, 50);
}

function normalizePost(post) {
  const postType = ['post', 'reel', 'carousel'].includes(post.postType || post.post_type)
    ? (post.postType || post.post_type)
    : 'post';
  return {
    id: String(post.id || crypto.randomUUID()),
    text: String(post.text || '').slice(0, 10000),
    image: String(post.image || '').trim().slice(0, 2000),
    videoUrl: String(post.videoUrl ?? post.video_url ?? '').trim().slice(0, 2000),
    sourceUrl: String(post.sourceUrl ?? post.source_url ?? '').trim().slice(0, 2000),
    postType,
    time: String(post.time || 'now').trim().slice(0, 40) || 'now',
    replies: String(post.replies ?? '0').trim().slice(0, 30) || '0',
    reposts: String(post.reposts ?? '0').trim().slice(0, 30) || '0',
    likes: String(post.likes ?? '0').trim().slice(0, 30) || '0',
    views: String(post.views ?? '0').trim().slice(0, 30) || '0',
    pinned: Boolean(post.pinned),
  };
}

function normalizeStory(story) {
  const rawDur = Number(story.duration);
  const duration = Number.isFinite(rawDur) && rawDur >= 2 && rawDur <= 60 ? Math.round(rawDur) : 5;
  return {
    id: String(story.id || crypto.randomUUID()),
    image: String(story.image || '').trim().slice(0, 2000),
    videoUrl: String(story.videoUrl ?? story.video_url ?? '').trim().slice(0, 2000),
    caption: String(story.caption || '').slice(0, 500),
    time: String(story.time || '1h').trim().slice(0, 40) || '1h',
    duration,
  };
}

function normalizeHighlight(highlight) {
  return {
    id: String(highlight.id || crypto.randomUUID()),
    title: String(highlight.title || 'Highlight').trim().slice(0, 40) || 'Highlight',
    cover: String(highlight.cover || '').trim().slice(0, 2000),
    slides: Array.isArray(highlight.slides) ? highlight.slides.map(normalizeStory) : [],
  };
}

function normalizeProfile(profile) {
  const platform = normalizePlatform(profile.platform);
  const handle = sanitizeHandle(profile.handle || profile.username || profile.id || 'user');
  const badgeColor = ['blue', 'gold', 'gray'].includes(profile.badgeColor || profile.badge_color)
    ? (profile.badgeColor || profile.badge_color)
    : 'blue';

  return {
    id: String(profile.id || crypto.randomUUID()),
    platform,
    name: String(profile.name || handle).trim().slice(0, 80) || handle,
    username: '@' + handle,
    handle,
    avatar: String(profile.avatar || '').trim().slice(0, 2000),
    cover: String(profile.cover || '').trim().slice(0, 2000),
    bio: String(profile.bio || '').slice(0, 500),
    category: String(profile.category || '').trim().slice(0, 80),
    location: String(profile.location || '').trim().slice(0, 100),
    website: String(profile.website || '').trim().slice(0, 200),
    joined: String(profile.joined || '').trim().slice(0, 80),
    following: String(profile.following ?? '0').trim().slice(0, 30) || '0',
    followers: String(profile.followers ?? '0').trim().slice(0, 30) || '0',
    likesCount: String(profile.likesCount ?? profile.likes_count ?? '0').trim().slice(0, 30) || '0',
    postsCount: String(profile.postsCount ?? profile.posts_count ?? '').trim().slice(0, 30),
    verified: Boolean(profile.verified),
    badgeColor,
    posts: Array.isArray(profile.posts) ? profile.posts.map(normalizePost) : [],
    stories: Array.isArray(profile.stories) ? profile.stories.map(normalizeStory) : [],
    highlights: Array.isArray(profile.highlights) ? profile.highlights.map(normalizeHighlight) : [],
  };
}

function defaultKeyForPlatform(platform) {
  const p = normalizePlatform(platform);
  return p === 'x' ? 'default_profile_id' : `default_profile_id_${p}`;
}

function loadLocalSeedData() {
  const localFile = path.join(ROOT_DIR, 'profiles.json');
  if (fs.existsSync(localFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(localFile, 'utf-8'));
      if (Array.isArray(parsed.profiles) && parsed.profiles.length > 0) {
        const profiles = parsed.profiles.map(normalizeProfile);
        const defaultProfiles = {
          x: parsed.defaultProfiles?.x || parsed.defaultProfileId || profiles.find((p) => p.platform === 'x')?.id || null,
          instagram: parsed.defaultProfiles?.instagram || profiles.find((p) => p.platform === 'instagram')?.id || null,
          tiktok: parsed.defaultProfiles?.tiktok || profiles.find((p) => p.platform === 'tiktok')?.id || null,
        };
        return {
          defaultProfileId: defaultProfiles.x,
          defaultProfiles,
          profiles,
        };
      }
    } catch {
      // fall through
    }
  }
  return structuredClone(SEED_DATA);
}

// ============================================================================
// PostgreSQL (Neon) Backend
// ============================================================================

let pool = null;

function createPgPool() {
  const isLocal =
    /localhost|127\.0\.0\.1/i.test(DATABASE_URL) && !/sslmode=require/i.test(DATABASE_URL);
  return new Pool({
    connectionString: DATABASE_URL,
    ssl: isLocal ? false : { rejectUnauthorized: false },
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
  });
}

function mapProfileRow(row, posts = [], stories = [], highlights = []) {
  return {
    id: row.id,
    platform: normalizePlatform(row.platform),
    name: row.name,
    username: row.username,
    handle: row.handle,
    avatar: row.avatar || '',
    cover: row.cover || '',
    bio: row.bio || '',
    category: row.category || '',
    location: row.location || '',
    website: row.website || '',
    joined: row.joined || '',
    following: row.following || '0',
    followers: row.followers || '0',
    likesCount: row.likes_count || '0',
    postsCount: row.posts_count || '',
    verified: Boolean(row.verified),
    badgeColor: row.badge_color || 'blue',
    posts,
    stories,
    highlights,
  };
}

function mapHighlightRow(row, slides = []) {
  return {
    id: row.id,
    title: row.title || 'Highlight',
    cover: row.cover || '',
    slides,
  };
}

function mapStoryRow(row) {
  return {
    id: row.id,
    image: row.image || '',
    videoUrl: row.video_url || '',
    caption: row.caption || '',
    time: row.time || '1h',
    duration: Number(row.duration) || 5,
  };
}

function mapPostRow(row) {
  return {
    id: row.id,
    text: row.text || '',
    image: row.image || '',
    videoUrl: row.video_url || '',
    sourceUrl: row.source_url || '',
    postType: ['post', 'reel', 'carousel'].includes(row.post_type) ? row.post_type : 'post',
    time: row.time || 'now',
    replies: row.replies || '0',
    reposts: row.reposts || '0',
    likes: row.likes || '0',
    views: row.views || '0',
    pinned: Boolean(row.pinned),
  };
}

async function pgInit() {
  pool = createPgPool();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );

    CREATE TABLE IF NOT EXISTS profiles (
      id TEXT PRIMARY KEY,
      platform TEXT NOT NULL DEFAULT 'x',
      name TEXT NOT NULL,
      handle TEXT NOT NULL,
      username TEXT NOT NULL,
      avatar TEXT NOT NULL DEFAULT '',
      cover TEXT NOT NULL DEFAULT '',
      bio TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      website TEXT NOT NULL DEFAULT '',
      joined TEXT NOT NULL DEFAULT '',
      following TEXT NOT NULL DEFAULT '0',
      followers TEXT NOT NULL DEFAULT '0',
      likes_count TEXT NOT NULL DEFAULT '0',
      posts_count TEXT NOT NULL DEFAULT '',
      verified BOOLEAN NOT NULL DEFAULT FALSE,
      badge_color TEXT NOT NULL DEFAULT 'blue',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE profiles ADD COLUMN IF NOT EXISTS platform TEXT NOT NULL DEFAULT 'x';
    ALTER TABLE profiles ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT '';
    ALTER TABLE profiles ADD COLUMN IF NOT EXISTS likes_count TEXT NOT NULL DEFAULT '0';
    ALTER TABLE profiles ADD COLUMN IF NOT EXISTS posts_count TEXT NOT NULL DEFAULT '';

    DROP INDEX IF EXISTS profiles_handle_lower_idx;
    CREATE UNIQUE INDEX IF NOT EXISTS profiles_platform_handle_lower_idx
      ON profiles (platform, LOWER(handle));

    CREATE TABLE IF NOT EXISTS posts (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      text TEXT NOT NULL DEFAULT '',
      image TEXT NOT NULL DEFAULT '',
      video_url TEXT NOT NULL DEFAULT '',
      post_type TEXT NOT NULL DEFAULT 'post',
      time TEXT NOT NULL DEFAULT 'now',
      replies TEXT NOT NULL DEFAULT '0',
      reposts TEXT NOT NULL DEFAULT '0',
      likes TEXT NOT NULL DEFAULT '0',
      views TEXT NOT NULL DEFAULT '0',
      pinned BOOLEAN NOT NULL DEFAULT FALSE,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE posts ADD COLUMN IF NOT EXISTS video_url TEXT NOT NULL DEFAULT '';
    ALTER TABLE posts ADD COLUMN IF NOT EXISTS source_url TEXT NOT NULL DEFAULT '';
    ALTER TABLE posts ADD COLUMN IF NOT EXISTS post_type TEXT NOT NULL DEFAULT 'post';

    CREATE INDEX IF NOT EXISTS posts_profile_pos_idx
      ON posts (profile_id, position ASC, created_at DESC);

    CREATE TABLE IF NOT EXISTS stories (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      image TEXT NOT NULL DEFAULT '',
      video_url TEXT NOT NULL DEFAULT '',
      caption TEXT NOT NULL DEFAULT '',
      time TEXT NOT NULL DEFAULT '1h',
      duration INTEGER NOT NULL DEFAULT 5,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS stories_profile_pos_idx
      ON stories (profile_id, position ASC, created_at ASC);

    CREATE TABLE IF NOT EXISTS highlights (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT 'Highlight',
      cover TEXT NOT NULL DEFAULT '',
      position INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS highlights_profile_pos_idx
      ON highlights (profile_id, position ASC, created_at ASC);

    CREATE TABLE IF NOT EXISTS highlight_slides (
      id TEXT PRIMARY KEY,
      highlight_id TEXT NOT NULL REFERENCES highlights(id) ON DELETE CASCADE,
      image TEXT NOT NULL DEFAULT '',
      video_url TEXT NOT NULL DEFAULT '',
      caption TEXT NOT NULL DEFAULT '',
      time TEXT NOT NULL DEFAULT '',
      duration INTEGER NOT NULL DEFAULT 5,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS highlight_slides_pos_idx
      ON highlight_slides (highlight_id, position ASC, created_at ASC);

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      visitor_id TEXT NOT NULL,
      visitor_name TEXT NOT NULL DEFAULT 'Guest',
      unread_for_admin INTEGER NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE UNIQUE INDEX IF NOT EXISTS conversations_profile_visitor_idx
      ON conversations (profile_id, visitor_id);

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      sender TEXT NOT NULL,
      text TEXT NOT NULL DEFAULT '',
      image TEXT NOT NULL DEFAULT '',
      reply_to_id TEXT NOT NULL DEFAULT '',
      reply_to_sender TEXT NOT NULL DEFAULT '',
      reply_to_text TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_id TEXT NOT NULL DEFAULT '';
    ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_sender TEXT NOT NULL DEFAULT '';
    ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_text TEXT NOT NULL DEFAULT '';
    ALTER TABLE messages ADD COLUMN IF NOT EXISTS audio TEXT NOT NULL DEFAULT '';
    ALTER TABLE messages ADD COLUMN IF NOT EXISTS audio_duration INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE messages ADD COLUMN IF NOT EXISTS reactions TEXT NOT NULL DEFAULT '{}';

    CREATE INDEX IF NOT EXISTS messages_conv_created_idx
      ON messages (conversation_id, created_at ASC);
  `);

  const { rows } = await pool.query('SELECT COUNT(*)::int AS count FROM profiles');
  if (rows[0].count === 0) {
    const seed = loadLocalSeedData();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const p of seed.profiles) {
        await client.query(
          `INSERT INTO profiles
            (id, platform, name, handle, username, avatar, cover, bio, category, location, website, joined, following, followers, likes_count, posts_count, verified, badge_color)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
           ON CONFLICT (id) DO NOTHING`,
          [
            p.id, p.platform, p.name, p.handle, p.username, p.avatar, p.cover,
            p.bio, p.category, p.location, p.website, p.joined, p.following,
            p.followers, p.likesCount, p.postsCount, p.verified, p.badgeColor,
          ]
        );
        for (let i = 0; i < p.posts.length; i++) {
          const post = p.posts[i];
          await client.query(
            `INSERT INTO posts
              (id, profile_id, text, image, video_url, post_type, time, replies, reposts, likes, views, pinned, position)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
             ON CONFLICT (id) DO NOTHING`,
            [
              post.id, p.id, post.text, post.image, post.videoUrl, post.postType,
              post.time, post.replies, post.reposts, post.likes, post.views,
              post.pinned, i,
            ]
          );
        }
      }
      for (const plat of VALID_PLATFORMS) {
        const defId = seed.defaultProfiles?.[plat];
        if (defId && seed.profiles.some((p) => p.id === defId)) {
          await pgSetDefaultId(plat, defId, client);
        }
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
}

async function pgGetDefaultIds(clientOrPool = pool) {
  const { rows } = await clientOrPool.query(
    `SELECT key, value FROM app_settings WHERE key IN ('default_profile_id', 'default_profile_id_instagram', 'default_profile_id_tiktok')`
  );
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    x: map.get('default_profile_id') || null,
    instagram: map.get('default_profile_id_instagram') || null,
    tiktok: map.get('default_profile_id_tiktok') || null,
  };
}

async function pgSetDefaultId(platform, profileId, clientOrPool = pool) {
  const key = defaultKeyForPlatform(platform);
  if (!profileId) {
    await clientOrPool.query(`DELETE FROM app_settings WHERE key = $1`, [key]);
    return;
  }
  await clientOrPool.query(
    `INSERT INTO app_settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [key, profileId]
  );
}

async function pgGetAllData(platformFilter = null) {
  const plat = platformFilter ? normalizePlatform(platformFilter) : null;
  const [profilesRes, postsRes, storiesRes, highlightsRes, hSlidesRes, rawDefaults] = await Promise.all([
    plat
      ? pool.query('SELECT * FROM profiles WHERE platform = $1 ORDER BY created_at DESC', [plat])
      : pool.query('SELECT * FROM profiles ORDER BY created_at DESC'),
    pool.query('SELECT * FROM posts ORDER BY position ASC, created_at DESC'),
    pool.query('SELECT * FROM stories ORDER BY position ASC, created_at ASC'),
    pool.query('SELECT * FROM highlights ORDER BY position ASC, created_at ASC'),
    pool.query('SELECT * FROM highlight_slides ORDER BY position ASC, created_at ASC'),
    pgGetDefaultIds(),
  ]);

  const postsByProfile = new Map();
  for (const row of postsRes.rows) {
    if (!postsByProfile.has(row.profile_id)) postsByProfile.set(row.profile_id, []);
    postsByProfile.get(row.profile_id).push(mapPostRow(row));
  }

  const storiesByProfile = new Map();
  for (const row of storiesRes.rows) {
    if (!storiesByProfile.has(row.profile_id)) storiesByProfile.set(row.profile_id, []);
    storiesByProfile.get(row.profile_id).push(mapStoryRow(row));
  }

  const slidesByHighlight = new Map();
  for (const row of hSlidesRes.rows) {
    if (!slidesByHighlight.has(row.highlight_id)) slidesByHighlight.set(row.highlight_id, []);
    slidesByHighlight.get(row.highlight_id).push(mapStoryRow(row));
  }

  const highlightsByProfile = new Map();
  for (const row of highlightsRes.rows) {
    if (!highlightsByProfile.has(row.profile_id)) highlightsByProfile.set(row.profile_id, []);
    highlightsByProfile.get(row.profile_id).push(
      mapHighlightRow(row, slidesByHighlight.get(row.id) || [])
    );
  }

  const profiles = profilesRes.rows.map((row) =>
    mapProfileRow(
      row,
      postsByProfile.get(row.id) || [],
      storiesByProfile.get(row.id) || [],
      highlightsByProfile.get(row.id) || []
    )
  );

  const defaultProfiles = { x: null, instagram: null, tiktok: null };
  for (const pName of VALID_PLATFORMS) {
    const candidate = rawDefaults[pName];
    const platProfiles = profiles.filter((p) => p.platform === pName);
    if (candidate && platProfiles.some((p) => p.id === candidate)) {
      defaultProfiles[pName] = candidate;
    } else {
      defaultProfiles[pName] = platProfiles[0] ? platProfiles[0].id : null;
    }
  }

  return {
    defaultProfileId: defaultProfiles.x,
    defaultProfiles,
    profiles,
  };
}

async function pgLoadProfileHighlights(profileId) {
  const [hRes, sRes] = await Promise.all([
    pool.query('SELECT * FROM highlights WHERE profile_id = $1 ORDER BY position ASC, created_at ASC', [profileId]),
    pool.query(
      `SELECT hs.* FROM highlight_slides hs
       JOIN highlights h ON h.id = hs.highlight_id
       WHERE h.profile_id = $1
       ORDER BY hs.position ASC, hs.created_at ASC`,
      [profileId]
    ),
  ]);
  const slidesByH = new Map();
  for (const row of sRes.rows) {
    if (!slidesByH.has(row.highlight_id)) slidesByH.set(row.highlight_id, []);
    slidesByH.get(row.highlight_id).push(mapStoryRow(row));
  }
  return hRes.rows.map((row) => mapHighlightRow(row, slidesByH.get(row.id) || []));
}

async function pgGetProfile(identifier, platform = 'x') {
  const plat = normalizePlatform(platform);
  const defaults = await pgGetDefaultIds();
  const defaultId = defaults[plat];
  let profileRow = null;

  if (!identifier || identifier === 'default') {
    if (defaultId) {
      const res = await pool.query(
        'SELECT * FROM profiles WHERE id = $1 AND platform = $2 LIMIT 1',
        [defaultId, plat]
      );
      profileRow = res.rows[0] || null;
    }
    if (!profileRow) {
      const res = await pool.query(
        'SELECT * FROM profiles WHERE platform = $1 ORDER BY created_at DESC LIMIT 1',
        [plat]
      );
      profileRow = res.rows[0] || null;
    }
  } else {
    const clean = String(identifier).trim().replace(/^@+/, '').toLowerCase();
    const res = await pool.query(
      'SELECT * FROM profiles WHERE platform = $2 AND (LOWER(id) = $1 OR LOWER(handle) = $1) LIMIT 1',
      [clean, plat]
    );
    profileRow = res.rows[0] || null;
  }

  if (!profileRow) return null;

  const [postsRes, storiesRes, highlights] = await Promise.all([
    pool.query(
      'SELECT * FROM posts WHERE profile_id = $1 ORDER BY position ASC, created_at DESC',
      [profileRow.id]
    ),
    pool.query(
      'SELECT * FROM stories WHERE profile_id = $1 ORDER BY position ASC, created_at ASC',
      [profileRow.id]
    ),
    pgLoadProfileHighlights(profileRow.id),
  ]);

  return {
    profile: mapProfileRow(
      profileRow,
      postsRes.rows.map(mapPostRow),
      storiesRes.rows.map(mapStoryRow),
      highlights
    ),
    isDefault: profileRow.id === defaultId,
  };
}

async function pgCreateProfile(body) {
  const platform = normalizePlatform(body.platform);
  const name = String(body.name || '').trim();
  const handle = sanitizeHandle(body.username || body.handle);
  if (!name || !handle) {
    throw httpError(400, 'Display name and valid username are required.');
  }

  const existing = await pool.query(
    'SELECT id FROM profiles WHERE platform = $1 AND LOWER(handle) = $2 LIMIT 1',
    [platform, handle.toLowerCase()]
  );
  if (existing.rows.length > 0) {
    throw httpError(409, `Username @${handle} already exists on ${platform}.`);
  }

  let id = platform === 'x' ? handle.toLowerCase() : `${platform}-${handle.toLowerCase()}`;
  const idCheck = await pool.query('SELECT id FROM profiles WHERE LOWER(id) = $1 LIMIT 1', [id]);
  if (idCheck.rows.length > 0) {
    id = crypto.randomUUID();
  }

  const profile = normalizeProfile({
    id,
    platform,
    name,
    handle,
    username: '@' + handle,
    avatar: body.avatar || '',
    cover: body.cover || '',
    bio: body.bio || '',
    category: body.category || '',
    location: body.location || '',
    website: body.website || '',
    joined:
      body.joined ||
      new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
    following: body.following ?? '0',
    followers: body.followers ?? '0',
    likesCount: body.likesCount ?? '0',
    postsCount: body.postsCount ?? '',
    verified: Boolean(body.verified),
    badgeColor: body.badgeColor || 'blue',
    posts: [],
  });

  await pool.query(
    `INSERT INTO profiles
      (id, platform, name, handle, username, avatar, cover, bio, category, location, website, joined, following, followers, likes_count, posts_count, verified, badge_color)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
    [
      profile.id, profile.platform, profile.name, profile.handle, profile.username,
      profile.avatar, profile.cover, profile.bio, profile.category, profile.location,
      profile.website, profile.joined, profile.following, profile.followers,
      profile.likesCount, profile.postsCount, profile.verified, profile.badgeColor,
    ]
  );

  const defaults = await pgGetDefaultIds();
  if (body.isDefault || !defaults[platform]) {
    defaults[platform] = profile.id;
    await pgSetDefaultId(platform, profile.id);
  }

  return { profile, defaultProfileId: defaults.x, defaultProfiles: defaults };
}

async function pgUpdateProfile(id, body) {
  const existingRes = await pool.query('SELECT * FROM profiles WHERE id = $1 LIMIT 1', [id]);
  if (existingRes.rows.length === 0) {
    throw httpError(404, 'Profile not found.');
  }

  const existing = mapProfileRow(existingRes.rows[0]);
  const platform = existing.platform;
  const name = body.name !== undefined ? String(body.name).trim() : existing.name;
  const handle =
    body.username !== undefined || body.handle !== undefined
      ? sanitizeHandle(body.username ?? body.handle)
      : existing.handle;

  if (!name || !handle) {
    throw httpError(400, 'Display name and valid username are required.');
  }

  const dup = await pool.query(
    'SELECT id FROM profiles WHERE platform = $1 AND LOWER(handle) = $2 AND id <> $3 LIMIT 1',
    [platform, handle.toLowerCase(), id]
  );
  if (dup.rows.length > 0) {
    throw httpError(409, `Username @${handle} is already taken on ${platform}.`);
  }

  const updated = normalizeProfile({
    ...existing,
    platform,
    name,
    handle,
    username: '@' + handle,
    avatar: body.avatar !== undefined ? body.avatar : existing.avatar,
    cover: body.cover !== undefined ? body.cover : existing.cover,
    bio: body.bio !== undefined ? body.bio : existing.bio,
    category: body.category !== undefined ? body.category : existing.category,
    location: body.location !== undefined ? body.location : existing.location,
    website: body.website !== undefined ? body.website : existing.website,
    joined: body.joined !== undefined ? body.joined : existing.joined,
    following: body.following !== undefined ? body.following : existing.following,
    followers: body.followers !== undefined ? body.followers : existing.followers,
    likesCount: body.likesCount !== undefined ? body.likesCount : existing.likesCount,
    postsCount: body.postsCount !== undefined ? body.postsCount : existing.postsCount,
    verified: body.verified !== undefined ? Boolean(body.verified) : existing.verified,
    badgeColor: body.badgeColor !== undefined ? body.badgeColor : existing.badgeColor,
  });

  await pool.query(
    `UPDATE profiles SET
      name = $2, handle = $3, username = $4, avatar = $5, cover = $6,
      bio = $7, category = $8, location = $9, website = $10, joined = $11,
      following = $12, followers = $13, likes_count = $14, posts_count = $15,
      verified = $16, badge_color = $17
     WHERE id = $1`,
    [
      id, updated.name, updated.handle, updated.username, updated.avatar,
      updated.cover, updated.bio, updated.category, updated.location,
      updated.website, updated.joined, updated.following, updated.followers,
      updated.likesCount, updated.postsCount, updated.verified, updated.badgeColor,
    ]
  );

  const defaults = await pgGetDefaultIds();
  if (body.isDefault) {
    defaults[platform] = id;
    await pgSetDefaultId(platform, id);
  }

  const [postsRes, storiesRes, highlights] = await Promise.all([
    pool.query('SELECT * FROM posts WHERE profile_id = $1 ORDER BY position ASC, created_at DESC', [id]),
    pool.query('SELECT * FROM stories WHERE profile_id = $1 ORDER BY position ASC, created_at ASC', [id]),
    pgLoadProfileHighlights(id),
  ]);
  updated.posts = postsRes.rows.map(mapPostRow);
  updated.stories = storiesRes.rows.map(mapStoryRow);
  updated.highlights = highlights;

  return { profile: updated, defaultProfileId: defaults.x, defaultProfiles: defaults };
}

async function pgSetDefaultProfile(id) {
  const res = await pool.query('SELECT id, platform FROM profiles WHERE id = $1 LIMIT 1', [id]);
  if (res.rows.length === 0) {
    throw httpError(404, 'Profile not found.');
  }
  const platform = normalizePlatform(res.rows[0].platform);
  await pgSetDefaultId(platform, id);
  const defaults = await pgGetDefaultIds();
  return { defaultProfileId: defaults.x, defaultProfiles: defaults };
}

async function pgDeleteProfile(id) {
  const delRes = await pool.query('DELETE FROM profiles WHERE id = $1 RETURNING id, platform', [id]);
  if (delRes.rows.length === 0) {
    throw httpError(404, 'Profile not found.');
  }

  const platform = normalizePlatform(delRes.rows[0].platform);
  const defaults = await pgGetDefaultIds();
  if (defaults[platform] === id) {
    const nextRes = await pool.query(
      'SELECT id FROM profiles WHERE platform = $1 ORDER BY created_at DESC LIMIT 1',
      [platform]
    );
    defaults[platform] = nextRes.rows[0]?.id || null;
    await pgSetDefaultId(platform, defaults[platform]);
  }

  return { deleted: true, defaultProfileId: defaults.x, defaultProfiles: defaults };
}

async function pgCreatePost(profileId, body) {
  const profRes = await pool.query('SELECT id FROM profiles WHERE id = $1 LIMIT 1', [profileId]);
  if (profRes.rows.length === 0) {
    throw httpError(404, 'Profile not found.');
  }

  const text = String(body.text || '').trim();
  const image = String(body.image || '').trim();
  const videoUrl = String(body.videoUrl || '').trim();
  const sourceUrl = String(body.sourceUrl || '').trim();
  if (!text && !image && !videoUrl && !sourceUrl) {
    throw httpError(400, 'Post URL, text, image, or video URL is required.');
  }

  const post = normalizePost({
    id: crypto.randomUUID(),
    text,
    image,
    videoUrl,
    sourceUrl,
    postType: body.postType || 'post',
    time: body.time || 'now',
    replies: body.replies ?? '0',
    reposts: body.reposts ?? '0',
    likes: body.likes ?? '0',
    views: body.views ?? '0',
    pinned: Boolean(body.pinned),
  });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (post.pinned) {
      await client.query('UPDATE posts SET pinned = FALSE WHERE profile_id = $1', [profileId]);
    }

    const posRes = await client.query(
      'SELECT MIN(position) AS min_pos, MAX(position) AS max_pos FROM posts WHERE profile_id = $1',
      [profileId]
    );
    const minPos = posRes.rows[0].min_pos;
    const maxPos = posRes.rows[0].max_pos;
    let position = 0;
    if (minPos !== null && maxPos !== null) {
      position = body.position === 'bottom' ? Number(maxPos) + 1 : Number(minPos) - 1;
    }

    await client.query(
      `INSERT INTO posts
        (id, profile_id, text, image, video_url, source_url, post_type, time, replies, reposts, likes, views, pinned, position)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        post.id, profileId, post.text, post.image, post.videoUrl, post.sourceUrl,
        post.postType, post.time, post.replies, post.reposts, post.likes, post.views,
        post.pinned, position,
      ]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return { post };
}

async function pgUpdatePost(profileId, postId, body) {
  const existingRes = await pool.query(
    'SELECT * FROM posts WHERE id = $1 AND profile_id = $2 LIMIT 1',
    [postId, profileId]
  );
  if (existingRes.rows.length === 0) {
    throw httpError(404, 'Post not found.');
  }

  const existing = mapPostRow(existingRes.rows[0]);
  const text = body.text !== undefined ? String(body.text).trim() : existing.text;
  const image = body.image !== undefined ? String(body.image).trim() : existing.image;
  const videoUrl = body.videoUrl !== undefined ? String(body.videoUrl).trim() : existing.videoUrl;
  const sourceUrl = body.sourceUrl !== undefined ? String(body.sourceUrl).trim() : existing.sourceUrl;
  if (!text && !image && !videoUrl && !sourceUrl) {
    throw httpError(400, 'Post URL, text, image, or video URL is required.');
  }

  const pinned = body.pinned !== undefined ? Boolean(body.pinned) : existing.pinned;
  const updated = normalizePost({
    ...existing,
    text,
    image,
    videoUrl,
    sourceUrl,
    postType: body.postType !== undefined ? body.postType : existing.postType,
    time: body.time !== undefined ? body.time : existing.time,
    replies: body.replies !== undefined ? body.replies : existing.replies,
    reposts: body.reposts !== undefined ? body.reposts : existing.reposts,
    likes: body.likes !== undefined ? body.likes : existing.likes,
    views: body.views !== undefined ? body.views : existing.views,
    pinned,
  });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (pinned) {
      await client.query('UPDATE posts SET pinned = FALSE WHERE profile_id = $1', [profileId]);
    }
    await client.query(
      `UPDATE posts SET
        text = $3, image = $4, video_url = $5, source_url = $6, post_type = $7, time = $8,
        replies = $9, reposts = $10, likes = $11, views = $12, pinned = $13
       WHERE id = $1 AND profile_id = $2`,
      [
        postId, profileId, updated.text, updated.image, updated.videoUrl, updated.sourceUrl,
        updated.postType, updated.time, updated.replies, updated.reposts,
        updated.likes, updated.views, updated.pinned,
      ]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return { post: updated };
}

async function pgReorderPosts(profileId, postIds) {
  if (!Array.isArray(postIds)) {
    throw httpError(400, 'postIds array is required.');
  }

  const profRes = await pool.query('SELECT id FROM profiles WHERE id = $1 LIMIT 1', [profileId]);
  if (profRes.rows.length === 0) {
    throw httpError(404, 'Profile not found.');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (let i = 0; i < postIds.length; i++) {
      await client.query(
        'UPDATE posts SET position = $1 WHERE id = $2 AND profile_id = $3',
        [i, String(postIds[i]), profileId]
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  const postsRes = await pool.query(
    'SELECT * FROM posts WHERE profile_id = $1 ORDER BY position ASC, created_at DESC',
    [profileId]
  );
  return { posts: postsRes.rows.map(mapPostRow) };
}

async function pgDeletePost(profileId, postId) {
  const res = await pool.query(
    'DELETE FROM posts WHERE id = $1 AND profile_id = $2 RETURNING id',
    [postId, profileId]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'Post not found.');
  }
  return { deleted: true };
}

function parseReactions(raw) {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(String(raw));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function mapMessageRow(row) {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    sender: row.sender === 'profile' ? 'profile' : 'visitor',
    text: row.text || '',
    image: row.image || '',
    audio: row.audio || '',
    audioDuration: Number(row.audio_duration || 0),
    reactions: parseReactions(row.reactions),
    replyToId: row.reply_to_id || '',
    replyToSender: row.reply_to_sender || '',
    replyToText: row.reply_to_text || '',
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

function mapConversationRow(row) {
  return {
    id: row.id,
    profileId: row.profile_id,
    visitorId: row.visitor_id,
    visitorName: row.visitor_name || 'Guest',
    unreadForAdmin: Number(row.unread_for_admin || 0),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

async function pgGetOrCreateConversation({ profileId, identifier, platform = 'x', visitorId, visitorName }) {
  const cleanVisitorId = String(visitorId || '').trim().slice(0, 100);
  if (!cleanVisitorId) {
    throw httpError(400, 'visitorId is required.');
  }
  const cleanVisitorName = String(visitorName || '').trim().slice(0, 60) || 'Guest';

  let profileRow = null;
  if (profileId) {
    const res = await pool.query('SELECT * FROM profiles WHERE id = $1 LIMIT 1', [profileId]);
    profileRow = res.rows[0] || null;
  } else {
    const found = await pgGetProfile(identifier || 'default', platform || 'x');
    if (found) {
      const res = await pool.query('SELECT * FROM profiles WHERE id = $1 LIMIT 1', [found.profile.id]);
      profileRow = res.rows[0] || null;
    }
  }
  if (!profileRow) {
    throw httpError(404, 'Profile not found.');
  }

  let convRes = await pool.query(
    'SELECT * FROM conversations WHERE profile_id = $1 AND visitor_id = $2 LIMIT 1',
    [profileRow.id, cleanVisitorId]
  );

  let convRow = convRes.rows[0];
  if (!convRow) {
    const newId = crypto.randomUUID();
    const ins = await pool.query(
      `INSERT INTO conversations (id, profile_id, visitor_id, visitor_name)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (profile_id, visitor_id) DO UPDATE SET visitor_name = EXCLUDED.visitor_name
       RETURNING *`,
      [newId, profileRow.id, cleanVisitorId, cleanVisitorName]
    );
    convRow = ins.rows[0];
  } else if (visitorName && cleanVisitorName && cleanVisitorName !== convRow.visitor_name) {
    const upd = await pool.query(
      'UPDATE conversations SET visitor_name = $2 WHERE id = $1 RETURNING *',
      [convRow.id, cleanVisitorName]
    );
    convRow = upd.rows[0];
  }

  const [msgRes, postsCountRes] = await Promise.all([
    pool.query('SELECT * FROM messages WHERE conversation_id = $1 ORDER BY created_at ASC', [convRow.id]),
    pool.query('SELECT COUNT(*)::int AS count FROM posts WHERE profile_id = $1', [profileRow.id]),
  ]);

  const profile = mapProfileRow(profileRow, []);
  profile.actualPostsCount = postsCountRes.rows[0].count;

  return {
    conversation: mapConversationRow(convRow),
    profile,
    messages: msgRes.rows.map(mapMessageRow),
  };
}

async function pgGetVisitorConversation(conversationId, visitorId) {
  const cleanVisitorId = String(visitorId || '').trim();
  const convRes = await pool.query(
    'SELECT * FROM conversations WHERE id = $1 AND visitor_id = $2 LIMIT 1',
    [conversationId, cleanVisitorId]
  );
  if (convRes.rows.length === 0) {
    throw httpError(404, 'Conversation not found.');
  }
  const msgRes = await pool.query(
    'SELECT * FROM messages WHERE conversation_id = $1 ORDER BY created_at ASC',
    [conversationId]
  );
  return {
    conversation: mapConversationRow(convRes.rows[0]),
    messages: msgRes.rows.map(mapMessageRow),
  };
}

async function pgSendVisitorMessage(conversationId, visitorId, body) {
  const cleanVisitorId = String(visitorId || '').trim();
  const convRes = await pool.query(
    'SELECT * FROM conversations WHERE id = $1 AND visitor_id = $2 LIMIT 1',
    [conversationId, cleanVisitorId]
  );
  if (convRes.rows.length === 0) {
    throw httpError(404, 'Conversation not found.');
  }

  const text = String(body.text || '').trim().slice(0, 4000);
  const image = String(body.image || '').trim().slice(0, 2000);
  const audio = String(body.audio || '').trim().slice(0, 2000);
  const audioDuration = Math.max(0, Math.min(600, Math.round(Number(body.audioDuration) || 0)));
  if (!text && !image && !audio) {
    throw httpError(400, 'Message text, image, or voice note is required.');
  }

  const visitorName = body.visitorName ? String(body.visitorName).trim().slice(0, 60) : null;
  const rawReplyToId = String(body.replyToId || '').trim().slice(0, 100);
  const msgId = crypto.randomUUID();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let replyToId = '';
    let replyToSender = '';
    let replyToText = '';
    if (rawReplyToId) {
      const refRes = await client.query(
        'SELECT id, sender, text, image, audio FROM messages WHERE id = $1 AND conversation_id = $2 LIMIT 1',
        [rawReplyToId, conversationId]
      );
      if (refRes.rows.length > 0) {
        const ref = refRes.rows[0];
        replyToId = ref.id;
        replyToSender = ref.sender === 'profile' ? 'profile' : 'visitor';
        replyToText = (ref.text || (ref.audio ? 'Voice message' : ref.image ? 'Photo' : '')).slice(0, 200);
      }
    }
    const ins = await client.query(
      `INSERT INTO messages (id, conversation_id, sender, text, image, audio, audio_duration, reply_to_id, reply_to_sender, reply_to_text)
       VALUES ($1, $2, 'visitor', $3, $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [msgId, conversationId, text, image, audio, audioDuration, replyToId, replyToSender, replyToText]
    );
    await client.query(
      `UPDATE conversations
       SET unread_for_admin = unread_for_admin + 1,
           updated_at = NOW(),
           visitor_name = COALESCE($2, visitor_name)
       WHERE id = $1`,
      [conversationId, visitorName]
    );
    await client.query('COMMIT');
    return { message: mapMessageRow(ins.rows[0]) };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function pgListConversations(profileId = null) {
  const params = [];
  let where = '';
  if (profileId) {
    params.push(profileId);
    where = 'WHERE c.profile_id = $1';
  }

  const res = await pool.query(
    `SELECT
       c.*,
       p.name AS profile_name,
       p.handle AS profile_handle,
       p.username AS profile_username,
       p.avatar AS profile_avatar,
       p.platform AS profile_platform,
       p.verified AS profile_verified,
       p.badge_color AS profile_badge_color,
       (SELECT COUNT(*)::int FROM messages m WHERE m.conversation_id = c.id) AS message_count,
       (SELECT m.text FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_text,
       (SELECT m.image FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_image,
       (SELECT m.audio FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_audio,
       (SELECT m.sender FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_sender
     FROM conversations c
     JOIN profiles p ON p.id = c.profile_id
     ${where}
     ORDER BY c.updated_at DESC`,
    params
  );

  const conversations = res.rows
    .filter((r) => Number(r.message_count) > 0)
    .map((r) => ({
      ...mapConversationRow(r),
      messageCount: Number(r.message_count || 0),
      lastMessage: r.last_text || (r.last_audio ? '[Voice message]' : r.last_image ? '[Photo]' : ''),
      lastSender: r.last_sender || 'visitor',
      profile: {
        id: r.profile_id,
        name: r.profile_name,
        handle: r.profile_handle,
        username: r.profile_username,
        avatar: r.profile_avatar || '',
        platform: normalizePlatform(r.profile_platform),
        verified: Boolean(r.profile_verified),
        badgeColor: r.profile_badge_color || 'blue',
      },
    }));

  const totalUnread = conversations.reduce((sum, c) => sum + c.unreadForAdmin, 0);
  return { conversations, totalUnread };
}

async function pgGetAdminConversation(conversationId) {
  const convRes = await pool.query(
    `SELECT c.*, p.name AS profile_name, p.handle AS profile_handle, p.username AS profile_username,
            p.avatar AS profile_avatar, p.platform AS profile_platform, p.verified AS profile_verified,
            p.badge_color AS profile_badge_color
     FROM conversations c
     JOIN profiles p ON p.id = c.profile_id
     WHERE c.id = $1 LIMIT 1`,
    [conversationId]
  );
  if (convRes.rows.length === 0) {
    throw httpError(404, 'Conversation not found.');
  }

  await pool.query('UPDATE conversations SET unread_for_admin = 0 WHERE id = $1', [conversationId]);
  const msgRes = await pool.query(
    'SELECT * FROM messages WHERE conversation_id = $1 ORDER BY created_at ASC',
    [conversationId]
  );

  const r = convRes.rows[0];
  return {
    conversation: { ...mapConversationRow(r), unreadForAdmin: 0 },
    profile: {
      id: r.profile_id,
      name: r.profile_name,
      handle: r.profile_handle,
      username: r.profile_username,
      avatar: r.profile_avatar || '',
      platform: normalizePlatform(r.profile_platform),
      verified: Boolean(r.profile_verified),
      badgeColor: r.profile_badge_color || 'blue',
    },
    messages: msgRes.rows.map(mapMessageRow),
  };
}

async function pgSendAdminMessage(conversationId, body) {
  const convRes = await pool.query('SELECT id FROM conversations WHERE id = $1 LIMIT 1', [conversationId]);
  if (convRes.rows.length === 0) {
    throw httpError(404, 'Conversation not found.');
  }

  const text = String(body.text || '').trim().slice(0, 4000);
  const image = String(body.image || '').trim().slice(0, 2000);
  const audio = String(body.audio || '').trim().slice(0, 2000);
  const audioDuration = Math.max(0, Math.min(600, Math.round(Number(body.audioDuration) || 0)));
  if (!text && !image && !audio) {
    throw httpError(400, 'Message text, image, or voice note is required.');
  }
  const sender = body.sender === 'visitor' ? 'visitor' : 'profile';
  const rawReplyToId = String(body.replyToId || '').trim().slice(0, 100);
  const msgId = crypto.randomUUID();

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let replyToId = '';
    let replyToSender = '';
    let replyToText = '';
    if (rawReplyToId) {
      const refRes = await client.query(
        'SELECT id, sender, text, image, audio FROM messages WHERE id = $1 AND conversation_id = $2 LIMIT 1',
        [rawReplyToId, conversationId]
      );
      if (refRes.rows.length > 0) {
        const ref = refRes.rows[0];
        replyToId = ref.id;
        replyToSender = ref.sender === 'profile' ? 'profile' : 'visitor';
        replyToText = (ref.text || (ref.audio ? 'Voice message' : ref.image ? 'Photo' : '')).slice(0, 200);
      }
    }
    const ins = await client.query(
      `INSERT INTO messages (id, conversation_id, sender, text, image, audio, audio_duration, reply_to_id, reply_to_sender, reply_to_text)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING *`,
      [msgId, conversationId, sender, text, image, audio, audioDuration, replyToId, replyToSender, replyToText]
    );
    await client.query(
      'UPDATE conversations SET unread_for_admin = 0, updated_at = NOW() WHERE id = $1',
      [conversationId]
    );
    await client.query('COMMIT');
    return { message: mapMessageRow(ins.rows[0]) };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function pgDeleteConversation(conversationId) {
  const res = await pool.query('DELETE FROM conversations WHERE id = $1 RETURNING id', [conversationId]);
  if (res.rows.length === 0) throw httpError(404, 'Conversation not found.');
  return { deleted: true };
}

async function pgDeleteMessage(messageId) {
  const res = await pool.query('DELETE FROM messages WHERE id = $1 RETURNING id', [messageId]);
  if (res.rows.length === 0) throw httpError(404, 'Message not found.');
  return { deleted: true };
}

async function pgToggleReaction(conversationId, messageId, actor, rawEmoji) {
  const emoji = String(rawEmoji || '').trim().slice(0, 16);
  const res = await pool.query(
    'SELECT * FROM messages WHERE id = $1 AND conversation_id = $2 LIMIT 1',
    [messageId, conversationId]
  );
  if (res.rows.length === 0) throw httpError(404, 'Message not found.');

  const reactions = parseReactions(res.rows[0].reactions);
  if (!emoji || reactions[actor] === emoji) {
    delete reactions[actor];
  } else {
    reactions[actor] = emoji;
  }

  const upd = await pool.query(
    'UPDATE messages SET reactions = $3 WHERE id = $1 AND conversation_id = $2 RETURNING *',
    [messageId, conversationId, JSON.stringify(reactions)]
  );
  return { message: mapMessageRow(upd.rows[0]) };
}

async function pgToggleVisitorReaction(conversationId, visitorId, messageId, emoji) {
  const cleanVisitorId = String(visitorId || '').trim();
  const convRes = await pool.query(
    'SELECT id FROM conversations WHERE id = $1 AND visitor_id = $2 LIMIT 1',
    [conversationId, cleanVisitorId]
  );
  if (convRes.rows.length === 0) throw httpError(404, 'Conversation not found.');
  return pgToggleReaction(conversationId, messageId, 'visitor', emoji);
}

async function pgToggleAdminReaction(conversationId, messageId, emoji, actor = 'profile') {
  const side = actor === 'visitor' ? 'visitor' : 'profile';
  return pgToggleReaction(conversationId, messageId, side, emoji);
}

// --- Stories (PostgreSQL) ---

async function pgCreateStory(profileId, body) {
  const profRes = await pool.query('SELECT id FROM profiles WHERE id = $1 LIMIT 1', [profileId]);
  if (profRes.rows.length === 0) throw httpError(404, 'Profile not found.');

  const image = String(body.image || '').trim();
  const videoUrl = String(body.videoUrl || '').trim();
  const caption = String(body.caption || '').trim();
  if (!image && !videoUrl && !caption) {
    throw httpError(400, 'Story image, video URL, or caption is required.');
  }

  const story = normalizeStory({
    id: crypto.randomUUID(),
    image,
    videoUrl,
    caption,
    time: body.time || '1h',
    duration: body.duration ?? 5,
  });

  const posRes = await pool.query(
    'SELECT COALESCE(MAX(position), -1) AS max_pos FROM stories WHERE profile_id = $1',
    [profileId]
  );
  const position = Number(posRes.rows[0].max_pos) + 1;

  await pool.query(
    `INSERT INTO stories (id, profile_id, image, video_url, caption, time, duration, position)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [story.id, profileId, story.image, story.videoUrl, story.caption, story.time, story.duration, position]
  );

  return { story };
}

async function pgUpdateStory(profileId, storyId, body) {
  const existingRes = await pool.query(
    'SELECT * FROM stories WHERE id = $1 AND profile_id = $2 LIMIT 1',
    [storyId, profileId]
  );
  if (existingRes.rows.length === 0) throw httpError(404, 'Story not found.');

  const existing = mapStoryRow(existingRes.rows[0]);
  const updated = normalizeStory({
    ...existing,
    image: body.image !== undefined ? body.image : existing.image,
    videoUrl: body.videoUrl !== undefined ? body.videoUrl : existing.videoUrl,
    caption: body.caption !== undefined ? body.caption : existing.caption,
    time: body.time !== undefined ? body.time : existing.time,
    duration: body.duration !== undefined ? body.duration : existing.duration,
  });
  if (!updated.image && !updated.videoUrl && !updated.caption) {
    throw httpError(400, 'Story image, video URL, or caption is required.');
  }

  await pool.query(
    `UPDATE stories SET image = $3, video_url = $4, caption = $5, time = $6, duration = $7
     WHERE id = $1 AND profile_id = $2`,
    [storyId, profileId, updated.image, updated.videoUrl, updated.caption, updated.time, updated.duration]
  );

  return { story: updated };
}

async function pgReorderStories(profileId, storyIds) {
  if (!Array.isArray(storyIds)) throw httpError(400, 'storyIds array is required.');
  const profRes = await pool.query('SELECT id FROM profiles WHERE id = $1 LIMIT 1', [profileId]);
  if (profRes.rows.length === 0) throw httpError(404, 'Profile not found.');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (let i = 0; i < storyIds.length; i++) {
      await client.query(
        'UPDATE stories SET position = $1 WHERE id = $2 AND profile_id = $3',
        [i, String(storyIds[i]), profileId]
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  const res = await pool.query(
    'SELECT * FROM stories WHERE profile_id = $1 ORDER BY position ASC, created_at ASC',
    [profileId]
  );
  return { stories: res.rows.map(mapStoryRow) };
}

async function pgDeleteStory(profileId, storyId) {
  const res = await pool.query(
    'DELETE FROM stories WHERE id = $1 AND profile_id = $2 RETURNING id',
    [storyId, profileId]
  );
  if (res.rows.length === 0) throw httpError(404, 'Story not found.');
  return { deleted: true };
}

// --- Highlights (PostgreSQL) ---

async function pgCreateHighlight(profileId, body) {
  const profRes = await pool.query('SELECT id FROM profiles WHERE id = $1 LIMIT 1', [profileId]);
  if (profRes.rows.length === 0) throw httpError(404, 'Profile not found.');

  const title = String(body.title || '').trim().slice(0, 40);
  if (!title) throw httpError(400, 'Highlight title is required.');
  const cover = String(body.cover || '').trim().slice(0, 2000);

  const id = crypto.randomUUID();
  const posRes = await pool.query(
    'SELECT COALESCE(MAX(position), -1) AS max_pos FROM highlights WHERE profile_id = $1',
    [profileId]
  );
  const position = Number(posRes.rows[0].max_pos) + 1;

  await pool.query(
    `INSERT INTO highlights (id, profile_id, title, cover, position) VALUES ($1,$2,$3,$4,$5)`,
    [id, profileId, title, cover, position]
  );
  return { highlight: { id, title, cover, slides: [] } };
}

async function pgUpdateHighlight(profileId, highlightId, body) {
  const existingRes = await pool.query(
    'SELECT * FROM highlights WHERE id = $1 AND profile_id = $2 LIMIT 1',
    [highlightId, profileId]
  );
  if (existingRes.rows.length === 0) throw httpError(404, 'Highlight not found.');
  const existing = existingRes.rows[0];
  const title = body.title !== undefined ? String(body.title).trim().slice(0, 40) : existing.title;
  if (!title) throw httpError(400, 'Highlight title is required.');
  const cover = body.cover !== undefined ? String(body.cover).trim().slice(0, 2000) : existing.cover;

  await pool.query(
    'UPDATE highlights SET title = $3, cover = $4 WHERE id = $1 AND profile_id = $2',
    [highlightId, profileId, title, cover]
  );
  const slidesRes = await pool.query(
    'SELECT * FROM highlight_slides WHERE highlight_id = $1 ORDER BY position ASC, created_at ASC',
    [highlightId]
  );
  return { highlight: { id: highlightId, title, cover, slides: slidesRes.rows.map(mapStoryRow) } };
}

async function pgReorderHighlights(profileId, highlightIds) {
  if (!Array.isArray(highlightIds)) throw httpError(400, 'highlightIds array is required.');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (let i = 0; i < highlightIds.length; i++) {
      await client.query(
        'UPDATE highlights SET position = $1 WHERE id = $2 AND profile_id = $3',
        [i, String(highlightIds[i]), profileId]
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  return { highlights: await pgLoadProfileHighlights(profileId) };
}

async function pgDeleteHighlight(profileId, highlightId) {
  const res = await pool.query(
    'DELETE FROM highlights WHERE id = $1 AND profile_id = $2 RETURNING id',
    [highlightId, profileId]
  );
  if (res.rows.length === 0) throw httpError(404, 'Highlight not found.');
  return { deleted: true };
}

async function pgCreateHighlightSlide(profileId, highlightId, body) {
  const hRes = await pool.query(
    'SELECT id FROM highlights WHERE id = $1 AND profile_id = $2 LIMIT 1',
    [highlightId, profileId]
  );
  if (hRes.rows.length === 0) throw httpError(404, 'Highlight not found.');

  const slide = normalizeStory({
    id: crypto.randomUUID(),
    image: body.image || '',
    videoUrl: body.videoUrl || '',
    caption: body.caption || '',
    time: body.time || '',
    duration: body.duration ?? 5,
  });
  if (!slide.image && !slide.videoUrl && !slide.caption) {
    throw httpError(400, 'Slide image, video URL, or caption is required.');
  }

  const posRes = await pool.query(
    'SELECT COALESCE(MAX(position), -1) AS max_pos FROM highlight_slides WHERE highlight_id = $1',
    [highlightId]
  );
  const position = Number(posRes.rows[0].max_pos) + 1;

  await pool.query(
    `INSERT INTO highlight_slides (id, highlight_id, image, video_url, caption, time, duration, position)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [slide.id, highlightId, slide.image, slide.videoUrl, slide.caption, slide.time, slide.duration, position]
  );
  return { slide };
}

async function pgUpdateHighlightSlide(profileId, highlightId, slideId, body) {
  const existingRes = await pool.query(
    `SELECT hs.* FROM highlight_slides hs
     JOIN highlights h ON h.id = hs.highlight_id
     WHERE hs.id = $1 AND hs.highlight_id = $2 AND h.profile_id = $3 LIMIT 1`,
    [slideId, highlightId, profileId]
  );
  if (existingRes.rows.length === 0) throw httpError(404, 'Highlight slide not found.');
  const existing = mapStoryRow(existingRes.rows[0]);
  const updated = normalizeStory({
    ...existing,
    image: body.image !== undefined ? body.image : existing.image,
    videoUrl: body.videoUrl !== undefined ? body.videoUrl : existing.videoUrl,
    caption: body.caption !== undefined ? body.caption : existing.caption,
    time: body.time !== undefined ? body.time : existing.time,
    duration: body.duration !== undefined ? body.duration : existing.duration,
  });
  if (!updated.image && !updated.videoUrl && !updated.caption) {
    throw httpError(400, 'Slide image, video URL, or caption is required.');
  }
  await pool.query(
    `UPDATE highlight_slides SET image = $3, video_url = $4, caption = $5, time = $6, duration = $7
     WHERE id = $1 AND highlight_id = $2`,
    [slideId, highlightId, updated.image, updated.videoUrl, updated.caption, updated.time, updated.duration]
  );
  return { slide: updated };
}

async function pgReorderHighlightSlides(profileId, highlightId, slideIds) {
  if (!Array.isArray(slideIds)) throw httpError(400, 'slideIds array is required.');
  const hRes = await pool.query(
    'SELECT id FROM highlights WHERE id = $1 AND profile_id = $2 LIMIT 1',
    [highlightId, profileId]
  );
  if (hRes.rows.length === 0) throw httpError(404, 'Highlight not found.');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (let i = 0; i < slideIds.length; i++) {
      await client.query(
        'UPDATE highlight_slides SET position = $1 WHERE id = $2 AND highlight_id = $3',
        [i, String(slideIds[i]), highlightId]
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  const res = await pool.query(
    'SELECT * FROM highlight_slides WHERE highlight_id = $1 ORDER BY position ASC, created_at ASC',
    [highlightId]
  );
  return { slides: res.rows.map(mapStoryRow) };
}

async function pgDeleteHighlightSlide(profileId, highlightId, slideId) {
  const res = await pool.query(
    `DELETE FROM highlight_slides hs
     USING highlights h
     WHERE hs.highlight_id = h.id AND hs.id = $1 AND hs.highlight_id = $2 AND h.profile_id = $3
     RETURNING hs.id`,
    [slideId, highlightId, profileId]
  );
  if (res.rows.length === 0) throw httpError(404, 'Highlight slide not found.');
  return { deleted: true };
}

// ============================================================================
// Local JSON File Fallback (when DATABASE_URL is not set)
// ============================================================================

function resolveJsonDefaults(data) {
  const dp = {
    x: data.defaultProfiles?.x ?? data.defaultProfileId ?? null,
    instagram: data.defaultProfiles?.instagram ?? null,
    tiktok: data.defaultProfiles?.tiktok ?? null,
  };
  for (const plat of VALID_PLATFORMS) {
    const platProfiles = data.profiles.filter((p) => p.platform === plat);
    if (!dp[plat] || !platProfiles.some((p) => p.id === dp[plat])) {
      dp[plat] = platProfiles[0] ? platProfiles[0].id : null;
    }
  }
  return dp;
}

function jsonRead() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DATA_FILE)) {
    const seed = loadLocalSeedData();
    jsonWrite(seed);
    return seed;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'));
    const profiles = Array.isArray(parsed.profiles)
      ? parsed.profiles.map(normalizeProfile)
      : structuredClone(SEED_DATA.profiles);
    const defaultProfiles = resolveJsonDefaults({ ...parsed, profiles });
    const conversations = Array.isArray(parsed.conversations) ? parsed.conversations : [];
    return {
      defaultProfileId: defaultProfiles.x,
      defaultProfiles,
      profiles,
      conversations,
    };
  } catch {
    const seed = structuredClone(SEED_DATA);
    jsonWrite(seed);
    return seed;
  }
}

function jsonWrite(data) {
  const tmpPath = DATA_FILE + '.tmp';
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmpPath, DATA_FILE);
}

function jsonFindProfile(data, identifier, platform = 'x') {
  const plat = normalizePlatform(platform);
  const platProfiles = data.profiles.filter((p) => p.platform === plat);
  if (!identifier || identifier === 'default') {
    const defId = data.defaultProfiles?.[plat];
    return platProfiles.find((p) => p.id === defId) || platProfiles[0] || null;
  }
  const clean = String(identifier).trim().replace(/^@+/, '').toLowerCase();
  return (
    platProfiles.find(
      (p) =>
        p.id.toLowerCase() === clean ||
        p.handle.toLowerCase() === clean ||
        p.username.replace(/^@+/, '').toLowerCase() === clean
    ) || null
  );
}

const jsonStore = {
  async init() {
    jsonRead();
  },
  async healthCheck() {
    return { status: 'ok', storage: 'json' };
  },
  async getAllData(platformFilter = null) {
    const data = jsonRead();
    if (!platformFilter) return data;
    const plat = normalizePlatform(platformFilter);
    return {
      defaultProfileId: data.defaultProfileId,
      defaultProfiles: data.defaultProfiles,
      profiles: data.profiles.filter((p) => p.platform === plat),
    };
  },
  async getProfile(identifier, platform = 'x') {
    const plat = normalizePlatform(platform);
    const data = jsonRead();
    const profile = jsonFindProfile(data, identifier, plat);
    if (!profile) return null;
    return { profile, isDefault: profile.id === data.defaultProfiles?.[plat] };
  },
  async createProfile(body) {
    const platform = normalizePlatform(body.platform);
    const name = String(body.name || '').trim();
    const handle = sanitizeHandle(body.username || body.handle);
    if (!name || !handle) {
      throw httpError(400, 'Display name and valid username are required.');
    }
    const data = jsonRead();
    if (
      data.profiles.some(
        (p) => p.platform === platform && p.handle.toLowerCase() === handle.toLowerCase()
      )
    ) {
      throw httpError(409, `Username @${handle} already exists on ${platform}.`);
    }
    let id = platform === 'x' ? handle.toLowerCase() : `${platform}-${handle.toLowerCase()}`;
    if (data.profiles.some((p) => p.id.toLowerCase() === id.toLowerCase())) {
      id = crypto.randomUUID();
    }
    const profile = normalizeProfile({
      id,
      platform,
      name,
      handle,
      username: '@' + handle,
      avatar: body.avatar || '',
      cover: body.cover || '',
      bio: body.bio || '',
      category: body.category || '',
      location: body.location || '',
      website: body.website || '',
      joined:
        body.joined ||
        new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
      following: body.following ?? '0',
      followers: body.followers ?? '0',
      likesCount: body.likesCount ?? '0',
      postsCount: body.postsCount ?? '',
      verified: Boolean(body.verified),
      badgeColor: body.badgeColor || 'blue',
      posts: [],
    });
    data.profiles.unshift(profile);
    if (body.isDefault || !data.defaultProfiles[platform]) {
      data.defaultProfiles[platform] = profile.id;
    }
    data.defaultProfileId = data.defaultProfiles.x;
    jsonWrite(data);
    return { profile, defaultProfileId: data.defaultProfileId, defaultProfiles: data.defaultProfiles };
  },
  async updateProfile(id, body) {
    const data = jsonRead();
    const index = data.profiles.findIndex((p) => p.id === id);
    if (index === -1) throw httpError(404, 'Profile not found.');
    const existing = data.profiles[index];
    const platform = existing.platform;
    const name = body.name !== undefined ? String(body.name).trim() : existing.name;
    const handle =
      body.username !== undefined || body.handle !== undefined
        ? sanitizeHandle(body.username ?? body.handle)
        : existing.handle;
    if (!name || !handle) {
      throw httpError(400, 'Display name and valid username are required.');
    }
    if (
      data.profiles.some(
        (p, i) =>
          i !== index &&
          p.platform === platform &&
          p.handle.toLowerCase() === handle.toLowerCase()
      )
    ) {
      throw httpError(409, `Username @${handle} is already taken on ${platform}.`);
    }
    const updated = normalizeProfile({
      ...existing,
      platform,
      name,
      handle,
      username: '@' + handle,
      avatar: body.avatar !== undefined ? body.avatar : existing.avatar,
      cover: body.cover !== undefined ? body.cover : existing.cover,
      bio: body.bio !== undefined ? body.bio : existing.bio,
      category: body.category !== undefined ? body.category : existing.category,
      location: body.location !== undefined ? body.location : existing.location,
      website: body.website !== undefined ? body.website : existing.website,
      joined: body.joined !== undefined ? body.joined : existing.joined,
      following: body.following !== undefined ? body.following : existing.following,
      followers: body.followers !== undefined ? body.followers : existing.followers,
      likesCount: body.likesCount !== undefined ? body.likesCount : existing.likesCount,
      postsCount: body.postsCount !== undefined ? body.postsCount : existing.postsCount,
      verified: body.verified !== undefined ? Boolean(body.verified) : existing.verified,
      badgeColor: body.badgeColor !== undefined ? body.badgeColor : existing.badgeColor,
      posts: existing.posts,
      stories: existing.stories || [],
      highlights: existing.highlights || [],
    });
    data.profiles[index] = updated;
    if (body.isDefault) {
      data.defaultProfiles[platform] = updated.id;
      data.defaultProfileId = data.defaultProfiles.x;
    }
    jsonWrite(data);
    return { profile: updated, defaultProfileId: data.defaultProfileId, defaultProfiles: data.defaultProfiles };
  },
  async setDefaultProfile(id) {
    const data = jsonRead();
    const profile = data.profiles.find((p) => p.id === id);
    if (!profile) throw httpError(404, 'Profile not found.');
    data.defaultProfiles[profile.platform] = id;
    data.defaultProfileId = data.defaultProfiles.x;
    jsonWrite(data);
    return { defaultProfileId: data.defaultProfileId, defaultProfiles: data.defaultProfiles };
  },
  async deleteProfile(id) {
    const data = jsonRead();
    const index = data.profiles.findIndex((p) => p.id === id);
    if (index === -1) throw httpError(404, 'Profile not found.');
    const removed = data.profiles[index];
    data.profiles.splice(index, 1);
    if (data.defaultProfiles[removed.platform] === id) {
      const next = data.profiles.find((p) => p.platform === removed.platform);
      data.defaultProfiles[removed.platform] = next ? next.id : null;
    }
    data.defaultProfileId = data.defaultProfiles.x;
    jsonWrite(data);
    return { deleted: true, defaultProfileId: data.defaultProfileId, defaultProfiles: data.defaultProfiles };
  },
  async createPost(profileId, body) {
    const data = jsonRead();
    const profile = data.profiles.find((p) => p.id === profileId);
    if (!profile) throw httpError(404, 'Profile not found.');
    const text = String(body.text || '').trim();
    const image = String(body.image || '').trim();
    const videoUrl = String(body.videoUrl || '').trim();
    const sourceUrl = String(body.sourceUrl || '').trim();
    if (!text && !image && !videoUrl && !sourceUrl) {
      throw httpError(400, 'Post URL, text, image, or video URL is required.');
    }
    const post = normalizePost({
      id: crypto.randomUUID(),
      text,
      image,
      videoUrl,
      sourceUrl,
      postType: body.postType || 'post',
      time: body.time || 'now',
      replies: body.replies ?? '0',
      reposts: body.reposts ?? '0',
      likes: body.likes ?? '0',
      views: body.views ?? '0',
      pinned: Boolean(body.pinned),
    });
    if (post.pinned) profile.posts.forEach((p) => (p.pinned = false));
    if (body.position === 'bottom') profile.posts.push(post);
    else profile.posts.unshift(post);
    jsonWrite(data);
    return { post };
  },
  async updatePost(profileId, postId, body) {
    const data = jsonRead();
    const profile = data.profiles.find((p) => p.id === profileId);
    if (!profile) throw httpError(404, 'Profile not found.');
    const postIndex = profile.posts.findIndex((p) => p.id === postId);
    if (postIndex === -1) throw httpError(404, 'Post not found.');
    const existing = profile.posts[postIndex];
    const text = body.text !== undefined ? String(body.text).trim() : existing.text;
    const image = body.image !== undefined ? String(body.image).trim() : existing.image;
    const videoUrl = body.videoUrl !== undefined ? String(body.videoUrl).trim() : existing.videoUrl;
    const sourceUrl = body.sourceUrl !== undefined ? String(body.sourceUrl).trim() : existing.sourceUrl;
    if (!text && !image && !videoUrl && !sourceUrl) {
      throw httpError(400, 'Post URL, text, image, or video URL is required.');
    }
    const pinned = body.pinned !== undefined ? Boolean(body.pinned) : existing.pinned;
    if (pinned) profile.posts.forEach((p) => (p.pinned = false));
    const updated = normalizePost({
      ...existing,
      text,
      image,
      videoUrl,
      sourceUrl,
      postType: body.postType !== undefined ? body.postType : existing.postType,
      time: body.time !== undefined ? body.time : existing.time,
      replies: body.replies !== undefined ? body.replies : existing.replies,
      reposts: body.reposts !== undefined ? body.reposts : existing.reposts,
      likes: body.likes !== undefined ? body.likes : existing.likes,
      views: body.views !== undefined ? body.views : existing.views,
      pinned,
    });
    profile.posts[postIndex] = updated;
    jsonWrite(data);
    return { post: updated };
  },
  async reorderPosts(profileId, postIds) {
    if (!Array.isArray(postIds)) throw httpError(400, 'postIds array is required.');
    const data = jsonRead();
    const profile = data.profiles.find((p) => p.id === profileId);
    if (!profile) throw httpError(404, 'Profile not found.');
    const byId = new Map(profile.posts.map((p) => [p.id, p]));
    const reordered = [];
    for (const pid of postIds) {
      if (byId.has(pid)) {
        reordered.push(byId.get(pid));
        byId.delete(pid);
      }
    }
    for (const remaining of byId.values()) reordered.push(remaining);
    profile.posts = reordered;
    jsonWrite(data);
    return { posts: profile.posts };
  },
  async deletePost(profileId, postId) {
    const data = jsonRead();
    const profile = data.profiles.find((p) => p.id === profileId);
    if (!profile) throw httpError(404, 'Profile not found.');
    const postIndex = profile.posts.findIndex((p) => p.id === postId);
    if (postIndex === -1) throw httpError(404, 'Post not found.');
    profile.posts.splice(postIndex, 1);
    jsonWrite(data);
    return { deleted: true };
  },
  async getOrCreateConversation({ profileId, identifier, platform = 'x', visitorId, visitorName }) {
    const cleanVisitorId = String(visitorId || '').trim().slice(0, 100);
    if (!cleanVisitorId) throw httpError(400, 'visitorId is required.');
    const cleanVisitorName = String(visitorName || '').trim().slice(0, 60) || 'Guest';
    const data = jsonRead();
    const profile = profileId
      ? data.profiles.find((p) => p.id === profileId)
      : jsonFindProfile(data, identifier || 'default', platform || 'x');
    if (!profile) throw httpError(404, 'Profile not found.');

    let conv = data.conversations.find(
      (c) => c.profileId === profile.id && c.visitorId === cleanVisitorId
    );
    if (!conv) {
      const now = new Date().toISOString();
      conv = {
        id: crypto.randomUUID(),
        profileId: profile.id,
        visitorId: cleanVisitorId,
        visitorName: cleanVisitorName,
        unreadForAdmin: 0,
        createdAt: now,
        updatedAt: now,
        messages: [],
      };
      data.conversations.push(conv);
      jsonWrite(data);
    } else if (visitorName && cleanVisitorName !== conv.visitorName) {
      conv.visitorName = cleanVisitorName;
      jsonWrite(data);
    }
    const { messages, ...convMeta } = conv;
    return {
      conversation: convMeta,
      profile: { ...profile, actualPostsCount: profile.posts.length },
      messages: messages || [],
    };
  },
  async getVisitorConversation(conversationId, visitorId) {
    const data = jsonRead();
    const conv = data.conversations.find(
      (c) => c.id === conversationId && c.visitorId === String(visitorId || '').trim()
    );
    if (!conv) throw httpError(404, 'Conversation not found.');
    const { messages, ...convMeta } = conv;
    return { conversation: convMeta, messages: messages || [] };
  },
  async sendVisitorMessage(conversationId, visitorId, body) {
    const data = jsonRead();
    const conv = data.conversations.find(
      (c) => c.id === conversationId && c.visitorId === String(visitorId || '').trim()
    );
    if (!conv) throw httpError(404, 'Conversation not found.');
    const text = String(body.text || '').trim().slice(0, 4000);
    const image = String(body.image || '').trim().slice(0, 2000);
    const audio = String(body.audio || '').trim().slice(0, 2000);
    const audioDuration = Math.max(0, Math.min(600, Math.round(Number(body.audioDuration) || 0)));
    if (!text && !image && !audio) throw httpError(400, 'Message text, image, or voice note is required.');
    const now = new Date().toISOString();
    conv.messages = conv.messages || [];
    const rawReplyId = String(body.replyToId || '').trim();
    const ref = rawReplyId ? conv.messages.find((m) => m.id === rawReplyId) : null;
    const message = {
      id: crypto.randomUUID(),
      conversationId,
      sender: 'visitor',
      text,
      image,
      audio,
      audioDuration,
      reactions: {},
      replyToId: ref ? ref.id : '',
      replyToSender: ref ? ref.sender : '',
      replyToText: ref ? (ref.text || (ref.audio ? 'Voice message' : ref.image ? 'Photo' : '')).slice(0, 200) : '',
      createdAt: now,
    };
    conv.messages.push(message);
    conv.unreadForAdmin = Number(conv.unreadForAdmin || 0) + 1;
    conv.updatedAt = now;
    if (body.visitorName) conv.visitorName = String(body.visitorName).trim().slice(0, 60) || conv.visitorName;
    jsonWrite(data);
    return { message };
  },
  async listConversations(profileId = null) {
    const data = jsonRead();
    const profilesById = new Map(data.profiles.map((p) => [p.id, p]));
    const conversations = data.conversations
      .filter((c) => (!profileId || c.profileId === profileId) && (c.messages || []).length > 0 && profilesById.has(c.profileId))
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
      .map((c) => {
        const p = profilesById.get(c.profileId);
        const last = c.messages[c.messages.length - 1];
        const { messages, ...meta } = c;
        return {
          ...meta,
          messageCount: messages.length,
          lastMessage: last ? (last.text || (last.audio ? '[Voice message]' : last.image ? '[Photo]' : '')) : '',
          lastSender: last ? last.sender : 'visitor',
          profile: {
            id: p.id,
            name: p.name,
            handle: p.handle,
            username: p.username,
            avatar: p.avatar,
            platform: p.platform,
            verified: p.verified,
            badgeColor: p.badgeColor,
          },
        };
      });
    const totalUnread = conversations.reduce((sum, c) => sum + Number(c.unreadForAdmin || 0), 0);
    return { conversations, totalUnread };
  },
  async getAdminConversation(conversationId) {
    const data = jsonRead();
    const conv = data.conversations.find((c) => c.id === conversationId);
    if (!conv) throw httpError(404, 'Conversation not found.');
    const p = data.profiles.find((x) => x.id === conv.profileId);
    if (!p) throw httpError(404, 'Profile not found.');
    conv.unreadForAdmin = 0;
    jsonWrite(data);
    const { messages, ...meta } = conv;
    return {
      conversation: meta,
      profile: {
        id: p.id, name: p.name, handle: p.handle, username: p.username,
        avatar: p.avatar, platform: p.platform, verified: p.verified, badgeColor: p.badgeColor,
      },
      messages: messages || [],
    };
  },
  async sendAdminMessage(conversationId, body) {
    const data = jsonRead();
    const conv = data.conversations.find((c) => c.id === conversationId);
    if (!conv) throw httpError(404, 'Conversation not found.');
    const text = String(body.text || '').trim().slice(0, 4000);
    const image = String(body.image || '').trim().slice(0, 2000);
    const audio = String(body.audio || '').trim().slice(0, 2000);
    const audioDuration = Math.max(0, Math.min(600, Math.round(Number(body.audioDuration) || 0)));
    if (!text && !image && !audio) throw httpError(400, 'Message text, image, or voice note is required.');
    const now = new Date().toISOString();
    conv.messages = conv.messages || [];
    const rawReplyId = String(body.replyToId || '').trim();
    const ref = rawReplyId ? conv.messages.find((m) => m.id === rawReplyId) : null;
    const message = {
      id: crypto.randomUUID(),
      conversationId,
      sender: body.sender === 'visitor' ? 'visitor' : 'profile',
      text,
      image,
      audio,
      audioDuration,
      reactions: {},
      replyToId: ref ? ref.id : '',
      replyToSender: ref ? ref.sender : '',
      replyToText: ref ? (ref.text || (ref.audio ? 'Voice message' : ref.image ? 'Photo' : '')).slice(0, 200) : '',
      createdAt: now,
    };
    conv.messages.push(message);
    conv.unreadForAdmin = 0;
    conv.updatedAt = now;
    jsonWrite(data);
    return { message };
  },
  async deleteConversation(conversationId) {
    const data = jsonRead();
    const idx = data.conversations.findIndex((c) => c.id === conversationId);
    if (idx === -1) throw httpError(404, 'Conversation not found.');
    data.conversations.splice(idx, 1);
    jsonWrite(data);
    return { deleted: true };
  },
  async deleteMessage(messageId) {
    const data = jsonRead();
    for (const conv of data.conversations) {
      const idx = (conv.messages || []).findIndex((m) => m.id === messageId);
      if (idx !== -1) {
        conv.messages.splice(idx, 1);
        jsonWrite(data);
        return { deleted: true };
      }
    }
    throw httpError(404, 'Message not found.');
  },
  async toggleVisitorReaction(conversationId, visitorId, messageId, emoji) {
    const data = jsonRead();
    const conv = data.conversations.find(
      (c) => c.id === conversationId && c.visitorId === String(visitorId || '').trim()
    );
    if (!conv) throw httpError(404, 'Conversation not found.');
    const msg = (conv.messages || []).find((m) => m.id === messageId);
    if (!msg) throw httpError(404, 'Message not found.');
    msg.reactions = parseReactions(msg.reactions);
    const clean = String(emoji || '').trim().slice(0, 16);
    if (!clean || msg.reactions.visitor === clean) delete msg.reactions.visitor;
    else msg.reactions.visitor = clean;
    jsonWrite(data);
    return { message: msg };
  },
  async toggleAdminReaction(conversationId, messageId, emoji, actor = 'profile') {
    const data = jsonRead();
    const conv = data.conversations.find((c) => c.id === conversationId);
    if (!conv) throw httpError(404, 'Conversation not found.');
    const msg = (conv.messages || []).find((m) => m.id === messageId);
    if (!msg) throw httpError(404, 'Message not found.');
    const side = actor === 'visitor' ? 'visitor' : 'profile';
    msg.reactions = parseReactions(msg.reactions);
    const clean = String(emoji || '').trim().slice(0, 16);
    if (!clean || msg.reactions[side] === clean) delete msg.reactions[side];
    else msg.reactions[side] = clean;
    jsonWrite(data);
    return { message: msg };
  },
  async createStory(profileId, body) {
    const data = jsonRead();
    const profile = data.profiles.find((p) => p.id === profileId);
    if (!profile) throw httpError(404, 'Profile not found.');
    const story = normalizeStory({
      id: crypto.randomUUID(),
      image: body.image || '',
      videoUrl: body.videoUrl || '',
      caption: body.caption || '',
      time: body.time || '1h',
      duration: body.duration ?? 5,
    });
    if (!story.image && !story.videoUrl && !story.caption) {
      throw httpError(400, 'Story image, video URL, or caption is required.');
    }
    profile.stories = profile.stories || [];
    profile.stories.push(story);
    jsonWrite(data);
    return { story };
  },
  async updateStory(profileId, storyId, body) {
    const data = jsonRead();
    const profile = data.profiles.find((p) => p.id === profileId);
    if (!profile) throw httpError(404, 'Profile not found.');
    profile.stories = profile.stories || [];
    const idx = profile.stories.findIndex((s) => s.id === storyId);
    if (idx === -1) throw httpError(404, 'Story not found.');
    const existing = profile.stories[idx];
    const updated = normalizeStory({
      ...existing,
      image: body.image !== undefined ? body.image : existing.image,
      videoUrl: body.videoUrl !== undefined ? body.videoUrl : existing.videoUrl,
      caption: body.caption !== undefined ? body.caption : existing.caption,
      time: body.time !== undefined ? body.time : existing.time,
      duration: body.duration !== undefined ? body.duration : existing.duration,
    });
    if (!updated.image && !updated.videoUrl && !updated.caption) {
      throw httpError(400, 'Story image, video URL, or caption is required.');
    }
    profile.stories[idx] = updated;
    jsonWrite(data);
    return { story: updated };
  },
  async reorderStories(profileId, storyIds) {
    if (!Array.isArray(storyIds)) throw httpError(400, 'storyIds array is required.');
    const data = jsonRead();
    const profile = data.profiles.find((p) => p.id === profileId);
    if (!profile) throw httpError(404, 'Profile not found.');
    const byId = new Map((profile.stories || []).map((s) => [s.id, s]));
    const reordered = [];
    for (const sid of storyIds) {
      if (byId.has(sid)) {
        reordered.push(byId.get(sid));
        byId.delete(sid);
      }
    }
    for (const rem of byId.values()) reordered.push(rem);
    profile.stories = reordered;
    jsonWrite(data);
    return { stories: profile.stories };
  },
  async deleteStory(profileId, storyId) {
    const data = jsonRead();
    const profile = data.profiles.find((p) => p.id === profileId);
    if (!profile) throw httpError(404, 'Profile not found.');
    profile.stories = profile.stories || [];
    const idx = profile.stories.findIndex((s) => s.id === storyId);
    if (idx === -1) throw httpError(404, 'Story not found.');
    profile.stories.splice(idx, 1);
    jsonWrite(data);
    return { deleted: true };
  },
  async createHighlight(profileId, body) {
    const data = jsonRead();
    const profile = data.profiles.find((p) => p.id === profileId);
    if (!profile) throw httpError(404, 'Profile not found.');
    const title = String(body.title || '').trim().slice(0, 40);
    if (!title) throw httpError(400, 'Highlight title is required.');
    const highlight = normalizeHighlight({
      id: crypto.randomUUID(),
      title,
      cover: body.cover || '',
      slides: [],
    });
    profile.highlights = profile.highlights || [];
    profile.highlights.push(highlight);
    jsonWrite(data);
    return { highlight };
  },
  async updateHighlight(profileId, highlightId, body) {
    const data = jsonRead();
    const profile = data.profiles.find((p) => p.id === profileId);
    if (!profile) throw httpError(404, 'Profile not found.');
    const h = (profile.highlights || []).find((x) => x.id === highlightId);
    if (!h) throw httpError(404, 'Highlight not found.');
    if (body.title !== undefined) {
      const t = String(body.title).trim().slice(0, 40);
      if (!t) throw httpError(400, 'Highlight title is required.');
      h.title = t;
    }
    if (body.cover !== undefined) h.cover = String(body.cover).trim().slice(0, 2000);
    jsonWrite(data);
    return { highlight: h };
  },
  async reorderHighlights(profileId, highlightIds) {
    if (!Array.isArray(highlightIds)) throw httpError(400, 'highlightIds array is required.');
    const data = jsonRead();
    const profile = data.profiles.find((p) => p.id === profileId);
    if (!profile) throw httpError(404, 'Profile not found.');
    const byId = new Map((profile.highlights || []).map((h) => [h.id, h]));
    const reordered = [];
    for (const hid of highlightIds) {
      if (byId.has(hid)) {
        reordered.push(byId.get(hid));
        byId.delete(hid);
      }
    }
    for (const rem of byId.values()) reordered.push(rem);
    profile.highlights = reordered;
    jsonWrite(data);
    return { highlights: profile.highlights };
  },
  async deleteHighlight(profileId, highlightId) {
    const data = jsonRead();
    const profile = data.profiles.find((p) => p.id === profileId);
    if (!profile) throw httpError(404, 'Profile not found.');
    profile.highlights = profile.highlights || [];
    const idx = profile.highlights.findIndex((h) => h.id === highlightId);
    if (idx === -1) throw httpError(404, 'Highlight not found.');
    profile.highlights.splice(idx, 1);
    jsonWrite(data);
    return { deleted: true };
  },
  async createHighlightSlide(profileId, highlightId, body) {
    const data = jsonRead();
    const profile = data.profiles.find((p) => p.id === profileId);
    if (!profile) throw httpError(404, 'Profile not found.');
    const h = (profile.highlights || []).find((x) => x.id === highlightId);
    if (!h) throw httpError(404, 'Highlight not found.');
    const slide = normalizeStory({
      id: crypto.randomUUID(),
      image: body.image || '',
      videoUrl: body.videoUrl || '',
      caption: body.caption || '',
      time: body.time || '',
      duration: body.duration ?? 5,
    });
    if (!slide.image && !slide.videoUrl && !slide.caption) {
      throw httpError(400, 'Slide image, video URL, or caption is required.');
    }
    h.slides = h.slides || [];
    h.slides.push(slide);
    jsonWrite(data);
    return { slide };
  },
  async updateHighlightSlide(profileId, highlightId, slideId, body) {
    const data = jsonRead();
    const profile = data.profiles.find((p) => p.id === profileId);
    if (!profile) throw httpError(404, 'Profile not found.');
    const h = (profile.highlights || []).find((x) => x.id === highlightId);
    if (!h) throw httpError(404, 'Highlight not found.');
    const idx = (h.slides || []).findIndex((s) => s.id === slideId);
    if (idx === -1) throw httpError(404, 'Highlight slide not found.');
    const existing = h.slides[idx];
    const updated = normalizeStory({
      ...existing,
      image: body.image !== undefined ? body.image : existing.image,
      videoUrl: body.videoUrl !== undefined ? body.videoUrl : existing.videoUrl,
      caption: body.caption !== undefined ? body.caption : existing.caption,
      time: body.time !== undefined ? body.time : existing.time,
      duration: body.duration !== undefined ? body.duration : existing.duration,
    });
    if (!updated.image && !updated.videoUrl && !updated.caption) {
      throw httpError(400, 'Slide image, video URL, or caption is required.');
    }
    h.slides[idx] = updated;
    jsonWrite(data);
    return { slide: updated };
  },
  async reorderHighlightSlides(profileId, highlightId, slideIds) {
    if (!Array.isArray(slideIds)) throw httpError(400, 'slideIds array is required.');
    const data = jsonRead();
    const profile = data.profiles.find((p) => p.id === profileId);
    if (!profile) throw httpError(404, 'Profile not found.');
    const h = (profile.highlights || []).find((x) => x.id === highlightId);
    if (!h) throw httpError(404, 'Highlight not found.');
    const byId = new Map((h.slides || []).map((s) => [s.id, s]));
    const reordered = [];
    for (const sid of slideIds) {
      if (byId.has(sid)) {
        reordered.push(byId.get(sid));
        byId.delete(sid);
      }
    }
    for (const rem of byId.values()) reordered.push(rem);
    h.slides = reordered;
    jsonWrite(data);
    return { slides: h.slides };
  },
  async deleteHighlightSlide(profileId, highlightId, slideId) {
    const data = jsonRead();
    const profile = data.profiles.find((p) => p.id === profileId);
    if (!profile) throw httpError(404, 'Profile not found.');
    const h = (profile.highlights || []).find((x) => x.id === highlightId);
    if (!h) throw httpError(404, 'Highlight not found.');
    const idx = (h.slides || []).findIndex((s) => s.id === slideId);
    if (idx === -1) throw httpError(404, 'Highlight slide not found.');
    h.slides.splice(idx, 1);
    jsonWrite(data);
    return { deleted: true };
  },
};

const pgStore = {
  init: pgInit,
  async healthCheck() {
    await pool.query('SELECT 1');
    return { status: 'ok', storage: 'postgres' };
  },
  getAllData: pgGetAllData,
  getProfile: pgGetProfile,
  createProfile: pgCreateProfile,
  updateProfile: pgUpdateProfile,
  setDefaultProfile: pgSetDefaultProfile,
  deleteProfile: pgDeleteProfile,
  createPost: pgCreatePost,
  updatePost: pgUpdatePost,
  reorderPosts: pgReorderPosts,
  deletePost: pgDeletePost,
  createStory: pgCreateStory,
  updateStory: pgUpdateStory,
  reorderStories: pgReorderStories,
  deleteStory: pgDeleteStory,
  createHighlight: pgCreateHighlight,
  updateHighlight: pgUpdateHighlight,
  reorderHighlights: pgReorderHighlights,
  deleteHighlight: pgDeleteHighlight,
  createHighlightSlide: pgCreateHighlightSlide,
  updateHighlightSlide: pgUpdateHighlightSlide,
  reorderHighlightSlides: pgReorderHighlightSlides,
  deleteHighlightSlide: pgDeleteHighlightSlide,
  getOrCreateConversation: pgGetOrCreateConversation,
  getVisitorConversation: pgGetVisitorConversation,
  sendVisitorMessage: pgSendVisitorMessage,
  listConversations: pgListConversations,
  getAdminConversation: pgGetAdminConversation,
  sendAdminMessage: pgSendAdminMessage,
  deleteConversation: pgDeleteConversation,
  deleteMessage: pgDeleteMessage,
  toggleVisitorReaction: pgToggleVisitorReaction,
  toggleAdminReaction: pgToggleAdminReaction,
};

const store = USE_POSTGRES ? pgStore : jsonStore;

module.exports = {
  ...store,
  storageType: USE_POSTGRES ? 'postgres' : 'json',
  normalizePlatform,
};
