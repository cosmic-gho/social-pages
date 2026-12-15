require('dotenv').config();

const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const db = require('./db');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const ROOT_DIR = __dirname;
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : ROOT_DIR;
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';

if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

// Wrap async route handlers so errors reach Express error middleware
const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

// Optional HTTP Basic Auth for production (enabled when ADMIN_PASSWORD env var is set)
function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function requireAdminAuth(req, res, next) {
  if (!ADMIN_PASSWORD) return next();
  const header = req.headers.authorization || '';
  if (header.startsWith('Basic ')) {
    const decoded = Buffer.from(header.slice(6), 'base64').toString('utf-8');
    const sep = decoded.indexOf(':');
    if (sep !== -1) {
      const user = decoded.slice(0, sep);
      const pass = decoded.slice(sep + 1);
      if (safeEqual(user, ADMIN_USER) && safeEqual(pass, ADMIN_PASSWORD)) {
        return next();
      }
    }
  }
  res.setHeader('WWW-Authenticate', 'Basic realm="X Profile Studio Admin"');
  return res.status(401).send('Authentication required.');
}

// Middleware
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));
app.use('/uploads', express.static(UPLOADS_DIR));

// Health check for Render (also checks Neon DB connection)
app.get('/healthz', asyncHandler(async (_req, res) => {
  const health = await db.healthCheck();
  res.json(health);
}));

// Disable caching for API responses & protect admin/write endpoints when ADMIN_PASSWORD is set
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.path.startsWith('/chat/')) {
    return next();
  }
  if (req.path.startsWith('/admin/')) {
    return requireAdminAuth(req, res, next);
  }
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
    return requireAdminAuth(req, res, next);
  }
  next();
});

// File upload configuration (Cloudinary when env vars are set, local uploads/ fallback)
const CLOUDINARY_CLOUD_NAME = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
const CLOUDINARY_API_KEY = (process.env.CLOUDINARY_API_KEY || '').trim();
const CLOUDINARY_API_SECRET = (process.env.CLOUDINARY_API_SECRET || '').trim();
const CLOUDINARY_FOLDER = (process.env.CLOUDINARY_FOLDER || 'social-studio').trim();
const USE_CLOUDINARY = Boolean(CLOUDINARY_CLOUD_NAME && CLOUDINARY_API_KEY && CLOUDINARY_API_SECRET);

const ALLOWED_MEDIA_MIME = new Map([
  ['image/jpeg', '.jpg'],
  ['image/jpg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
  ['image/gif', '.gif'],
  ['audio/webm', '.webm'],
  ['audio/mp4', '.m4a'],
  ['audio/x-m4a', '.m4a'],
  ['audio/mpeg', '.mp3'],
  ['audio/ogg', '.ogg'],
  ['audio/wav', '.wav'],
  ['audio/aac', '.aac'],
  ['video/webm', '.webm'],
]);

function baseMime(mimetype) {
  return String(mimetype || '').split(';')[0].trim().toLowerCase();
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const mime = baseMime(file.mimetype);
    if (ALLOWED_MEDIA_MIME.has(mime)) {
      cb(null, true);
    } else {
      cb(new Error('Only image (JPG, PNG, WEBP, GIF) and audio (WEBM, M4A, MP3, OGG, WAV) files are allowed.'));
    }
  },
});

async function uploadToCloudinary(file, subfolder) {
  const mime = baseMime(file.mimetype) || 'application/octet-stream';
  const ext = ALLOWED_MEDIA_MIME.get(mime) || '.bin';
  const folder = subfolder ? `${CLOUDINARY_FOLDER}/${subfolder}` : CLOUDINARY_FOLDER;
  const timestamp = Math.floor(Date.now() / 1000);
  const signString = `folder=${folder}&timestamp=${timestamp}${CLOUDINARY_API_SECRET}`;
  const signature = crypto.createHash('sha1').update(signString).digest('hex');

  const form = new FormData();
  const filename = `upload-${Date.now()}${ext}`;
  form.append('file', new Blob([file.buffer], { type: mime }), filename);
  form.append('api_key', CLOUDINARY_API_KEY);
  form.append('timestamp', String(timestamp));
  form.append('folder', folder);
  form.append('signature', signature);

  const res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(CLOUDINARY_CLOUD_NAME)}/auto/upload`, {
    method: 'POST',
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.secure_url) {
    throw new Error(data.error?.message || 'Cloudinary upload failed.');
  }
  return {
    url: data.secure_url,
    provider: 'cloudinary',
    kind: mime.startsWith('image/') ? 'image' : 'audio',
  };
}

async function persistUploadedFile(file, subfolder = '') {
  if (USE_CLOUDINARY) {
    return uploadToCloudinary(file, subfolder);
  }
  const mime = baseMime(file.mimetype);
  const ext = ALLOWED_MEDIA_MIME.get(mime) || '.bin';
  const filename = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
  fs.writeFileSync(path.join(UPLOADS_DIR, filename), file.buffer);
  return {
    url: `/uploads/${filename}`,
    filename,
    provider: 'local',
    kind: mime.startsWith('image/') ? 'image' : 'audio',
  };
}

function makeUploadHandler(subfolder) {
  return (req, res, next) => {
    upload.single('file')(req, res, async (err) => {
      if (err) {
        return res.status(400).json({ error: err.message || 'Upload failed.' });
      }
      if (!req.file) {
        return res.status(400).json({ error: 'No file provided.' });
      }
      try {
        const result = await persistUploadedFile(req.file, subfolder);
        return res.status(201).json(result);
      } catch (uploadErr) {
        return next(uploadErr);
      }
    });
  };
}

app.post('/api/upload', makeUploadHandler('admin'));
app.post('/api/chat/upload', makeUploadHandler('chat'));

// --- Profiles API ---

app.get(['/api/profiles', '/api/data'], asyncHandler(async (req, res) => {
  const platform = req.query.platform ? String(req.query.platform) : null;
  const data = await db.getAllData(platform);
  res.json(data);
}));

app.get('/api/profiles/:identifier', asyncHandler(async (req, res) => {
  const platform = req.query.platform ? String(req.query.platform) : 'x';
  const result = await db.getProfile(req.params.identifier, platform);
  if (!result) {
    return res.status(404).json({ error: 'Profile not found.' });
  }
  res.json(result);
}));

app.post('/api/profiles', asyncHandler(async (req, res) => {
  const result = await db.createProfile(req.body || {});
  res.status(201).json(result);
}));

app.put('/api/profiles/:id', asyncHandler(async (req, res) => {
  const result = await db.updateProfile(req.params.id, req.body || {});
  res.json(result);
}));

app.post('/api/profiles/:id/default', asyncHandler(async (req, res) => {
  const result = await db.setDefaultProfile(req.params.id);
  res.json(result);
}));

app.delete('/api/profiles/:id', asyncHandler(async (req, res) => {
  const result = await db.deleteProfile(req.params.id);
  res.json(result);
}));

// --- Posts API ---

app.post('/api/profiles/:id/posts', asyncHandler(async (req, res) => {
  const result = await db.createPost(req.params.id, req.body || {});
  res.status(201).json(result);
}));

app.put('/api/profiles/:id/posts/:postId', asyncHandler(async (req, res) => {
  const result = await db.updatePost(req.params.id, req.params.postId, req.body || {});
  res.json(result);
}));

app.post('/api/profiles/:id/posts/reorder', asyncHandler(async (req, res) => {
  const result = await db.reorderPosts(req.params.id, req.body?.postIds);
  res.json(result);
}));

app.delete('/api/profiles/:id/posts/:postId', asyncHandler(async (req, res) => {
  const result = await db.deletePost(req.params.id, req.params.postId);
  res.json(result);
}));

// --- Stories API (Instagram) ---

app.post('/api/profiles/:id/stories', asyncHandler(async (req, res) => {
  const result = await db.createStory(req.params.id, req.body || {});
  res.status(201).json(result);
}));

app.put('/api/profiles/:id/stories/:storyId', asyncHandler(async (req, res) => {
  const result = await db.updateStory(req.params.id, req.params.storyId, req.body || {});
  res.json(result);
}));

app.post('/api/profiles/:id/stories/reorder', asyncHandler(async (req, res) => {
  const result = await db.reorderStories(req.params.id, req.body?.storyIds);
  res.json(result);
}));

app.delete('/api/profiles/:id/stories/:storyId', asyncHandler(async (req, res) => {
  const result = await db.deleteStory(req.params.id, req.params.storyId);
  res.json(result);
}));

// --- Highlights API (Instagram) ---

app.post('/api/profiles/:id/highlights', asyncHandler(async (req, res) => {
  const result = await db.createHighlight(req.params.id, req.body || {});
  res.status(201).json(result);
}));

app.put('/api/profiles/:id/highlights/:highlightId', asyncHandler(async (req, res) => {
  const result = await db.updateHighlight(req.params.id, req.params.highlightId, req.body || {});
  res.json(result);
}));

app.post('/api/profiles/:id/highlights/reorder', asyncHandler(async (req, res) => {
  const result = await db.reorderHighlights(req.params.id, req.body?.highlightIds);
  res.json(result);
}));

app.delete('/api/profiles/:id/highlights/:highlightId', asyncHandler(async (req, res) => {
  const result = await db.deleteHighlight(req.params.id, req.params.highlightId);
  res.json(result);
}));

app.post('/api/profiles/:id/highlights/:highlightId/slides', asyncHandler(async (req, res) => {
  const result = await db.createHighlightSlide(req.params.id, req.params.highlightId, req.body || {});
  res.status(201).json(result);
}));

app.put('/api/profiles/:id/highlights/:highlightId/slides/:slideId', asyncHandler(async (req, res) => {
  const result = await db.updateHighlightSlide(req.params.id, req.params.highlightId, req.params.slideId, req.body || {});
  res.json(result);
}));

app.post('/api/profiles/:id/highlights/:highlightId/slides/reorder', asyncHandler(async (req, res) => {
  const result = await db.reorderHighlightSlides(req.params.id, req.params.highlightId, req.body?.slideIds);
  res.json(result);
}));

app.delete('/api/profiles/:id/highlights/:highlightId/slides/:slideId', asyncHandler(async (req, res) => {
  const result = await db.deleteHighlightSlide(req.params.id, req.params.highlightId, req.params.slideId);
  res.json(result);
}));

// --- Instagram Public Post/Reel Auto-Fill + Non-Expiring Image Proxy ---

const IG_MEDIA_CACHE = new Map();
const IG_MEDIA_TTL_MS = 30 * 60 * 1000;
const IG_MEDIA_MAX = 150;

function decodeHtml(str) {
  return String(str || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\\u0026/g, '&');
}

function formatCompactCount(raw) {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  if (/[KMB]$/i.test(clean)) return clean.toUpperCase();
  const num = Number(clean.replace(/,/g, ''));
  if (!Number.isFinite(num)) return clean;
  if (num >= 1_000_000) return (num / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
  if (num >= 10_000) return (num / 1_000).toFixed(1).replace(/\.0$/, '') + 'K';
  return num.toLocaleString('en-US');
}

function parseInstagramPostUrl(rawUrl) {
  const clean = String(rawUrl || '').trim();
  const m = clean.match(/instagram\.com\/(?:[^/]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]{3,40})/i);
  if (!m) return null;
  const rawType = m[1].toLowerCase();
  const type = rawType === 'reels' ? 'reel' : rawType;
  const shortcode = m[2];
  return {
    type,
    shortcode,
    canonicalUrl: `https://www.instagram.com/${type}/${shortcode}/`,
  };
}

async function fetchIgEmbedDetails(type, shortcode) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  let html = '';
  try {
    const res = await fetch(`https://www.instagram.com/${type}/${shortcode}/embed/captioned/`, {
      headers: { 'Accept-Language': 'en-US,en;q=0.9' },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    html = await res.text();
  } finally {
    clearTimeout(timer);
  }

  const imgMatch =
    html.match(/<img[^>]*class="[^"]*EmbeddedMediaImage[^"]*"[^>]*src="([^"]+)"/i) ||
    html.match(/<img[^>]*src="([^"]+)"[^>]*class="[^"]*EmbeddedMediaImage[^"]*"/i) ||
    html.match(/<meta[^>]*property="og:image"[^>]*content="([^"]+)"/i);
  const rawImageUrl = imgMatch && imgMatch[1] ? decodeHtml(imgMatch[1]) : '';

  let caption = '';
  const capMatch = html.match(/<div class="Caption"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/i) ||
    html.match(/<div class="Caption"[^>]*>([\s\S]*?)<div class="Footer"/i) ||
    html.match(/<div class="Caption"[^>]*>([\s\S]*?)<\/div>/i);
  if (capMatch && capMatch[1]) {
    caption = decodeHtml(
      capMatch[1]
        .replace(/<a[^>]*class="CaptionUsername"[^>]*>[\s\S]*?<\/a>/i, '')
        .replace(/<div class="CaptionComments"[\s\S]*$/i, '')
        .replace(/<a[^>]*>View all [\s\S]*?<\/a>/gi, '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n[ \t]+/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .replace(/[ \t]{2,}/g, ' ')
        .trim()
    ).slice(0, 2000);
  }

  let likes = '';
  const likesMatch =
    html.match(/class="SocialProof"[^>]*>[\s\S]*?([\d.,]+[KMB]?)\s+likes?/i) ||
    html.match(/([\d.,]+[KMB]?)\s+likes/i);
  if (likesMatch && likesMatch[1]) {
    likes = formatCompactCount(likesMatch[1]);
  }

  let comments = '';
  const commMatch = html.match(/View all\s+([\d.,]+[KMB]?)\s+comments?/i);
  if (commMatch && commMatch[1]) {
    comments = formatCompactCount(commMatch[1]);
  }

  let postType = type === 'reel' || type === 'tv' ? 'reel' : 'post';
  if (postType === 'post' && (/"isSidecar"\s*:\s*true/i.test(html) || /class="[^"]*RightChevron/i.test(html))) {
    postType = 'carousel';
  }

  return { rawImageUrl, caption, likes, comments, postType };
}

// Admin-only Auto-Fill endpoint for public Instagram Post/Reel URLs
app.post('/api/ig-autofill', asyncHandler(async (req, res) => {
  const parsed = parseInstagramPostUrl(req.body?.url);
  if (!parsed) {
    return res.status(400).json({
      error: 'Enter a public Instagram Post or Reel URL (e.g. instagram.com/p/... or instagram.com/reel/...).',
    });
  }

  const details = await fetchIgEmbedDetails(parsed.type, parsed.shortcode);
  if (!details) {
    return res.status(404).json({ error: 'Could not fetch this Instagram post. Make sure the account is public.' });
  }

  const proxyImage = details.rawImageUrl
    ? `/api/ig-media/${parsed.type}/${parsed.shortcode}`
    : '';

  res.json({
    image: proxyImage,
    imageFound: Boolean(details.rawImageUrl),
    caption: details.caption,
    likes: details.likes,
    comments: details.comments,
    postType: details.postType,
    shortcode: parsed.shortcode,
    canonicalUrl: parsed.canonicalUrl,
  });
}));

// Public cached image proxy so imported Instagram photos never expire
app.get('/api/ig-media/:type/:shortcode', asyncHandler(async (req, res) => {
  const type = String(req.params.type || '').toLowerCase();
  const shortcode = String(req.params.shortcode || '');
  if (!['p', 'reel', 'tv'].includes(type) || !/^[A-Za-z0-9_-]{3,40}$/.test(shortcode)) {
    return res.status(400).send('Invalid media path');
  }

  const cacheKey = `${type}/${shortcode}`;
  const cached = IG_MEDIA_CACHE.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    res.setHeader('Content-Type', cached.contentType);
    res.setHeader('Cache-Control', 'public, max-age=1800');
    return res.send(cached.buffer);
  }

  const details = await fetchIgEmbedDetails(type, shortcode);
  if (!details || !details.rawImageUrl) {
    return res.status(404).send('Image unavailable');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  let imgRes;
  try {
    imgRes = await fetch(details.rawImageUrl, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }

  if (!imgRes.ok) return res.status(404).send('Image fetch failed');
  const contentType = imgRes.headers.get('content-type') || 'image/jpeg';
  if (!contentType.toLowerCase().startsWith('image/')) return res.status(404).send('Not an image');

  const buffer = Buffer.from(await imgRes.arrayBuffer());
  if (IG_MEDIA_CACHE.size >= IG_MEDIA_MAX) {
    IG_MEDIA_CACHE.delete(IG_MEDIA_CACHE.keys().next().value);
  }
  IG_MEDIA_CACHE.set(cacheKey, {
    buffer,
    contentType,
    expiresAt: Date.now() + IG_MEDIA_TTL_MS,
  });

  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'public, max-age=1800');
  return res.send(buffer);
}));

// --- Public Visitor Chat API ---

app.post('/api/chat/session', asyncHandler(async (req, res) => {
  const body = req.body || {};
  const result = await db.getOrCreateConversation({
    profileId: body.profileId,
    identifier: body.identifier || body.username,
    platform: body.platform || 'x',
    visitorId: body.visitorId,
    visitorName: body.visitorName,
  });
  res.json(result);
}));

app.get('/api/chat/session/:conversationId', asyncHandler(async (req, res) => {
  const visitorId = req.query.visitorId ? String(req.query.visitorId) : '';
  const result = await db.getVisitorConversation(req.params.conversationId, visitorId);
  res.json(result);
}));

app.post('/api/chat/session/:conversationId/messages', asyncHandler(async (req, res) => {
  const body = req.body || {};
  const result = await db.sendVisitorMessage(req.params.conversationId, body.visitorId, body);
  res.status(201).json(result);
}));

app.post('/api/chat/session/:conversationId/messages/:messageId/reaction', asyncHandler(async (req, res) => {
  const body = req.body || {};
  const result = await db.toggleVisitorReaction(
    req.params.conversationId,
    body.visitorId,
    req.params.messageId,
    body.emoji
  );
  res.json(result);
}));

// --- Admin Inbox & Reply API ---

app.get('/api/admin/conversations', asyncHandler(async (req, res) => {
  const profileId = req.query.profileId ? String(req.query.profileId) : null;
  const result = await db.listConversations(profileId);
  res.json(result);
}));

app.get('/api/admin/conversations/:conversationId', asyncHandler(async (req, res) => {
  const result = await db.getAdminConversation(req.params.conversationId);
  res.json(result);
}));

app.post('/api/admin/conversations/:conversationId/messages', asyncHandler(async (req, res) => {
  const result = await db.sendAdminMessage(req.params.conversationId, req.body || {});
  res.status(201).json(result);
}));

app.post('/api/admin/conversations/:conversationId/messages/:messageId/reaction', asyncHandler(async (req, res) => {
  const body = req.body || {};
  const result = await db.toggleAdminReaction(
    req.params.conversationId,
    req.params.messageId,
    body.emoji,
    body.actor || 'profile'
  );
  res.json(result);
}));

app.delete('/api/admin/conversations/:conversationId', asyncHandler(async (req, res) => {
  const result = await db.deleteConversation(req.params.conversationId);
  res.json(result);
}));

app.delete('/api/admin/messages/:messageId', asyncHandler(async (req, res) => {
  const result = await db.deleteMessage(req.params.messageId);
  res.json(result);
}));

// --- Frontend Page Routes ---

app.get(['/chat', '/chat.html', '/messages/:platform/:username', '/x/@:username/chat', '/ig/@:username/chat', '/tt/@:username/chat'], (_req, res) => {
  res.sendFile(path.join(ROOT_DIR, 'chat.html'));
});

app.get(['/', '/x2.html', '/x', '/@:username', '/u/:username', '/x/@:username', '/x/:username'], (_req, res) => {
  res.sendFile(path.join(ROOT_DIR, 'x2.html'));
});

app.get(['/instagram', '/instagram.html', '/ig', '/ig/@:username', '/ig/:username', '/instagram/@:username', '/instagram/:username'], (_req, res) => {
  res.sendFile(path.join(ROOT_DIR, 'instagram.html'));
});

app.get(['/tiktok', '/tiktok.html', '/tt', '/tt/@:username', '/tt/:username', '/tiktok/@:username', '/tiktok/:username'], (_req, res) => {
  res.sendFile(path.join(ROOT_DIR, 'tiktok.html'));
});

app.get(['/admin', '/admin/', '/admin.html'], requireAdminAuth, (_req, res) => {
  res.sendFile(path.join(ROOT_DIR, 'admin.html'));
});

// Error handler
app.use((err, _req, res, _next) => {
  if (err && err.status) {
    return res.status(err.status).json({ error: err.message });
  }
  console.error('Server error:', err);
  res.status(500).json({ error: 'Internal server error.' });
});

async function start() {
  await db.init();
  app.listen(PORT, HOST, () => {
    console.log(`Social Profile Studio running at http://${HOST}:${PORT}`);
    console.log(`  X profile         : http://localhost:${PORT}/x2.html`);
    console.log(`  Instagram profile : http://localhost:${PORT}/instagram`);
    console.log(`  TikTok profile    : http://localhost:${PORT}/tiktok`);
    console.log(`  Admin panel       : http://localhost:${PORT}/admin`);
    console.log(`  Storage           : ${db.storageType === 'postgres' ? 'Neon PostgreSQL (DATABASE_URL)' : 'Local JSON (profiles.json)'}`);
    console.log(`  Media uploads     : ${USE_CLOUDINARY ? `Cloudinary (${CLOUDINARY_CLOUD_NAME})` : 'Local uploads/ (set CLOUDINARY_* for Render)'}`);
    console.log(`  Admin auth        : ${ADMIN_PASSWORD ? 'ENABLED' : 'disabled (set ADMIN_PASSWORD to enable)'}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
