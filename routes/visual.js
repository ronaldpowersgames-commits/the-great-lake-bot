const express = require('express');
const multer = require('multer');
const { rateLimit } = require('express-rate-limit');
const { randomUUID } = require('node:crypto');

const imageLimit = 10 * 1024 * 1024;
const sizes = new Set(['1024x1024', '1536x1024', '1024x1536']);
const accountPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
function detectImage(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 12) return null;
  if (bytes.subarray(0, 8).equals(png)) return 'image/png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

function createVisualRouter({ authenticate, env = process.env, fetchImpl = fetch } = {}) {
  const router = express.Router();
  const origin = env.APP_ORIGIN || (env.NODE_ENV !== 'production' ? 'http://localhost:' + (env.PORT || '3000') : '');
  const model = env.LAKE_IMAGE_MODEL || 'gpt-image-2.6-flare';
  const configured = Boolean(origin && env.OPENAI_API_KEY && env.LAKE_VISUAL_AI_ENABLED !== '0');
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { files: 1, fileSize: imageLimit, fields: 3, fieldSize: 5000, parts: 4 }
  }).single('image');

  router.use((_req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    next();
  });
  router.get('/config', authenticate, (req, res) => res.json({
    schemaVersion: 1,
    chart: 'available',
    image: configured ? req.lakeAccount ? 'available' : 'authorization_required' : 'setup_required',
    owner: req.lakeAccount?.id || null
  }));
  router.post('/image', (req, res, next) => {
    if (!configured) return res.status(503).json({ error: 'Image generation is unavailable on this Lake.' });
    if (req.get('origin') !== origin || (!req.is('application/json') && !req.is('multipart/form-data'))) {
      return res.status(403).json({ error: 'Open Visual Studio from The Lake to create images.' });
    }
    next();
  }, authenticate, (req, res, next) => {
    if (!accountPattern.test(req.lakeAccount?.id || '')) return res.status(401).json({ error: 'Sign in to create or edit images.' });
    next();
  }, rateLimit({
    windowMs: 15 * 60 * 1000, max: 8, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => req.lakeAccount.id,
    message: { error: 'Image limit reached. Try again in a few minutes.' }
  }), (req, res, next) => {
    if (!req.is('multipart/form-data')) return next();
    upload(req, res, error => error ? res.status(400).json({ error: 'Upload a single PNG, JPEG, or WebP up to 10 MB.' }) : next());
  }, async (req, res) => {
    const prompt = typeof req.body.prompt === 'string' && req.body.prompt.trim();
    const size = req.body.size || '1024x1024';
    const editing = Boolean(req.is('multipart/form-data'));
    const inputType = editing && detectImage(req.file?.buffer);
    if (!prompt || prompt.length > 4000 || !sizes.has(size)) {
      return res.status(400).json({ error: 'Enter an image prompt up to 4,000 characters and select an image size.' });
    }
    if (editing && !inputType) return res.status(400).json({ error: 'Choose a valid PNG, JPEG, or WebP to edit.' });
    const parameters = { model, prompt, size, quality: 'medium', output_format: 'png' };
    const headers = { Authorization: 'Bearer ' + env.OPENAI_API_KEY };
    let body;
    if (editing) {
      body = new FormData();
      for (const [key, value] of Object.entries(parameters)) body.append(key, value);
      body.append('image[]', new Blob([req.file.buffer], { type: inputType }), 'reference.' + inputType.split('/')[1]);
    } else {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(parameters);
    }
    try {
      const path = editing ? 'edits' : 'generations';
      const response = await fetchImpl('https://api.openai.com/v1/images/' + path, {
        method: 'POST', body, headers, redirect: 'error', signal: AbortSignal.timeout(110000)
      });
      if (response.status === 429) return res.status(429).json({ error: 'Image provider limit reached. Try again later.' });
      if (response.status === 400 || response.status === 422) return res.status(422).json({ error: 'The image provider could not use this prompt or reference. Try revising it.' });
      if (!response.ok) throw new Error('Provider unavailable');
      const encoded = (await response.json()).data?.[0]?.b64_json;
      if (typeof encoded !== 'string' || encoded.length > imageLimit * 4 / 3 + 8) throw new Error('Image unavailable');
      const image = Buffer.from(encoded, 'base64');
      if (detectImage(image) !== 'image/png') throw new Error('Invalid result');
      res.set({ 'X-Lake-Visual-Id': randomUUID(), 'X-Lake-Account': req.lakeAccount.id });
      res.type('png').send(image);
    } catch {
      res.status(503).json({ error: 'The image provider is unavailable. Your reference is still open in Visual Studio.' });
    }
  });
  return router;
}

module.exports = { createVisualRouter, detectImage };
