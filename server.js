/**
 * 🌊 The Great Lake Bot - Main Server
 * Production-grade Express server with full governance enforcement (Rules 1–27).
 */
const express = require('express');
const path = require('path');
const helmet = require('helmet');
const cors = require('cors');
const morgan = require('morgan');
const config = require('./config');
const { chatModel } = require('./config/models');
const { authenticate } = require('./middleware/auth');
const { globalLimiter } = require('./middleware/rateLimiter');
const { safetyFilter } = require('./middleware/governanceEnforcement');
const { errorHandler } = require('./middleware/errorHandler');

// Route imports
const onboardingRoutes = require('./routes/onboarding');
const templateRoutes = require('./routes/template');
const engineRoutes = require('./routes/engine');
const characterRoutes = require('./routes/characters');
const nicknameRoutes = require('./routes/nicknames');
const groupRoutes = require('./routes/groups');
const updateRoutes = require('./routes/updates');
const chatRoutes = require('./routes/chat');
const crewRoutes = require('./routes/crew');
const emailRoutes = require('./routes/email');
const shareRoutes = require('./routes/share'); // ✅ NEW
const audioRoutes = require('./routes/audio');
const { createAccountRouter } = require('./routes/account');
const { createConfluenceRouter } = require('./routes/confluence');
const { createSynthesis } = require('./confluence/synthesis');
const { createLiveVoiceRouter } = require('./routes/live-voice');
const { createActionCenterRouter } = require('./action-center/router');
const { createVisualRouter } = require('./routes/visual');

const app = express();
app.set('trust proxy', 1);

// ============================================
// SECURITY MIDDLEWARE
// ============================================
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        scriptSrcAttr: ["'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "blob:"],
        connectSrc: ["'self'"],
        fontSrc: ["'self'", "data:"],
        objectSrc: ["'none'"],
        mediaSrc: ["'self'", "blob:"],
        frameSrc: ["'none'"],
      },
    },
  })
);

app.use(
  cors({
    origin:
      config.nodeEnv === 'production'
        ? ['https://the-great-lake-bot.onrender.com']
        : '*',
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);

morgan.token('url', req => req.originalUrl.split('?')[0]);
morgan.token('referrer', req => (req.get('referer') || '').split('?')[0]);
app.use(morgan(config.nodeEnv === 'production' ? 'combined' : 'dev'));

// ============================================
// BODY PARSERS
// ============================================
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// ============================================
// RATE LIMITER
// ============================================
app.use(globalLimiter);

// ============================================
// PUBLIC ROUTES (no auth required)
// ============================================

// ✅ Serve static files FIRST
// Legacy share links must never run the account app's startup.
app.get('/', (req, res, next) => {
  if (typeof req.query.share === 'string') {
    return res.redirect(303, '/shared.html?id=' + encodeURIComponent(req.query.share));
  }
  next();
});
app.get('/vendor/jszip.min.js', (_req, res) => {
  res.sendFile(require.resolve('jszip/dist/jszip.min.js'));
});
app.use(express.static(path.join(__dirname, 'public')));
const pdfReaderDir = path.dirname(require.resolve('pdfjs-dist/package.json'));
app.use('/pdf-reader', express.static(path.join(pdfReaderDir, 'legacy', 'build')));
app.use('/pdf-reader/cmaps', express.static(path.join(pdfReaderDir, 'cmaps')));
app.use('/pdf-reader/standard_fonts', express.static(path.join(pdfReaderDir, 'standard_fonts')));
app.get('/pdf-writer.js', (_req, res) => {
  res.sendFile(require.resolve('jspdf/dist/jspdf.umd.min.js'));
});

// ✅ Safeguard for .js files (prevents HTML fallback)
app.get('/*.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', req.path));
});

// Prevent favicon 401
app.get('/favicon.ico', (req, res) => res.status(204).end());

// Public chat endpoint
app.use('/chat', chatRoutes);

// Public crew endpoint
app.use('/crew', crewRoutes);

const account = createAccountRouter();
app.use('/account', account);

// The webhook can submit mail. Reading queued mail requires a verified account.
app.get(['/email/sessions', '/api/email/sessions'], account.useSession);
app.use('/email', emailRoutes);
app.use('/api/email', emailRoutes);

// ✅ Shared sessions - PUBLIC - anyone with link can view
app.use('/share', shareRoutes);
app.use('/audio', audioRoutes);
const confluence = createConfluenceRouter({ authenticate: account.useSession, synthesize: createSynthesis() });
app.use(confluence);
app.use('/live-voice', createLiveVoiceRouter({ authenticate: account.useSession }));
app.use('/action-center', createActionCenterRouter({ authenticate: account.useSession }));
app.use('/visual', createVisualRouter({ authenticate: account.useSession }));

// Health check - includes OpenAI model info
app.get('/health', (req, res) => {
  res.status(200).json({
    name: config.appName,
    status: 'healthy',
    version: '1.3.0',
    ...(process.env.RENDER_GIT_COMMIT ? { commit: process.env.RENDER_GIT_COMMIT } : {}),
    timestamp: new Date().toISOString(),
    governance: 'Rules 1–27 active',
    lake: 'Still waters — ready to reflect',
    model: chatModel
  });
});

// Status check
app.get('/status', (req, res) => {
  res.status(200).json({ ok: true });
});

// Dev token generator
if (config.nodeEnv !== 'production') {
  const jwt = require('jsonwebtoken');
  app.post('/dev/token', (req, res) => {
    const sub = (req.body && req.body.sub) || 'dev-user-001';
    const email =
      (req.body && req.body.email) ||
      'ronnie@thegreatlakebot.example';
    const token = jwt.sign(
      { sub, email, roles: ['user'] },
      config.jwt.secret,
      {
        issuer: config.jwt.issuer,
        audience: config.jwt.audience,
        expiresIn: config.jwt.expiry,
      }
    );
    res.json({
      message: `Welcome to ${config.appName}. Here is your dev token.`,
      token,
      expiresIn: config.jwt.expiry,
    });
  });
}

// ✅ Serve frontend root AFTER static middleware
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ============================================
// AUTHENTICATED ROUTES (auth required)
// ============================================
app.use(authenticate);
app.use(safetyFilter);
app.use('/onboarding', onboardingRoutes);
app.use('/template', templateRoutes);
app.use('/engine', engineRoutes);
app.use('/characters', characterRoutes);
app.use('/nicknames', nicknameRoutes);
app.use('/groups', groupRoutes);
app.use('/updates', updateRoutes);

// ============================================
// 404 HANDLER
// ============================================
app.use((req, res) => {
  res.status(404).json({
    error: 'Endpoint not found',
    details: `${req.method} ${req.path} is not a valid The Great Lake Bot endpoint.`,
  });
});

// ============================================
// ERROR HANDLING
// ============================================
app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large' && req.method === 'POST' && /^\/share\/?$/i.test(req.path)) {
    return res.status(413).set('Cache-Control', 'no-store').json({
      error: 'This Tide is too large for one link. Save the PDF or share selected excerpts.'
    });
  }
  next(err);
});
app.use(errorHandler);

// ============================================
// START SERVER
// ============================================
app.listen(config.port, () => {
  confluence.startSourceJobWorker();
  console.log('');
  console.log('========================================================');
  console.log('  🌊 The Great Lake Bot  v1.3.0');
  console.log('========================================================');
  console.log('  Environment : ' + config.nodeEnv);
  console.log('  Port        : ' + config.port);
  console.log('  Governance  : Rules 1–27 ACTIVE');
  console.log('  Model       : ' + chatModel);
  console.log('  Status      : Still waters — ready to reflect');
  console.log('========================================================');
  console.log('');
});

// Keep alive — prevent Render from sleeping
setInterval(() => {
  fetch('https://the-great-lake-bot.onrender.com/health')
    .catch(() => {});
}, 14 * 60 * 1000); // ✅ fixed *

module.exports = app;
