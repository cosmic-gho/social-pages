const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const ROOT_DIR = __dirname;
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : ROOT_DIR;
const DATA_FILE = path.join(DATA_DIR, 'profiles.json');
const DATABASE_URL = (process.env.DATABASE_URL || '').trim();
const USE_POSTGRES = Boolean(DATABASE_URL);

const SEED_DATA = {
  defaultProfileId: 'elonmusk',
  profiles: [
    {
      id: 'elonmusk',
      name: 'Elon Musk',
      username: '@elonmusk',
      handle: 'elonmusk',
      avatar: 'https://pbs.twimg.com/profile_images/2122506092437504001/NSS4RHyZ_400x400.jpg',
      cover: '',
      bio: '',
      location: '',
      website: '',
      joined: 'September 2009',
      following: '1,410',
      followers: '239.2M',
      verified: true,
      badgeColor: 'blue',
      posts: [
        {
          id: 'seed-1',
          text: 'True',
          image: '',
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

function sanitizeHandle(raw) {
  return String(raw || '')
    .trim()
    .replace(/^@+/, '')
    .replace(/[^a-zA-Z0-9_.-]/g, '')
    .slice(0, 50);
}

function normalizePost(post) {
  return {
    id: String(post.id || crypto.randomUUID()),
    text: String(post.text || '').slice(0, 10000),
    image: String(post.image || '').trim().slice(0, 2000),
    time: String(post.time || 'now').trim().slice(0, 40) || 'now',
    replies: String(post.replies ?? '0').trim().slice(0, 30) || '0',
    reposts: String(post.reposts ?? '0').trim().slice(0, 30) || '0',
    likes: String(post.likes ?? '0').trim().slice(0, 30) || '0',
    views: String(post.views ?? '0').trim().slice(0, 30) || '0',
    pinned: Boolean(post.pinned),
  };
}

function normalizeProfile(profile) {
  const handle = sanitizeHandle(profile.handle || profile.username || profile.id || 'user');
  const badgeColor = ['blue', 'gold', 'gray'].includes(profile.badgeColor)
    ? profile.badgeColor
    : 'blue';

  return {
    id: String(profile.id || crypto.randomUUID()),
    name: String(profile.name || handle).trim().slice(0, 80) || handle,
    username: '@' + handle,
    handle,
    avatar: String(profile.avatar || '').trim().slice(0, 2000),
    cover: String(profile.cover || '').trim().slice(0, 2000),
    bio: String(profile.bio || '').slice(0, 500),
    location: String(profile.location || '').trim().slice(0, 100),
    website: String(profile.website || '').trim().slice(0, 200),
    joined: String(profile.joined || '').trim().slice(0, 80),
    following: String(profile.following ?? '0').trim().slice(0, 30) || '0',
    followers: String(profile.followers ?? '0').trim().slice(0, 30) || '0',
    verified: Boolean(profile.verified),
    badgeColor,
    posts: Array.isArray(profile.posts) ? profile.posts.map(normalizePost) : [],
  };
}

function loadLocalSeedData() {
  const localFile = path.join(ROOT_DIR, 'profiles.json');
  if (fs.existsSync(localFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(localFile, 'utf-8'));
      if (Array.isArray(parsed.profiles) && parsed.profiles.length > 0) {
        const profiles = parsed.profiles.map(normalizeProfile);
        return {
          defaultProfileId: parsed.defaultProfileId || profiles[0].id,
          profiles,
        };
      }
    } catch {
      // fall through to SEED_DATA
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

function mapProfileRow(row, posts = []) {
  return {
    id: row.id,
    name: row.name,
    username: row.username,
    handle: row.handle,
    avatar: row.avatar || '',
    cover: row.cover || '',
    bio: row.bio || '',
    location: row.location || '',
    website: row.website || '',
    joined: row.joined || '',
    following: row.following || '0',
    followers: row.followers || '0',
    verified: Boolean(row.verified),
    badgeColor: row.badge_color || 'blue',
    posts,
  };
}

function mapPostRow(row) {
  return {
    id: row.id,
    text: row.text || '',
    image: row.image || '',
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
      name TEXT NOT NULL,
      handle TEXT NOT NULL,
      username TEXT NOT NULL,
      avatar TEXT NOT NULL DEFAULT '',
      cover TEXT NOT NULL DEFAULT '',
      bio TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      website TEXT NOT NULL DEFAULT '',
      joined TEXT NOT NULL DEFAULT '',
      following TEXT NOT NULL DEFAULT '0',
      followers TEXT NOT NULL DEFAULT '0',
      verified BOOLEAN NOT NULL DEFAULT FALSE,
      badge_color TEXT NOT NULL DEFAULT 'blue',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE UNIQUE INDEX IF NOT EXISTS profiles_handle_lower_idx
      ON profiles (LOWER(handle));

    CREATE TABLE IF NOT EXISTS posts (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      text TEXT NOT NULL DEFAULT '',
      image TEXT NOT NULL DEFAULT '',
      time TEXT NOT NULL DEFAULT 'now',
      replies TEXT NOT NULL DEFAULT '0',
      reposts TEXT NOT NULL DEFAULT '0',
      likes TEXT NOT NULL DEFAULT '0',
      views TEXT NOT NULL DEFAULT '0',
      pinned BOOLEAN NOT NULL DEFAULT FALSE,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS posts_profile_pos_idx
      ON posts (profile_id, position ASC, created_at DESC);
  `);

  // Seed initial data only if profiles table is completely empty
  const { rows } = await pool.query('SELECT COUNT(*)::int AS count FROM profiles');
  if (rows[0].count === 0) {
    const seed = loadLocalSeedData();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const p of seed.profiles) {
        await client.query(
          `INSERT INTO profiles
            (id, name, handle, username, avatar, cover, bio, location, website, joined, following, followers, verified, badge_color)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
           ON CONFLICT (id) DO NOTHING`,
          [
            p.id, p.name, p.handle, p.username, p.avatar, p.cover, p.bio,
            p.location, p.website, p.joined, p.following, p.followers,
            p.verified, p.badgeColor,
          ]
        );
        for (let i = 0; i < p.posts.length; i++) {
          const post = p.posts[i];
          await client.query(
            `INSERT INTO posts
              (id, profile_id, text, image, time, replies, reposts, likes, views, pinned, position)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
             ON CONFLICT (id) DO NOTHING`,
            [
              post.id, p.id, post.text, post.image, post.time,
              post.replies, post.reposts, post.likes, post.views,
              post.pinned, i,
            ]
          );
        }
      }
      if (seed.defaultProfileId) {
        await client.query(
          `INSERT INTO app_settings (key, value) VALUES ('default_profile_id', $1)
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
          [seed.defaultProfileId]
        );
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

async function pgGetDefaultId(clientOrPool = pool) {
  const { rows } = await clientOrPool.query(
    `SELECT value FROM app_settings WHERE key = 'default_profile_id'`
  );
  return rows[0]?.value || null;
}

async function pgSetDefaultId(profileId, clientOrPool = pool) {
  if (!profileId) {
    await clientOrPool.query(`DELETE FROM app_settings WHERE key = 'default_profile_id'`);
    return;
  }
  await clientOrPool.query(
    `INSERT INTO app_settings (key, value) VALUES ('default_profile_id', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [profileId]
  );
}

async function pgGetAllData() {
  const [profilesRes, postsRes, defaultId] = await Promise.all([
    pool.query('SELECT * FROM profiles ORDER BY created_at DESC'),
    pool.query('SELECT * FROM posts ORDER BY position ASC, created_at DESC'),
    pgGetDefaultId(),
  ]);

  const postsByProfile = new Map();
  for (const row of postsRes.rows) {
    if (!postsByProfile.has(row.profile_id)) {
      postsByProfile.set(row.profile_id, []);
    }
    postsByProfile.get(row.profile_id).push(mapPostRow(row));
  }

  const profiles = profilesRes.rows.map((row) =>
    mapProfileRow(row, postsByProfile.get(row.id) || [])
  );

  let resolvedDefault = defaultId;
  if (!resolvedDefault || !profiles.some((p) => p.id === resolvedDefault)) {
    resolvedDefault = profiles[0] ? profiles[0].id : null;
  }

  return { defaultProfileId: resolvedDefault, profiles };
}

async function pgGetProfile(identifier) {
  const defaultId = await pgGetDefaultId();
  let profileRow = null;

  if (!identifier || identifier === 'default') {
    if (defaultId) {
      const res = await pool.query('SELECT * FROM profiles WHERE id = $1 LIMIT 1', [defaultId]);
      profileRow = res.rows[0] || null;
    }
    if (!profileRow) {
      const res = await pool.query('SELECT * FROM profiles ORDER BY created_at DESC LIMIT 1');
      profileRow = res.rows[0] || null;
    }
  } else {
    const clean = String(identifier).trim().replace(/^@+/, '').toLowerCase();
    const res = await pool.query(
      'SELECT * FROM profiles WHERE LOWER(id) = $1 OR LOWER(handle) = $1 LIMIT 1',
      [clean]
    );
    profileRow = res.rows[0] || null;
  }

  if (!profileRow) return null;

  const postsRes = await pool.query(
    'SELECT * FROM posts WHERE profile_id = $1 ORDER BY position ASC, created_at DESC',
    [profileRow.id]
  );

  return {
    profile: mapProfileRow(profileRow, postsRes.rows.map(mapPostRow)),
    isDefault: profileRow.id === defaultId,
  };
}

async function pgCreateProfile(body) {
  const name = String(body.name || '').trim();
  const handle = sanitizeHandle(body.username || body.handle);
  if (!name || !handle) {
    throw httpError(400, 'Display name and valid username are required.');
  }

  const existing = await pool.query(
    'SELECT id FROM profiles WHERE LOWER(handle) = $1 LIMIT 1',
    [handle.toLowerCase()]
  );
  if (existing.rows.length > 0) {
    throw httpError(409, `Username @${handle} already exists.`);
  }

  let id = handle.toLowerCase();
  const idCheck = await pool.query('SELECT id FROM profiles WHERE LOWER(id) = $1 LIMIT 1', [id]);
  if (idCheck.rows.length > 0) {
    id = crypto.randomUUID();
  }

  const profile = normalizeProfile({
    id,
    name,
    handle,
    username: '@' + handle,
    avatar: body.avatar || '',
    cover: body.cover || '',
    bio: body.bio || '',
    location: body.location || '',
    website: body.website || '',
    joined:
      body.joined ||
      new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
    following: body.following ?? '0',
    followers: body.followers ?? '0',
    verified: Boolean(body.verified),
    badgeColor: body.badgeColor || 'blue',
    posts: [],
  });

  await pool.query(
    `INSERT INTO profiles
      (id, name, handle, username, avatar, cover, bio, location, website, joined, following, followers, verified, badge_color)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [
      profile.id, profile.name, profile.handle, profile.username,
      profile.avatar, profile.cover, profile.bio, profile.location,
      profile.website, profile.joined, profile.following, profile.followers,
      profile.verified, profile.badgeColor,
    ]
  );

  let defaultProfileId = await pgGetDefaultId();
  if (body.isDefault || !defaultProfileId) {
    defaultProfileId = profile.id;
    await pgSetDefaultId(defaultProfileId);
  }

  return { profile, defaultProfileId };
}

async function pgUpdateProfile(id, body) {
  const existingRes = await pool.query('SELECT * FROM profiles WHERE id = $1 LIMIT 1', [id]);
  if (existingRes.rows.length === 0) {
    throw httpError(404, 'Profile not found.');
  }

  const existing = mapProfileRow(existingRes.rows[0]);
  const name = body.name !== undefined ? String(body.name).trim() : existing.name;
  const handle =
    body.username !== undefined || body.handle !== undefined
      ? sanitizeHandle(body.username ?? body.handle)
      : existing.handle;

  if (!name || !handle) {
    throw httpError(400, 'Display name and valid username are required.');
  }

  const dup = await pool.query(
    'SELECT id FROM profiles WHERE LOWER(handle) = $1 AND id <> $2 LIMIT 1',
    [handle.toLowerCase(), id]
  );
  if (dup.rows.length > 0) {
    throw httpError(409, `Username @${handle} is already taken.`);
  }

  const updated = normalizeProfile({
    ...existing,
    name,
    handle,
    username: '@' + handle,
    avatar: body.avatar !== undefined ? body.avatar : existing.avatar,
    cover: body.cover !== undefined ? body.cover : existing.cover,
    bio: body.bio !== undefined ? body.bio : existing.bio,
    location: body.location !== undefined ? body.location : existing.location,
    website: body.website !== undefined ? body.website : existing.website,
    joined: body.joined !== undefined ? body.joined : existing.joined,
    following: body.following !== undefined ? body.following : existing.following,
    followers: body.followers !== undefined ? body.followers : existing.followers,
    verified: body.verified !== undefined ? Boolean(body.verified) : existing.verified,
    badgeColor: body.badgeColor !== undefined ? body.badgeColor : existing.badgeColor,
  });

  await pool.query(
    `UPDATE profiles SET
      name = $2, handle = $3, username = $4, avatar = $5, cover = $6,
      bio = $7, location = $8, website = $9, joined = $10,
      following = $11, followers = $12, verified = $13, badge_color = $14
     WHERE id = $1`,
    [
      id, updated.name, updated.handle, updated.username, updated.avatar,
      updated.cover, updated.bio, updated.location, updated.website,
      updated.joined, updated.following, updated.followers,
      updated.verified, updated.badgeColor,
    ]
  );

  let defaultProfileId = await pgGetDefaultId();
  if (body.isDefault) {
    defaultProfileId = id;
    await pgSetDefaultId(id);
  }

  const postsRes = await pool.query(
    'SELECT * FROM posts WHERE profile_id = $1 ORDER BY position ASC, created_at DESC',
    [id]
  );
  updated.posts = postsRes.rows.map(mapPostRow);

  return { profile: updated, defaultProfileId };
}

async function pgSetDefaultProfile(id) {
  const res = await pool.query('SELECT id FROM profiles WHERE id = $1 LIMIT 1', [id]);
  if (res.rows.length === 0) {
    throw httpError(404, 'Profile not found.');
  }
  await pgSetDefaultId(id);
  return { defaultProfileId: id };
}

async function pgDeleteProfile(id) {
  const delRes = await pool.query('DELETE FROM profiles WHERE id = $1 RETURNING id', [id]);
  if (delRes.rows.length === 0) {
    throw httpError(404, 'Profile not found.');
  }

  let defaultProfileId = await pgGetDefaultId();
  if (defaultProfileId === id) {
    const nextRes = await pool.query(
      'SELECT id FROM profiles ORDER BY created_at DESC LIMIT 1'
    );
    defaultProfileId = nextRes.rows[0]?.id || null;
    await pgSetDefaultId(defaultProfileId);
  }

  return { deleted: true, defaultProfileId };
}

async function pgCreatePost(profileId, body) {
  const profRes = await pool.query('SELECT id FROM profiles WHERE id = $1 LIMIT 1', [profileId]);
  if (profRes.rows.length === 0) {
    throw httpError(404, 'Profile not found.');
  }

  const text = String(body.text || '').trim();
  const image = String(body.image || '').trim();
  if (!text && !image) {
    throw httpError(400, 'Post text or image is required.');
  }

  const post = normalizePost({
    id: crypto.randomUUID(),
    text,
    image,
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
        (id, profile_id, text, image, time, replies, reposts, likes, views, pinned, position)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        post.id, profileId, post.text, post.image, post.time,
        post.replies, post.reposts, post.likes, post.views,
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
  if (!text && !image) {
    throw httpError(400, 'Post text or image is required.');
  }

  const pinned = body.pinned !== undefined ? Boolean(body.pinned) : existing.pinned;
  const updated = normalizePost({
    ...existing,
    text,
    image,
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
        text = $3, image = $4, time = $5, replies = $6,
        reposts = $7, likes = $8, views = $9, pinned = $10
       WHERE id = $1 AND profile_id = $2`,
      [
        postId, profileId, updated.text, updated.image, updated.time,
        updated.replies, updated.reposts, updated.likes, updated.views,
        updated.pinned,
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

// ============================================================================
// Local JSON File Fallback (when DATABASE_URL is not set)
// ============================================================================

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
    let defaultProfileId = parsed.defaultProfileId || (profiles[0] ? profiles[0].id : null);
    if (defaultProfileId && !profiles.some((p) => p.id === defaultProfileId)) {
      defaultProfileId = profiles[0] ? profiles[0].id : null;
    }
    return { defaultProfileId, profiles };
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

function jsonFindProfile(data, identifier) {
  if (!identifier || identifier === 'default') {
    return (
      data.profiles.find((p) => p.id === data.defaultProfileId) ||
      data.profiles[0] ||
      null
    );
  }
  const clean = String(identifier).trim().replace(/^@+/, '').toLowerCase();
  return (
    data.profiles.find(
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
  async getAllData() {
    return jsonRead();
  },
  async getProfile(identifier) {
    const data = jsonRead();
    const profile = jsonFindProfile(data, identifier);
    if (!profile) return null;
    return { profile, isDefault: profile.id === data.defaultProfileId };
  },
  async createProfile(body) {
    const name = String(body.name || '').trim();
    const handle = sanitizeHandle(body.username || body.handle);
    if (!name || !handle) {
      throw httpError(400, 'Display name and valid username are required.');
    }
    const data = jsonRead();
    if (data.profiles.some((p) => p.handle.toLowerCase() === handle.toLowerCase())) {
      throw httpError(409, `Username @${handle} already exists.`);
    }
    const profile = normalizeProfile({
      id: handle.toLowerCase(),
      name,
      handle,
      username: '@' + handle,
      avatar: body.avatar || '',
      cover: body.cover || '',
      bio: body.bio || '',
      location: body.location || '',
      website: body.website || '',
      joined:
        body.joined ||
        new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
      following: body.following ?? '0',
      followers: body.followers ?? '0',
      verified: Boolean(body.verified),
      badgeColor: body.badgeColor || 'blue',
      posts: [],
    });
    if (data.profiles.some((p) => p.id.toLowerCase() === profile.id.toLowerCase())) {
      profile.id = crypto.randomUUID();
    }
    data.profiles.unshift(profile);
    if (body.isDefault || !data.defaultProfileId) {
      data.defaultProfileId = profile.id;
    }
    jsonWrite(data);
    return { profile, defaultProfileId: data.defaultProfileId };
  },
  async updateProfile(id, body) {
    const data = jsonRead();
    const index = data.profiles.findIndex((p) => p.id === id);
    if (index === -1) throw httpError(404, 'Profile not found.');
    const existing = data.profiles[index];
    const name = body.name !== undefined ? String(body.name).trim() : existing.name;
    const handle =
      body.username !== undefined || body.handle !== undefined
        ? sanitizeHandle(body.username ?? body.handle)
        : existing.handle;
    if (!name || !handle) {
      throw httpError(400, 'Display name and valid username are required.');
    }
    if (
      data.profiles.some((p, i) => i !== index && p.handle.toLowerCase() === handle.toLowerCase())
    ) {
      throw httpError(409, `Username @${handle} is already taken.`);
    }
    const updated = normalizeProfile({
      ...existing,
      name,
      handle,
      username: '@' + handle,
      avatar: body.avatar !== undefined ? body.avatar : existing.avatar,
      cover: body.cover !== undefined ? body.cover : existing.cover,
      bio: body.bio !== undefined ? body.bio : existing.bio,
      location: body.location !== undefined ? body.location : existing.location,
      website: body.website !== undefined ? body.website : existing.website,
      joined: body.joined !== undefined ? body.joined : existing.joined,
      following: body.following !== undefined ? body.following : existing.following,
      followers: body.followers !== undefined ? body.followers : existing.followers,
      verified: body.verified !== undefined ? Boolean(body.verified) : existing.verified,
      badgeColor: body.badgeColor !== undefined ? body.badgeColor : existing.badgeColor,
      posts: existing.posts,
    });
    data.profiles[index] = updated;
    if (body.isDefault) data.defaultProfileId = updated.id;
    jsonWrite(data);
    return { profile: updated, defaultProfileId: data.defaultProfileId };
  },
  async setDefaultProfile(id) {
    const data = jsonRead();
    if (!data.profiles.some((p) => p.id === id)) throw httpError(404, 'Profile not found.');
    data.defaultProfileId = id;
    jsonWrite(data);
    return { defaultProfileId: id };
  },
  async deleteProfile(id) {
    const data = jsonRead();
    const index = data.profiles.findIndex((p) => p.id === id);
    if (index === -1) throw httpError(404, 'Profile not found.');
    data.profiles.splice(index, 1);
    if (data.defaultProfileId === id) {
      data.defaultProfileId = data.profiles[0] ? data.profiles[0].id : null;
    }
    jsonWrite(data);
    return { deleted: true, defaultProfileId: data.defaultProfileId };
  },
  async createPost(profileId, body) {
    const data = jsonRead();
    const profile = data.profiles.find((p) => p.id === profileId);
    if (!profile) throw httpError(404, 'Profile not found.');
    const text = String(body.text || '').trim();
    const image = String(body.image || '').trim();
    if (!text && !image) throw httpError(400, 'Post text or image is required.');
    const post = normalizePost({
      id: crypto.randomUUID(),
      text,
      image,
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
    if (!text && !image) throw httpError(400, 'Post text or image is required.');
    const pinned = body.pinned !== undefined ? Boolean(body.pinned) : existing.pinned;
    if (pinned) profile.posts.forEach((p) => (p.pinned = false));
    const updated = normalizePost({
      ...existing,
      text,
      image,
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
};

const store = USE_POSTGRES ? pgStore : jsonStore;

module.exports = {
  ...store,
  storageType: USE_POSTGRES ? 'postgres' : 'json',
};
