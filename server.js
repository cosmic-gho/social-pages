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

// Disable caching for API responses & protect write endpoints when ADMIN_PASSWORD is set
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
    return requireAdminAuth(req, res, next);
  }
  next();
});

// File upload configuration (optional; external image URLs recommended on Render Free tier)
const ALLOWED_MIME = new Map([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
  ['image/gif', '.gif'],
]);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = ALLOWED_MIME.get(file.mimetype) || '.png';
    cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_MIME.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Only JPG, PNG, WEBP, and GIF images are allowed.'));
    }
  },
});

app.post('/api/upload', (req, res) => {
  upload.single('file')(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: err.message || 'Upload failed.' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'No image file provided.' });
    }
    return res.status(201).json({
      url: `/uploads/${req.file.filename}`,
      filename: req.file.filename,
    });
  });
});

// --- Profiles API ---

app.get(['/api/profiles', '/api/data'], asyncHandler(async (_req, res) => {
  const data = await db.getAllData();
  res.json(data);
}));

app.get('/api/profiles/:identifier', asyncHandler(async (req, res) => {
  const result = await db.getProfile(req.params.identifier);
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

// --- Frontend Page Routes ---

app.get(['/', '/x2.html'], (_req, res) => {
  res.sendFile(path.join(ROOT_DIR, 'x2.html'));
});

app.get(['/admin', '/admin/', '/admin.html'], requireAdminAuth, (_req, res) => {
  res.sendFile(path.join(ROOT_DIR, 'admin.html'));
});

app.get(['/@:username', '/u/:username'], (_req, res) => {
  res.sendFile(path.join(ROOT_DIR, 'x2.html'));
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
    console.log(`X Profile Studio running at http://${HOST}:${PORT}`);
    console.log(`  Profile view: http://localhost:${PORT}/x2.html`);
    console.log(`  Admin panel : http://localhost:${PORT}/admin`);
    console.log(`  Storage     : ${db.storageType === 'postgres' ? 'Neon PostgreSQL (DATABASE_URL)' : 'Local JSON (profiles.json)'}`);
    console.log(`  Admin auth  : ${ADMIN_PASSWORD ? 'ENABLED' : 'disabled (set ADMIN_PASSWORD to enable)'}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
