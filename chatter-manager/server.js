'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createSecretRotation } = require('./secret-rotation');
const { allowsControl, listenControlSocket } = require('./control-socket');
const { containerEnvironment, assertSecretEnvironment } = require('./secret-config');
const { createQdrantBackup, validateQdrantBackup, snapshotPattern } = require('./qdrant-backup');

const PORT = Number.parseInt(process.env.ADMIN_INTERNAL_PORT || '8080', 10);
const CONFIG_DIR = path.resolve(process.env.CHATTER_CONFIG_DIR || '/config');
const COMPOSE_FILE = path.resolve(process.env.CHATTER_COMPOSE_FILE || '/workspace/docker-compose.yml');
const PROJECT_DIR = path.dirname(COMPOSE_FILE);
const PROJECT_NAME = process.env.COMPOSE_PROJECT_NAME || 'chatter';
const DOCKER_BIN = process.env.CHATTER_DOCKER_BIN || 'docker';
const AUTH_FILE = path.join(CONFIG_DIR, 'auth.json');
const SESSIONS_FILE = path.join(CONFIG_DIR, 'admin-sessions.json');
const BOOTSTRAP_PASSWORD_FILE = path.resolve(process.env.ADMIN_BOOTSTRAP_PASSWORD_FILE || path.join(CONFIG_DIR, 'admin.bootstrap'));
const PENDING_PASSWORD_FILE = path.join(CONFIG_DIR, 'admin.pending');
const SETTINGS_FILE = path.join(CONFIG_DIR, 'settings.json');
const BACKEND_ENV_FILE = path.join(CONFIG_DIR, 'backend.env');
const TELEGRAM_ENV_FILE = path.join(CONFIG_DIR, 'telegram.env');
const VOICE_ENV_FILE = path.join(CONFIG_DIR, 'voice.env');
const COMPOSE_RUNTIME_ENV_FILE = path.join(CONFIG_DIR, 'compose.runtime.env');
const BACKUP_SCHEDULE_FILE = path.join(CONFIG_DIR, 'backup-schedule.json');
const ADMIN_PANEL_URL = new URL(process.env.ADMIN_PANEL_URL || 'http://admin-panel:3000');
const BACKEND_INTERNAL_URL = new URL(process.env.BACKEND_INTERNAL_URL || 'http://backend:3050');
const SESSION_TTL_MS = Number.parseInt(process.env.SESSION_TTL_MS || `${14 * 24 * 60 * 60 * 1000}`, 10); // 14 days by default
const MAX_BODY_BYTES = 64 * 1024;
const MAX_BACKUP_UPLOAD_BYTES = Number.parseInt(process.env.MAX_BACKUP_UPLOAD_BYTES || `${20 * 1024 * 1024 * 1024}`, 10);
const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';
const OPENROUTER_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes cache
const openRouterCache = new Map();
const LEGACY_IMAGE_ENV_KEYS = [
  'OPENROUTER_API_KEY',
  'OPENROUTER_BASE_URL',
  'IMAGE_GEN_MODEL',
  'IMAGE_GEN_MAX_RESOLUTION',
  'IMAGE_GEN_QUALITY',
  'IMAGE_GEN_SUPPORTED_PARAMETERS',
];
const LEGACY_VECTOR_MEMORY_ENV_KEYS = [
  'TIMEWEB_EMBED_BASE_URL',
  'TIMEWEB_EMBED_API_KEY',
  'TIMEWEB_EMBED_MODEL',
  'VECTOR_EMBED_MODEL',
  'QDRANT_COLLECTION',
];

function openRouterCacheKey(url) {
  return `GET:${url}`;
}

function openRouterCacheGet(url) {
  const entry = openRouterCache.get(openRouterCacheKey(url));
  if (!entry || Date.now() > entry.expiresAt) {
    openRouterCache.delete(openRouterCacheKey(url));
    return null;
  }
  return entry.data;
}
function openRouterCacheSet(url, data) {
  openRouterCache.set(openRouterCacheKey(url), {
    data,
    expiresAt: Date.now() + OPENROUTER_CACHE_TTL_MS,
  });
}

async function openRouterFetch(pathname) {
  // OpenRouter Models/Endpoints APIs are public — no API key required.
  // The per-model key (set in each model card) is never sent to the browser
  // and is used only at runtime when proxying actual chat completions.
  const cached = openRouterCacheGet(pathname);
  if (cached) return cached;

  const response = await fetch(`${OPENROUTER_BASE_URL}${pathname}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`OpenRouter API error (HTTP ${response.status})`);

  const data = await response.json();
  openRouterCacheSet(pathname, data);
  return data;
}
const DATA_DIR = path.resolve(process.env.CHATTER_DATA_DIR || '/data');
const DATABASE_FILE = path.join(DATA_DIR, 'chatter.db');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const BACKUPS_DIR = path.resolve(process.env.CHATTER_BACKUPS_DIR || '/backups');
const UPDATE_STATE_FILE = path.join(CONFIG_DIR, 'server-update.json');
const METRICS_FILE = path.join(CONFIG_DIR, 'metrics.json');
const HOST_PROJECT_DIR = `${process.env.CHATTER_HOST_PROJECT_DIR || ''}`.trim();
const HOST_CONFIG_DIR = `${process.env.CHATTER_HOST_CONFIG_DIR || ''}`.trim();
// Host compose.env (the file install.sh writes and the update helper reads).
// CONFIG_DIR is a rw bind mount of the host config directory, so edits made
// here are visible on the host immediately.
const COMPOSE_ENV_FILE = path.join(CONFIG_DIR, 'compose.env');
const UPDATER_LOG_FILE = path.join(CONFIG_DIR, 'server-update.log');
const IMAGE_TAG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;

function readEnvFileValue(filePath, key) {
  try {
    const match = fs.readFileSync(filePath, 'utf8').match(new RegExp(`^${key}=(.*)$`, 'm'));
    return match ? match[1].trim() : null;
  } catch {
    return null;
  }
}

/** Replace or append a KEY=value line in an env file, preserving all other lines. */
function updateEnvFileValue(filePath, key, value) {
  let content = '';
  try { content = fs.readFileSync(filePath, 'utf8'); } catch { /* new file */ }
  const pattern = new RegExp(`^${key}=.*$`, 'gm');
  const line = `${key}=${value}`;
  const updated = pattern.test(content)
    ? content.replace(pattern, line)
    : (content.length > 0 && !content.endsWith('\n') ? `${content}\n${line}\n` : `${content}${line}\n`);
  atomicWrite(filePath, updated);
}

/**
 * The image tag is read from the host compose.env (the source of truth for
 * the update helper and container recreation), falling back to the process
 * environment. Reading dynamically allows switching update channels (e.g.
 * `latest` -> a feature branch tag) without restarting the manager.
 */
function currentImageTag() {
  const fromEnvFile = readEnvFileValue(COMPOSE_ENV_FILE, 'CHATTER_IMAGE_TAG');
  const tag = `${fromEnvFile || process.env.CHATTER_IMAGE_TAG || ''}`.trim();
  return tag || 'local';
}

function currentImagePrefix() {
  const fromEnvFile = readEnvFileValue(COMPOSE_ENV_FILE, 'CHATTER_IMAGE_PREFIX');
  return `${fromEnvFile || process.env.CHATTER_IMAGE_PREFIX || ''}`.trim() || 'chatter';
}
const BACKUP_CONFIG_FILES = [
  'backend.env',
  'telegram.env',
  'voice.env',
  'compose.runtime.env',
  'settings.json'
];

fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
fs.mkdirSync(BACKUPS_DIR, { recursive: true, mode: 0o700 });

const sessions = new Map();
const loginAttempts = new Map();
let applyPromise = null;
let backupPromise = null;
let restorePromise = null;
let updatePromise = null;
let activeLogStreams = 0;
let deploymentLock = Promise.resolve();
let activeApiRequests = 0;

function runDeploymentExclusive(operation) {
  const result = deploymentLock.then(operation, operation);
  deploymentLock = result.catch(() => {});
  return result;
}

const randomSecret = (bytes = 32) => crypto.randomBytes(bytes).toString('hex');
const METRICS_MAX = 10080;
const METRICS_INTERVAL_MS = 60_000;
const metricsHistory = [];
// Load persisted metrics on startup
try {
  const persisted = JSON.parse(fs.readFileSync(METRICS_FILE, 'utf8'));
  if (Array.isArray(persisted)) {
    metricsHistory.push(...persisted);
    if (metricsHistory.length > METRICS_MAX) metricsHistory.splice(0, metricsHistory.length - METRICS_MAX);
  }
} catch { /* File doesn't exist yet — fresh start */ }

function atomicWrite(filePath, content, mode = 0o600) {
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tempPath, content, { mode });
  fs.renameSync(tempPath, filePath);
  fs.chmodSync(filePath, mode);
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(password, salt, 64).toString('hex') };
}

function verifyPassword(password, auth) {
  const candidate = crypto.scryptSync(password, auth.salt, 64);
  const expected = Buffer.from(auth.hash, 'hex');
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

function loadJson(filePath, fallback) {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { return fallback; }
}

function persistSessions() {
  const now = Date.now();
  const entries = [...sessions.entries()]
    .filter(([, session]) => session.expiresAt > now)
    .map(([token, session]) => [token, { expiresAt: session.expiresAt }]);
  atomicWrite(SESSIONS_FILE, `${JSON.stringify({ sessions: entries }, null, 2)}\n`);
}

function restoreSessions() {
  const now = Date.now();
  const stored = loadJson(SESSIONS_FILE, { sessions: [] });
  for (const entry of Array.isArray(stored.sessions) ? stored.sessions : []) {
    const [token, session] = Array.isArray(entry) ? entry : [];
    if (typeof token === 'string' && token.length >= 32 && Number(session?.expiresAt) > now) {
      sessions.set(token, { expiresAt: Number(session.expiresAt), lastPersistedAt: now });
    }
  }
}

restoreSessions();

function initializeAuth() {
  const existing = loadJson(AUTH_FILE, null);
  if (existing?.username && existing?.salt && existing?.hash) return existing;
  const username = `${process.env.ADMIN_USERNAME || 'admin'}`.trim();
  let password = '';
  try {
    password = fs.readFileSync(BOOTSTRAP_PASSWORD_FILE, 'utf8').trim();
  } catch {
    // Handled by the validation error below.
  }
  if (!username || password.length < 12) {
    throw new Error('ADMIN_USERNAME and a bootstrap password file with at least 12 characters are required on first start');
  }
  const auth = { username, ...hashPassword(password), updatedAt: new Date().toISOString() };
  atomicWrite(AUTH_FILE, `${JSON.stringify(auth, null, 2)}\n`);
  fs.rmSync(BOOTSTRAP_PASSWORD_FILE, { force: true });
  return auth;
}

let authConfig = initializeAuth();

function parseEnv(filePath) {
  const result = {};
  if (!fs.existsSync(filePath)) return result;
  for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const index = line.indexOf('=');
    if (index <= 0) continue;
    const key = line.slice(0, index).trim();
    let value = line.slice(index + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    result[key] = value;
  }
  return result;
}

function writeEnv(filePath, values) {
  const lines = Object.entries(values)
    .filter(([, value]) => value !== undefined && value !== null)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => {
      const text = String(value);
      if (/[\r\n\0]/.test(text)) throw new Error(`${key} contains invalid characters`);
      return `${key}=${text}`;
    });
  atomicWrite(filePath, `${lines.join('\n')}\n`);
}

writeEnv(COMPOSE_RUNTIME_ENV_FILE, {
  BACKEND_ENV_FILE,
  TELEGRAM_ENV_FILE,
  VOICE_ENV_FILE,
  CHATTER_MANAGER_ENV_FILE: path.join(CONFIG_DIR, 'manager.env'),
  CHATTER_CONFIG_DIR: CONFIG_DIR,
  BACKEND_PORT: process.env.BACKEND_PORT || '3050',
  NOTES_PORT: process.env.NOTES_PORT || '3001',
  VOICE_PORT: process.env.VOICE_PORT || '3030',
  CHATTER_IMAGE_PREFIX: currentImagePrefix(),
  CHATTER_IMAGE_TAG: currentImageTag(),
  CHATTER_PULL_IMAGES: process.env.CHATTER_PULL_IMAGES || '0',
  CHATTER_GATEWAY_ENABLED: process.env.CHATTER_GATEWAY_ENABLED || '1',
  CHATTER_HTTPS_PORT: process.env.CHATTER_HTTPS_PORT || '443',
  CHATTER_PUBLIC_HOST: process.env.CHATTER_PUBLIC_HOST || '',
  CHATTER_PUBLIC_URL: process.env.CHATTER_PUBLIC_URL || ''
});

const defaultSettings = () => ({
  telegramEnabled: false,
  telegramRichStreaming: true,
  notesEnabled: false,
  notesUrl: process.env.CHATTER_PUBLIC_URL
    ? `${process.env.CHATTER_PUBLIC_URL.replace(/\/+$/, '')}/notes`
    : '',
  aiBaseUrl: 'https://openrouter.ai/api/v1',
  aiModel: '',
  voiceMode: 'off',
  voiceExternalUrl: '',
  updatedAt: null
});

const loadSettings = () => {
  const stored = loadJson(SETTINGS_FILE, {});
  const defaults = defaultSettings();
  return {
    ...defaults,
    ...stored,
    notesUrl: defaults.notesUrl || (
      typeof stored.notesUrl === 'string' && stored.notesUrl.trim()
        ? stored.notesUrl
        : ''
    ),
    // Existing installations started Notes together with Telegram. Preserve
    // that behaviour once, then persist the new independent flag on save.
    notesEnabled: typeof stored.notesEnabled === 'boolean'
      ? stored.notesEnabled
      : Boolean(stored.telegramEnabled)
  };
};

function publicSettings() {
  const backendEnv = parseEnv(BACKEND_ENV_FILE);
  const telegramEnv = parseEnv(TELEGRAM_ENV_FILE);
  const providerModels = getProviderModels(backendEnv);
  return {
    ...loadSettings(),
    telegramRichStreaming: telegramEnv.TG_USE_RICH_STREAMING !== '0',
    hasTelegramToken: Boolean(telegramEnv.TELEGRAM_TOKEN),
    hasAiApiKey: providerModels.proModels.some(model => Boolean(model.apiKey)),
    hasVoiceToken: Boolean(backendEnv.VOICE_TRANSCRIBE_TOKEN || parseEnv(VOICE_ENV_FILE).VOICE_TRANSCRIBE_TOKEN),
    proModels: providerModels.proModels.map(redactSecret),
    liteModels: providerModels.liteModels.map(redactSecret),
    visionModel: redactSecret(providerModels.visionModel),
    manualModels: parseManualModels(backendEnv.MODELS_MANUAL).map(redactSecret),
    pinecone: {
      apiKey: '',
      hasApiKey: Boolean(backendEnv.PINECONE_API_KEY),
      indexName: backendEnv.PINECONE_INDEX_NAME || 'bot-memory',
      embeddingBaseUrl: backendEnv.TIMEWEB_EMBED_BASE_URL || providerModels.proModels[0]?.baseUrl || backendEnv.TIMEWEB_BASE_URL || '',
      embeddingApiKey: '',
      hasEmbeddingApiKey: Boolean(backendEnv.TIMEWEB_EMBED_API_KEY),
      embeddingModel: backendEnv.TIMEWEB_EMBED_MODEL || backendEnv.VECTOR_EMBED_MODEL || 'text-embedding-3-small'
    },
    webSearch: {
      enabled: true,
      searxngEnabled: true,
      engines: {
        google: true,
        brave: true,
        duckduckgo: true,
        startpage: true,
        wikipedia: true,
      },
      baseUrl: backendEnv.TAVILY_API_BASE_URL || 'https://api.tavily.com',
      apiKey: '',
      hasApiKey: Boolean(backendEnv.TAVILY_API_KEY)
    },
    webReader: {
      enabled: true,
      desktopEnabled: true,
      browserlessEnabled: true,
      baseUrl: backendEnv.BROWSERLESS_BASE_URL || 'https://production-sfo.browserless.io',
      token: '',
      hasToken: Boolean(backendEnv.BROWSERLESS_TOKEN)
    },
    cloudTts: {
      apiKey: '',
      hasApiKey: Boolean(backendEnv.CARTESIA_API_KEY),
      model: backendEnv.CARTESIA_MODEL_ID || 'sonic-3.5'
    },
    imageGeneration: (() => {
      // Mirrors the backend env seed so the panel keeps a sane shape even
      // while the backend is temporarily unreachable (secrets are blank).
      const supported = new Set(
        `${backendEnv.IMAGE_GEN_SUPPORTED_PARAMETERS === undefined
          ? 'resolution,input_references'
          : backendEnv.IMAGE_GEN_SUPPORTED_PARAMETERS}`
          .split(',')
          .map((value) => value.trim())
          .filter((value) => ['resolution', 'quality', 'input_references'].includes(value))
      );
      const maxResolution = backendEnv.IMAGE_GEN_MAX_RESOLUTION === '1K' ? '1K' : '2K';
      const quality = ['low', 'medium', 'high'].includes(backendEnv.IMAGE_GEN_QUALITY || '')
        ? backendEnv.IMAGE_GEN_QUALITY
        : 'auto';
      return {
        enabled: true,
        img2imgEnabled: supported.has('input_references'),
        provider: 'openrouter',
        openrouter: {
          apiKeyId: null,
          apiKey: '',
          hasApiKey: Boolean(backendEnv.OPENROUTER_API_KEY),
          baseUrl: backendEnv.OPENROUTER_BASE_URL || OPENROUTER_BASE_URL,
          model: {
            id: backendEnv.IMAGE_GEN_MODEL || 'x-ai/grok-imagine-image-quality',
            name: 'Grok Imagine',
            capabilities: null,
            params: {
              resolution: supported.has('resolution')
                ? { allowed: [maxResolution], default: maxResolution }
                : null,
              quality: supported.has('quality')
                ? { allowed: [quality], default: quality }
                : null,
            },
          },
        },
        cloudflare: {
          apiTokenId: null,
          apiToken: '',
          hasApiToken: false,
          accountId: '',
          model: {
            id: '@cf/black-forest-labs/flux-2-klein-4b',
            name: 'FLUX.2 [klein] 4B',
            capabilities: null,
            params: {
              quality: { allowed: ['auto', 'low', 'medium', 'high'], default: 'auto' },
            },
          },
        },
      };
    })()
  };
}

function normalizeUrl(value, fieldName, { allowEmpty = true } = {}) {
  const trimmed = `${value || ''}`.trim().replace(/\/$/, '');
  if (!trimmed && allowEmpty) return '';
  let parsed;
  try { parsed = new URL(trimmed); } catch { throw new Error(`${fieldName} must be a valid http(s) URL`); }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error(`${fieldName} must use http or https`);
  return trimmed;
}

function splitModelChain(value, fallback = []) {
  const models = `${value || ''}`.split(',').map(model => model.trim()).filter(Boolean);
  return models.length ? models : fallback;
}

function parseProviderModels(raw, prefix, fallbackBase, fallbackKey, fallbackModels, fallbackProxy = '') {
  const chunks = `${raw || ''}`.trim()
    ? `${raw}`.split(';').map(value => value.trim()).filter(Boolean)
    : fallbackBase && fallbackModels.length
      ? [`${fallbackBase}|${fallbackKey}|${fallbackModels.join(',')}||${fallbackProxy}`]
      : [];
  const result = [];
  chunks.forEach((chunk, providerIndex) => {
    const parts = chunk.split('|').map(value => value.trim());
    const baseUrl = parts[0] || '';
    const apiKey = parts[1] || '';
    const modelsRaw = parts[2] || '';
    // 4th field: comma-separated uniqueIds, one per model in modelsRaw.
    // Backward-compat: if absent or fewer entries than models, synthesize from prefix+model.
    const uniqueIdsRaw = parts[3] || '';
    const proxyUrl = parts[4] || '';
    const uniqueIdCandidates = uniqueIdsRaw ? uniqueIdsRaw.split(',').map(value => value.trim()) : [];
    const models = splitModelChain(modelsRaw);
    models.forEach((model, modelIndex) => {
      if (!baseUrl || !model) return;
      const explicitId = uniqueIdCandidates[modelIndex];
      const uniqueId = explicitId || `${prefix}-${slugifyModelId(model)}-${providerIndex}-${modelIndex}`;
      result.push({ id: `${prefix}-${providerIndex}-${modelIndex}`, uniqueId, baseUrl, apiKey, model, proxyUrl });
    });
  });
  return result;
}

function slugifyModelId(value) {
  return `${value || ''}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'model';
}

function getProviderModels(backendEnv) {
  const proModels = parseProviderModels(
    backendEnv.TIMEWEB_PRO_ENDPOINTS,
    'pro',
    backendEnv.TIMEWEB_BASE_URL,
    backendEnv.TIMEWEB_API_KEY,
    splitModelChain(backendEnv.TIMEWEB_MODEL, ['gemini-3.1-flash-lite-preview']),
    backendEnv.TIMEWEB_PROXY_URL
  );
  const liteModels = parseProviderModels(
    backendEnv.TIMEWEB_LITE_ENDPOINTS,
    'lite',
    backendEnv.TIMEWEB_LITE_BASE_URL || backendEnv.TIMEWEB_BASE_URL,
    backendEnv.TIMEWEB_LITE_API_KEY || backendEnv.TIMEWEB_API_KEY,
    splitModelChain(backendEnv.TIMEWEB_LITE_MODEL, ['gemini-2.5-flash-lite']),
    backendEnv.TIMEWEB_LITE_PROXY_URL || backendEnv.TIMEWEB_PROXY_URL
  );
  const hasExplicitVision = Boolean(
    backendEnv.TIMEWEB_VISION_BASE_URL
    || backendEnv.TIMEWEB_VISION_API_KEY
    || backendEnv.TIMEWEB_VISION_MODEL
  );
  const visionModel = hasExplicitVision
    ? {
        id: 'vision',
        uniqueId: backendEnv.TIMEWEB_VISION_UNIQUE_ID || 'vision',
        baseUrl: backendEnv.TIMEWEB_VISION_BASE_URL || proModels[0]?.baseUrl || backendEnv.TIMEWEB_BASE_URL || '',
        apiKey: backendEnv.TIMEWEB_VISION_API_KEY || proModels[0]?.apiKey || backendEnv.TIMEWEB_API_KEY || '',
        proxyUrl: backendEnv.TIMEWEB_VISION_PROXY_URL || proModels[0]?.proxyUrl || backendEnv.TIMEWEB_PROXY_URL || '',
        model: splitModelChain(
          backendEnv.TIMEWEB_VISION_MODEL,
          proModels[0]?.model ? [proModels[0].model] : []
        )[0] || ''
      }
    : { id: 'vision', uniqueId: 'vision', baseUrl: '', apiKey: '', model: '', proxyUrl: '' };
  return { proModels, liteModels, visionModel };
}

function parseManualModels(raw) {
  return `${raw || ''}`.split(';').map(value => value.trim()).filter(Boolean).map((chunk, index) => {
    const [baseUrl = '', apiKey = '', model = '', name = '', description = '', uniqueId = '', supportsVision = '0', adminOnly = '0', proxyUrl = '', supportsTools = '1'] = chunk.split('|').map(value => value.trim());
    return {
      id: uniqueId || `manual-${index}`,
      baseUrl,
      apiKey,
      model,
      name: name || model,
      description,
      uniqueId: uniqueId || `manual-${index}`,
      supportsVision: ['1', 'true'].includes(supportsVision.toLowerCase()),
      supportsTools: ['1', 'true'].includes(supportsTools.toLowerCase()),
      adminOnly: ['1', 'true'].includes(adminOnly.toLowerCase()),
      proxyUrl
    };
  }).filter(model => model.baseUrl && model.apiKey && model.model && model.uniqueId);
}

function redactSecret(entry) {
  return { ...entry, apiKey: '', hasApiKey: Boolean(entry.apiKey) };
}

function validateEnvPart(value, fieldName) {
  const normalized = `${value || ''}`.trim();
  if (!normalized || /[|;\r\n\0]/.test(normalized)) throw new Error(`${fieldName} is invalid`);
  return normalized;
}

function normalizeProxyUrl(value, fieldName = 'Proxy URL') {
  const normalized = `${value || ''}`.trim();
  if (!normalized) return '';
  if (/[|;\r\n\0]/.test(normalized)) throw new Error(`${fieldName} contains invalid characters`);
  let parsed;
  try { parsed = new URL(normalized); } catch { throw new Error(`${fieldName} must be a valid proxy URL`); }
  if (!['http:', 'https:', 'socks:', 'socks4:', 'socks4a:', 'socks5:', 'socks5h:'].includes(parsed.protocol)) {
    throw new Error(`${fieldName} must use http, https, socks4 or socks5`);
  }
  return normalized;
}

function mergeSecret(value, existing, fieldName) {
  const secret = `${value || ''}`.trim() || `${existing || ''}`;
  if (/[\r\n\0]/.test(secret)) throw new Error(`${fieldName} contains invalid characters`);
  return secret;
}

function removeLegacyImageGenerationEnv() {
  const backendEnv = parseEnv(BACKEND_ENV_FILE);
  let changed = false;
  for (const key of LEGACY_IMAGE_ENV_KEYS) {
    if (Object.prototype.hasOwnProperty.call(backendEnv, key)) {
      delete backendEnv[key];
      changed = true;
    }
  }
  if (changed) writeEnv(BACKEND_ENV_FILE, backendEnv);
}

function removeLegacyVectorMemoryEnv() {
  const backendEnv = parseEnv(BACKEND_ENV_FILE);
  let changed = false;
  for (const key of LEGACY_VECTOR_MEMORY_ENV_KEYS) {
    if (Object.prototype.hasOwnProperty.call(backendEnv, key)) {
      delete backendEnv[key];
      changed = true;
    }
  }
  if (changed) writeEnv(BACKEND_ENV_FILE, backendEnv);
}


function saveSettings(input) {
  const previous = loadSettings();
  const backendEnv = parseEnv(BACKEND_ENV_FILE);
  const telegramEnv = parseEnv(TELEGRAM_ENV_FILE);
  const voiceEnv = parseEnv(VOICE_ENV_FILE);
  const existingProviderModels = getProviderModels(backendEnv);
  const existingManualModels = parseManualModels(backendEnv.MODELS_MANUAL);
  const telegramEnabled = Boolean(input.telegramEnabled);
  const telegramRichStreaming = typeof input.telegramRichStreaming === 'boolean'
    ? input.telegramRichStreaming
    : telegramEnv.TG_USE_RICH_STREAMING !== '0';
  const notesEnabled = Boolean(input.notesEnabled);
  const telegramToken = `${input.telegramToken || ''}`.trim() || telegramEnv.TELEGRAM_TOKEN || '';
  const legacyAiApiKey = `${input.aiApiKey || ''}`.trim() || backendEnv.TIMEWEB_API_KEY || '';
  const legacyAiBaseUrl = normalizeUrl(input.aiBaseUrl ?? previous.aiBaseUrl, 'AI base URL', { allowEmpty: false });
  const legacyAiModel = `${input.aiModel ?? previous.aiModel ?? ''}`.trim();
  const proModels = existingProviderModels.proModels;
  const pineconeInput = input.pinecone && typeof input.pinecone === 'object' ? input.pinecone : {};
  const webSearchInput = input.webSearch && typeof input.webSearch === 'object' ? input.webSearch : {};
  const webReaderInput = input.webReader && typeof input.webReader === 'object' ? input.webReader : {};
  const cloudTtsInput = input.cloudTts && typeof input.cloudTts === 'object' ? input.cloudTts : {};
  if (!Array.isArray(input.proModels) && proModels.length === 0 && legacyAiApiKey && legacyAiModel) {
    proModels.push({ id: 'pro-legacy', baseUrl: legacyAiBaseUrl, apiKey: legacyAiApiKey, model: legacyAiModel });
  }
  const notesUrl = defaultSettings().notesUrl
    || normalizeUrl(input.notesUrl ?? previous.notesUrl, 'Notes URL');
  const voiceMode = ['off', 'local', 'remote'].includes(input.voiceMode) ? input.voiceMode : 'off';
  const voiceExternalUrl = normalizeUrl(input.voiceExternalUrl ?? previous.voiceExternalUrl, 'Voice URL');
  let voiceToken = `${input.voiceToken || ''}`.trim() || backendEnv.VOICE_TRANSCRIBE_TOKEN || voiceEnv.VOICE_TRANSCRIBE_TOKEN || '';

  if ((telegramEnabled || notesEnabled) && !telegramToken) throw new Error('Telegram token is required when Telegram or Notes is enabled');
  if (voiceMode === 'remote' && !voiceExternalUrl) throw new Error('External Voice URL is required');
  if (voiceMode !== 'off' && !voiceToken) voiceToken = randomSecret(32);

  const internalToken = backendEnv.BACKEND_INTERNAL_TOKEN || telegramEnv.BACKEND_INTERNAL_TOKEN || randomSecret(32);
  Object.assign(backendEnv, {
    API_JWT_SECRET: backendEnv.API_JWT_SECRET || randomSecret(32),
    BACKEND_INTERNAL_TOKEN: internalToken,
    ENCRYPTION_KEY: backendEnv.ENCRYPTION_KEY || randomSecret(32),
    TELEGRAM_TOKEN: telegramToken,
    BACKEND_VOICE_API_ENABLED: voiceMode === 'off' ? '0' : '1',
    VOICE_TRANSCRIBE_URL: voiceMode === 'local' ? 'http://voice:3030/api/voice' : voiceMode === 'remote' ? voiceExternalUrl : '',
    VOICE_TRANSCRIBE_TOKEN: voiceMode === 'off' ? '' : voiceToken
  });
  // TTS endpoints are derived from VOICE_TRANSCRIBE_URL. Remove stale
  // overrides when switching between local and remote Voice installations.
  delete backendEnv.VOICE_TTS_URL;
  delete backendEnv.VOICE_SILERO_URL;
  // Model env values remain untouched for rollback; active settings live in the backend DB.
  backendEnv.PINECONE_API_KEY = mergeSecret(pineconeInput.apiKey, backendEnv.PINECONE_API_KEY, 'Pinecone API key');
  backendEnv.PINECONE_INDEX_NAME = validateEnvPart(
    pineconeInput.indexName ?? backendEnv.PINECONE_INDEX_NAME ?? 'bot-memory',
    'Pinecone index name'
  );
  // Embedding runtime settings live in the backend DB. Legacy env values are
  // read once by the backend and removed after that migration is confirmed.
  backendEnv.TAVILY_API_BASE_URL = normalizeUrl(
    webSearchInput.baseUrl ?? backendEnv.TAVILY_API_BASE_URL ?? 'https://api.tavily.com',
    'Web Search API URL',
    { allowEmpty: false }
  );
  backendEnv.TAVILY_API_KEY = mergeSecret(webSearchInput.apiKey, backendEnv.TAVILY_API_KEY, 'Web Search API key');
  backendEnv.BROWSERLESS_BASE_URL = normalizeUrl(
    webReaderInput.baseUrl ?? backendEnv.BROWSERLESS_BASE_URL ?? 'https://production-sfo.browserless.io',
    'Web Reader API URL',
    { allowEmpty: false }
  );
  backendEnv.BROWSERLESS_TOKEN = mergeSecret(webReaderInput.token, backendEnv.BROWSERLESS_TOKEN, 'Web Reader token');
  backendEnv.CARTESIA_API_KEY = mergeSecret(cloudTtsInput.apiKey, backendEnv.CARTESIA_API_KEY, 'Cloud TTS API key');
  backendEnv.CARTESIA_MODEL_ID = validateEnvPart(
    cloudTtsInput.model ?? backendEnv.CARTESIA_MODEL_ID ?? 'sonic-3.5',
    'Cloud TTS model'
  );
  // Image generation settings moved to the backend DB (image_generation_settings
  // in system_settings). Legacy env values are one-time migration input and
  // are removed after the backend confirms the encrypted vault reference.

  Object.assign(telegramEnv, {
    TELEGRAM_TOKEN: telegramToken,
    BACKEND_INTERNAL_TOKEN: internalToken,
    NOTES_WEBAPP_URL: notesUrl,
    TG_USE_RICH_STREAMING: telegramRichStreaming ? '1' : '0'
  });
  Object.assign(voiceEnv, {
    VOICE_TRANSCRIBE_TOKEN: voiceToken,
    VOICE_API_PORT: voiceEnv.VOICE_API_PORT || '3030',
    VOICE_TRANSCRIBE_LANGUAGE: voiceEnv.VOICE_TRANSCRIBE_LANGUAGE || 'auto',
    TTS_DEFAULT_LANGUAGE: voiceEnv.TTS_DEFAULT_LANGUAGE || 'ru',
    TTS_RU_PROVIDER: voiceEnv.TTS_RU_PROVIDER || 'silero',
    TTS_EN_PROVIDER: voiceEnv.TTS_EN_PROVIDER || 'piper'
  });

  writeEnv(BACKEND_ENV_FILE, backendEnv);
  writeEnv(TELEGRAM_ENV_FILE, telegramEnv);
  writeEnv(VOICE_ENV_FILE, voiceEnv);
  const settings = {
    telegramEnabled,
    telegramRichStreaming,
    notesEnabled,
    notesUrl,
    aiBaseUrl: proModels[0]?.baseUrl || legacyAiBaseUrl,
    aiModel: proModels.map(model => model.model).join(','),
    voiceMode,
    voiceExternalUrl,
    updatedAt: new Date().toISOString()
  };
  atomicWrite(SETTINGS_FILE, `${JSON.stringify(settings, null, 2)}\n`);
  return settings;
}

const composeArgs = (...args) => [
  'compose',
  '--project-name', PROJECT_NAME,
  '--project-directory', PROJECT_DIR,
  '--env-file', COMPOSE_RUNTIME_ENV_FILE,
  '-f', COMPOSE_FILE,
  ...args
];

function runDocker(args, timeoutMs = 20 * 60 * 1000, maxOutputChars = 20_000, input = null) {
  return new Promise((resolve, reject) => {
    const child = spawn(DOCKER_BIN, args, {
      cwd: PROJECT_DIR,
      env: {
        ...process.env,
        // The manager process keeps the image tag it received at container
        // startup. Read the current channel from compose.env for every Docker
        // invocation so switching branches works without restarting manager.
        CHATTER_IMAGE_TAG: currentImageTag(),
        CHATTER_IMAGE_PREFIX: currentImagePrefix(),
        BACKEND_ENV_FILE,
        TELEGRAM_ENV_FILE,
        VOICE_ENV_FILE,
      },
      stdio: [input === null ? 'ignore' : 'pipe', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    const append = (current, chunk) => {
      const next = current + chunk.toString();
      if (maxOutputChars <= 0 || next.length <= maxOutputChars) return next;
      return next.slice(-maxOutputChars);
    };
    child.stdout.on('data', (chunk) => { stdout = append(stdout, chunk); });
    child.stderr.on('data', (chunk) => { stderr = append(stderr, chunk); });
    if (input !== null) {
      child.stdin.on('error', () => {});
      child.stdin.end(input);
    }
    const timer = setTimeout(() => { child.kill('SIGTERM'); reject(new Error('Docker operation timed out')); }, timeoutMs);
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout.trim());
      else reject(new Error([stderr.trim(), stdout.trim()].filter(Boolean).join('\n') || `docker exited with code ${code}`));
    });
  });
}

function serverUpdatesSupported() {
  const tag = currentImageTag();
  return process.env.CHATTER_PULL_IMAGES === '1'
    // 'local' means images were built on the host — there is no registry to pull from.
    && tag && tag !== 'local'
    && path.isAbsolute(HOST_PROJECT_DIR)
    && path.isAbsolute(HOST_CONFIG_DIR)
    && HOST_PROJECT_DIR !== '/'
    && HOST_CONFIG_DIR !== '/';
}
//test

function readUpdateState() {
  const state = loadJson(UPDATE_STATE_FILE, { status: 'idle', targetHash: '', message: '', updatedAt: null });
  const active = ['queued', 'pulling', 'backup', 'restarting'].includes(state.status);
  const updatedAt = Date.parse(state.updatedAt) || 0;
  if (active && Date.now() - updatedAt > 60 * 60 * 1000) {
    return { ...state, status: 'failed', message: 'server_update_timed_out' };
  }
  return state;
}

function appendUpdateLog(message) {
  try {
    fs.mkdirSync(path.dirname(UPDATER_LOG_FILE), { recursive: true });
    fs.appendFileSync(UPDATER_LOG_FILE, `${new Date().toISOString()} ${message}\n`);
  } catch (error) {
    console.error('[manager:server-update] could not write update log', error);
  }
}

function writeUpdateState(patch) {
  const state = { ...readUpdateState(), ...patch, updatedAt: new Date().toISOString() };
  atomicWrite(UPDATE_STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);
  appendUpdateLog(`${state.status}: ${state.message || ''}`.trim());
  return state;
}

function serverUpdateInProgress() {
  return secretRotation.blocked() || Boolean(updatePromise) || ['queued', 'pulling', 'backup', 'restarting'].includes(readUpdateState().status);
}

async function updateServiceSelection() {
  const settings = loadSettings();
  const gatewayEnabled = process.env.CHATTER_GATEWAY_ENABLED !== '0';
  const desiredProfiles = new Set(['admin']);
  if (gatewayEnabled) desiredProfiles.add('gateway');
  if (settings.telegramEnabled) desiredProfiles.add('telegram');
  if (settings.notesEnabled) desiredProfiles.add('notes');
  if (settings.voiceMode === 'local') desiredProfiles.add('voice');

  const allProfileArgs = ['--profile', '*'];
  const [configOutput, existingOutput] = await Promise.all([
    // Compose JSON grows with every service and must not use the small diagnostic-output buffer.
    runDocker(composeArgs(...allProfileArgs, 'config', '--format', 'json'), 30000, 0),
    runDocker(composeArgs(...allProfileArgs, 'ps', '--services'), 30000),
  ]);
  const config = JSON.parse(configOutput);
  const runningServices = new Set(existingOutput.split(/\r?\n/).filter(Boolean));
  const serviceEntries = Object.entries(config.services || {}).filter(([service, definition]) => {
    const serviceProfiles = Array.isArray(definition?.profiles) ? definition.profiles : [];
    if (!gatewayEnabled && serviceProfiles.includes('gateway')) return false;
    return serviceProfiles.length === 0
      || runningServices.has(service)
      || serviceProfiles.some(profile => desiredProfiles.has(profile));
  });
  const services = serviceEntries.map(([service]) => service);
  const images = Object.fromEntries(serviceEntries.map(([service, definition]) => [
    service,
    `${definition?.image || ''}`.trim(),
  ]));
  const releasePrefix = `${currentImagePrefix()}-`;
  const releaseServices = services.filter(service => images[service].startsWith(releasePrefix));
  const externalServices = services.filter(service => !releaseServices.includes(service));

  if (!releaseServices.includes('chatter-manager')) {
    throw new Error('compose_manager_service_missing');
  }

  return { profiles: ['*'], services, images, releaseServices, externalServices };
}
const PULL_COOLDOWN_MS = 5 * 60 * 1000;//test
let serverUpdateSnapshotCache = null;
const UPDATE_DISK_RESERVE_BYTES = 64 * 1024 * 1024;
const UNKNOWN_IMAGE_ESTIMATE_BYTES = 512 * 1024 * 1024;

const BUNDLED_PROJECT_DIR = '/app/release/project';
const BUNDLED_COMPOSE_FILE = `${BUNDLED_PROJECT_DIR}/docker-compose.yml`;
const BUNDLED_MANAGED_FILES_FILE = `${BUNDLED_PROJECT_DIR}/deploy/managed-files.txt`;

async function currentManagerImageReference() {
  const reference = await runDocker([
    'inspect', '--format', '{{.Config.Image}}', os.hostname(),
  ], 30000);
  if (!reference) throw new Error('current_manager_image_missing');
  return reference.trim();
}

async function readBundledDeploymentFiles(managerImage) {
  const manifest = await runDocker([
    'run', '--rm',
    '--entrypoint', '/bin/sh',
    managerImage,
    '-c', `test -f '${BUNDLED_COMPOSE_FILE}' || exit 41
test -f '${BUNDLED_MANAGED_FILES_FILE}' || exit 42
cat '${BUNDLED_MANAGED_FILES_FILE}'`,
  ], 60000, 0);
  const files = ['docker-compose.yml'];
  const entries = manifest.split(/\r?\n/);
  for (const entry of entries) {
    const relative = entry.replace(/#.*$/, '').trim().replace(/\\/g, '/');
    if (!relative) continue;
    const parts = relative.split('/');
    if (!relative.startsWith('deploy/')
      || parts.some(part => !part || part === '.' || part === '..')
      || !/^[A-Za-z0-9._/-]+$/.test(relative)) {
      throw new Error(`invalid_managed_deployment_path:${relative}`);
    }
    if (!files.includes(relative)) files.push(relative);
  }

  return files;
}

function profileArgs(profiles) {
  return profiles.flatMap(profile => ['--profile', profile]);
}

function shellProfileArgs(profiles) {
  return profiles.flatMap(profile => ['--profile', JSON.stringify(profile)]);
}

async function syncBundledDeploymentFiles(managerImage = '') {
  if (!serverUpdatesSupported()) return [];

  const image = managerImage || await currentManagerImageReference();
  const deploymentFiles = await readBundledDeploymentFiles(image);
  await runDocker([
    'run', '--rm',
    '--entrypoint', '/bin/sh',
    '--env', 'BACKEND_ENV_FILE=/dev/null',
    '--env', 'TELEGRAM_ENV_FILE=/dev/null',
    '--env', 'VOICE_ENV_FILE=/dev/null',
    '--env', 'CHATTER_MANAGER_ENV_FILE=/dev/null',
    '--env', `CHATTER_IMAGE_PREFIX=${currentImagePrefix()}`,
    '--env', `CHATTER_IMAGE_TAG=${currentImageTag()}`,
    '--env', 'CHATTER_PUBLIC_HOST=localhost',
    image,
    '-c', `docker compose --profile '*' --project-directory '${BUNDLED_PROJECT_DIR}' -f '${BUNDLED_COMPOSE_FILE}' config --format json >/dev/null`,
  ], 30000, 0);

  const syncCommands = deploymentFiles.map((relative) => {
    const source = `${BUNDLED_PROJECT_DIR}/${relative}`;
    return `sync_file '${source}' '/host-project/${relative}' '${relative}'`;
  }).join('\n');
  const script = `set -eu
sync_file() {
  SOURCE="$1"
  TARGET="$2"
  RELATIVE="$3"
  if cmp -s "$SOURCE" "$TARGET"; then
    return
  fi
  mkdir -p "$(dirname "$TARGET")"
  if [ -f "$TARGET" ]; then
    cp "$TARGET" "$TARGET.previous"
  fi
  cat "$SOURCE" > "$TARGET"
  printf 'deployment_file_updated=%s\n' "$RELATIVE"
}
${syncCommands}`;

  const output = await runDocker([
    'run', '--rm',
    '--entrypoint', '/bin/sh',
    '--volume', `${HOST_PROJECT_DIR}:/host-project`,
    image,
    '-c', script,
  ], 60000);
  const updatedFiles = output.split(/\r?\n/)
    .filter(line => line.startsWith('deployment_file_updated='))
    .map(line => line.slice('deployment_file_updated='.length));
  if (updatedFiles.length) {
    console.log('[manager] synchronized bundled deployment files', {
      files: updatedFiles,
      backupSuffix: '.previous',
    });
  }
  return updatedFiles;
}

async function launchComposeReconcileHelper(selection, forceRecreate) {
  const managerImage = selection.images['chatter-manager'] || await currentManagerImageReference();
  // This is a bootstrap/deployment-file reconcile, not a version update. The
  // running manager must stay alive while it owns the HTTP request and lock;
  // a full server update replaces it later through launchServerUpdateHelper.
  const reconcileServices = selection.services.filter(service => service !== 'chatter-manager');
  const forceArgs = forceRecreate ? ['--force-recreate'] : [];
  const baseComposeCommand = [
    'docker', 'compose', '--project-name', '"$COMPOSE_PROJECT_NAME"',
    '--project-directory', '"$HOST_PROJECT_DIR"',
    '--env-file', '"$HOST_CONFIG_DIR/compose.env"',
    '-f', '"$HOST_PROJECT_DIR/docker-compose.yml"',
    ...shellProfileArgs(selection.profiles),
  ];
  const listContainersCommand = [
    'docker', 'ps', '-a', '-q',
    '--filter', 'label=com.docker.compose.project=$COMPOSE_PROJECT_NAME',
  ].join(' ');
  const composeCommand = [
    ...baseComposeCommand,
    'up', '-d', '--no-build', '--pull', 'never', '--remove-orphans', ...forceArgs,
    ...reconcileServices.map(service => JSON.stringify(service)),
  ].join(' ');
  const script = `set -eu
sleep 2
LOG_FILE="$HOST_CONFIG_DIR/deployment-sync.log"
OLD_IMAGE_IDS=""
for CONTAINER_ID in $(${listContainersCommand}); do
  IMAGE_ID="$(docker inspect --format '{{.Image}}' "$CONTAINER_ID")"
  OLD_IMAGE_IDS="$OLD_IMAGE_IDS $IMAGE_ID"
done
if ${composeCommand}; then
  printf '%s deployment reconcile complete\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >> "$LOG_FILE"
else
  CODE=$?
  printf '%s deployment reconcile failed with code %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$CODE" >> "$LOG_FILE"
  exit "$CODE"
fi
for IMAGE_ID in $OLD_IMAGE_IDS; do
  docker image rm "$IMAGE_ID" >> "$LOG_FILE" 2>&1 || true
done
docker image prune -f >> "$LOG_FILE" 2>&1 || true`;

  await runDocker([
    'run', '--detach', '--rm', '--name', `chatter-compose-reconciler-${Date.now()}`,
    '--label', `io.chatter.compose-reconciler=${PROJECT_NAME}`,
    '--entrypoint', '/bin/sh',
    '--env', `HOST_PROJECT_DIR=${HOST_PROJECT_DIR}`,
    '--env', `HOST_CONFIG_DIR=${HOST_CONFIG_DIR}`,
    '--env', `COMPOSE_PROJECT_NAME=${PROJECT_NAME}`,
    '--volume', '/var/run/docker.sock:/var/run/docker.sock',
    '--volume', `${HOST_PROJECT_DIR}:${HOST_PROJECT_DIR}:ro`,
    '--volume', `${HOST_CONFIG_DIR}:${HOST_CONFIG_DIR}`,
    managerImage,
    '-c', script,
  ], 60000);
}

async function waitForComposeReconcileHelpers() {
  const output = await runDocker([
    'ps', '-q',
    '--filter', `label=io.chatter.compose-reconciler=${PROJECT_NAME}`,
  ], 30000);
  const containerIds = output.split(/\r?\n/).filter(Boolean);
  if (containerIds.length === 0) return;
  await runDocker(['wait', ...containerIds], 10 * 60 * 1000);
}

async function reconcileNewComposeServicesUnlocked() {
  if (!serverUpdatesSupported()) return true;
  if (serverUpdateInProgress()) return false;

  const managerImage = await currentManagerImageReference();
  const updatedFiles = await syncBundledDeploymentFiles(managerImage);
  const selection = await updateServiceSelection();
  const selectedProfileArgs = profileArgs(selection.profiles);
  const existingOutput = await runDocker(
    composeArgs(...selectedProfileArgs, 'ps', '-a', '--services'),
    30000,
  );
  const existingServices = new Set(existingOutput.split(/\r?\n/).filter(Boolean));
  const missingServices = selection.services.filter(service => !existingServices.has(service));

  console.log('[manager] discovered compose services', {
    releaseServices: selection.releaseServices,
    externalServices: selection.externalServices,
    missingServices,
  });

  if (updatedFiles.length) {
    if (process.env.CHATTER_PULL_IMAGES === '1') {
      await runDocker(
        composeArgs(...selectedProfileArgs, 'pull', ...selection.services),
        60 * 60 * 1000,
      );
    }
    await launchComposeReconcileHelper(
      selection,
      updatedFiles.some(relative => relative !== 'docker-compose.yml'),
    );
    console.log('[manager] launched deployment reconcile helper', {
      files: updatedFiles,
      services: selection.services,
    });
    return true;
  }

  if (!missingServices.length) return true;
  if (process.env.CHATTER_PULL_IMAGES === '1') {
    await runDocker(
      composeArgs(...selectedProfileArgs, 'pull', ...missingServices),
      60 * 60 * 1000,
    );
  }
  await runDocker(
    composeArgs(...selectedProfileArgs, 'up', '-d', '--no-build', '--pull', 'never', ...missingServices),
    10 * 60 * 1000,
  );
  console.log('[manager] started missing compose services', { services: missingServices });
  return true;
}

function reconcileNewComposeServices() {
  if (secretRotation.blocked()) return Promise.resolve(false);
  return runDeploymentExclusive(reconcileNewComposeServicesUnlocked);
}

function scheduleComposeBootstrap(attempt = 1) {
  setTimeout(() => {
    void reconcileNewComposeServices()
      .then((complete) => {
        if (!complete && attempt < 20) scheduleComposeBootstrap(attempt + 1);
      })
      .catch((error) => {
        console.error('[manager] compose bootstrap failed', { attempt, error });
        if (attempt < 20) scheduleComposeBootstrap(attempt + 1);
      });
  }, 15000).unref();
}
async function inspectImage(reference) {
  const output = await runDocker(['image', 'inspect', '--format', '{{json .}}', reference], 30000, 0);
  const image = JSON.parse(output);
  return {
    id: `${image.Id || ''}`,
    descriptor: image.Descriptor,
    repoDigests: image.RepoDigests || [],
    revision: `${image.Config?.Labels?.['org.opencontainers.image.revision'] || ''}`,
    changelog: decodeImageChangelog(image.Config?.Labels?.['io.chatter.server.changelog-base64'])
  };
}

//test

const imageContentIdCache = new Map();

async function imageContentId(image, reference) {
  // Classic Docker returns config.digest as .Id/.Image; containerd can return
  // the OCI index/manifest digest instead. Preserve .id for Docker commands,
  // but resolve descriptor IDs to config.digest before comparing versions.
  const repoDigest = image.repoDigests?.find(value => value.endsWith(`@${image.id}`));
  if (!image.descriptor && !repoDigest) return image.id;
  const repository = reference.split('@')[0].replace(/:[^/:]+$/, '');
  const immutableReference = repoDigest || `${repository}@${image.id}`;
  if (imageContentIdCache.has(immutableReference)) return imageContentIdCache.get(immutableReference);
  const remote = await inspectRemoteImage(immutableReference);
  if (imageContentIdCache.size >= 128) imageContentIdCache.delete(imageContentIdCache.keys().next().value);
  imageContentIdCache.set(immutableReference, remote.id);
  return remote.id;
}

function dockerArchitecture() {
  if (os.arch() === 'x64') return 'amd64';
  if (os.arch() === 'arm') return 'arm';
  return os.arch();
}

async function inspectRemoteImage(reference) {
  const output = await runDocker(['manifest', 'inspect', '--verbose', reference], 2 * 60 * 1000, 0);
  const parsed = JSON.parse(output);
  const entries = Array.isArray(parsed) ? parsed : [parsed];
  const architecture = dockerArchitecture();
  const selected = entries.find(entry => entry?.Descriptor?.platform?.architecture === architecture
    && entry.Descriptor.platform.os === 'linux')
    || entries.find(entry => !entry?.Descriptor?.platform);
  const manifest = [selected?.SchemaV2Manifest, selected?.OCIManifest, selected]
    .find(value => value?.config?.digest);
  const layers = Array.isArray(manifest?.layers) ? manifest.layers : [];
  const compressedSize = layers.reduce((sum, layer) => sum + Math.max(0, Number(layer?.size) || 0), 0);
  const id = `${manifest?.config?.digest || ''}`;
  if (!id) throw new Error(`remote_image_manifest_invalid:${reference}`);
  const annotations = selected?.Descriptor?.annotations || manifest?.annotations || {};
  return {
    id,
    configSize: Number(manifest.config.size),
    revision: `${annotations['org.opencontainers.image.revision'] || ''}`,
    changelog: decodeImageChangelog(annotations['io.chatter.server.changelog-base64']),
    compressedSize,
  };
}

function diskSpaceAt(targetPath) {
  const disk = fs.statfsSync(targetPath);
  return {
    totalBytes: disk.blocks * disk.bsize,
    availableBytes: disk.bavail * disk.bsize,
  };
}

function buildUpdateStorageInfo(comparisons) {
  const changed = comparisons.filter(item => item.changed);
  const imageDownloadBytes = changed.reduce((sum, item) => {
    const measured = Math.max(0, Number(item.latest?.compressedSize) || 0);
    return sum + (measured || UNKNOWN_IMAGE_ESTIMATE_BYTES);
  }, 0);
  const databaseBytes = fs.existsSync(DATABASE_FILE) ? fs.statSync(DATABASE_FILE).size : 0;
  // The manifest size is already a conservative upper bound here: it includes
  // every compressed layer in each changed image even though Docker normally
  // reuses most layers from the running release. Counting it several times
  // blocks updates on small hosts without reflecting the actual pull delta.
  const imageWorkingBytes = imageDownloadBytes;
  // sqlite .backup and the resulting archive coexist until tar completes.
  const backupWorkingBytes = databaseBytes * 2 + 64 * 1024 * 1024;
  const requiredBytes = changed.length
    ? Math.ceil(imageWorkingBytes + backupWorkingBytes + UPDATE_DISK_RESERVE_BYTES)
    : 0;
  const disk = diskSpaceAt(CONFIG_DIR);
  return {
    ...disk,
    requiredBytes,
    imageDownloadBytes,
    backupWorkingBytes,
    sufficient: requiredBytes === 0 || disk.availableBytes >= requiredBytes,
  };
}

// docker manifest inspect omits image config labels. Fetch only the public
// GHCR config pinned by the manifest, never the layers or a mutable tag.
async function fetchGhcrChangelog(reference, digest) {
  const repository = reference.split('@')[0].replace(/:[^/:]+$/, '').match(/^ghcr\.io\/([a-z0-9._-]+\/[a-z0-9._-]+)$/)?.[1];
  if (!repository || !/^sha256:[a-f0-9]{64}$/.test(digest)) return {};
  const signal = AbortSignal.timeout(8000);
  const auth = await fetch(`https://ghcr.io/token?service=ghcr.io&scope=repository:${repository}:pull`, { signal });
  if (!auth.ok) return {};
  const { token } = await auth.json();
  if (!token) return {};
  const response = await fetch(`https://ghcr.io/v2/${repository}/blobs/${digest}`, {
    signal, headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) return {};
  const bytes = Buffer.from(await response.arrayBuffer());
  if ('sha256:' + crypto.createHash('sha256').update(bytes).digest('hex') !== digest) return {};
  return decodeImageChangelog(JSON.parse(bytes.toString('utf8')).config?.Labels?.['io.chatter.server.changelog-base64']);
}

function decodeImageChangelog(value) {
  if (!value) return {};
  try {
    const decoded = Buffer.from(`${value}`, 'base64').toString('utf8').trim();
    const parsed = JSON.parse(decoded);
    if (Array.isArray(parsed?.changes)) {
      return { en: parsed.changes.filter(change => typeof change === 'string' && change.trim()).map(change => change.trim()) };
    }
    if (!parsed?.changes || typeof parsed.changes !== 'object') return {};
    return Object.fromEntries(Object.entries(parsed.changes).flatMap(([locale, changes]) => {
      if (!Array.isArray(changes)) return [];
      return [[locale, changes.filter(change => typeof change === 'string' && change.trim()).map(change => change.trim())]];
    }));
  } catch {
    return {};
  }
}

async function inspectRunningService(service, profiles) {
  const profileArgs = profiles.flatMap(profile => ['--profile', profile]);
  const containerId = await runDocker(composeArgs(...profileArgs, 'ps', '-a', '-q', service), 30000);
  if (!containerId) return null;
  // A tag can move while its old container is still running, and BuildKit or
  // cleanup may already have removed the standalone image object. Container
  // inspect keeps the immutable image ID and copied config labels, so update
  // detection remains available even when `docker image inspect <old-id>` is not.
  const output = await runDocker([
    'inspect', '--format', '{{json .}}', containerId.split(/\r?\n/)[0],
  ], 30000, 0);
  const container = JSON.parse(output);
  let localImage;
  try {
    localImage = await inspectImage(container.Image);
  } catch {
    // Classic Docker may have removed the old image object; the container's
    // immutable config ID and copied labels still identify that running image.
  }
  const contentId = localImage
    ? await imageContentId(localImage, container.Config.Image)
    : `${container?.Image || ''}`;
  return {
    id: `${container?.Image || ''}`,
    contentId,
    revision: `${container?.Config?.Labels?.['org.opencontainers.image.revision'] || ''}`,
    changelog: decodeImageChangelog(container?.Config?.Labels?.['io.chatter.server.changelog-base64']),
  };
}

function shortImageHash(image) {
  if (!image) return '—';
  if (image.revision) return image.revision.slice(0, 7);
  return image.id.replace(/^sha256:/, '').slice(0, 12) || '—';
}

async function getServerUpdateInfoUnlocked({ pull = false, forcePull = false } = {}) {
  const cacheKey = `${currentImagePrefix()}:${currentImageTag()}`;
  const now = Date.now();
  const operation = readUpdateState();
  const operationActive = ['queued', 'pulling', 'backup', 'restarting'].includes(operation.status);
  const terminalChanged = ['complete', 'failed'].includes(operation.status)
    && serverUpdateSnapshotCache?.operationUpdatedAt !== operation.updatedAt;
  // Active operation: serve the cached snapshot instantly — full inspection is
  // slow and can outlast whole stages; the terminal transition re-inspects.
  if (!forcePull && serverUpdateSnapshotCache?.key === cacheKey
    && !terminalChanged
    && (operationActive || now - serverUpdateSnapshotCache.checkedAtMs < PULL_COOLDOWN_MS)) {
    return attachUpdateOperation(serverUpdateSnapshotCache.value);
  }
  const result = {
    supported: serverUpdatesSupported(),
    imageTag: currentImageTag(),
    installedHash: '—',
    latestHash: '—',
    available: false,
    changedServices: [],
    changelog: {},
    rebuiltFromSameCommit: false,
    checkedAt: null,
    operation: readUpdateState()
  };
  if (!result.supported) return result;
  const selection = await updateServiceSelection();
  const comparisons = await Promise.all(selection.releaseServices.map(async (service) => {
    const reference = selection.images[service];
    const [running, remote] = await Promise.all([
      inspectRunningService(service, selection.profiles),
      inspectRemoteImage(reference),
    ]);
    let latest = remote;
    // If this exact image was already downloaded, retain its labels so the
    // changelog remains available without downloading anything during check.
    try {
      const local = await inspectImage(reference);
      if (await imageContentId(local, reference) === remote.id) {
        latest = { ...remote, revision: local.revision, changelog: local.changelog };
      }
    } catch { /* the remote image is not downloaded yet */ }
    const changed = Boolean(running && latest.id && running.contentId !== latest.id);
    return { service, running, latest, changed };
  }));
  const manager = comparisons.find(item => item.service === 'chatter-manager');
  // Keep the operation identity stable before and after pulling the image.
  // Local image inspection may reveal a revision label that is unavailable in
  // the remote manifest; using it here would change latestHash mid-update and
  // make the admin panel treat the same operation as a new one.
  result.installedHash = shortImageHash({ id: manager?.running?.contentId || '', revision: '' });
  result.latestHash = shortImageHash({ id: manager?.latest?.id || '', revision: '' });
  result.changelog = manager?.latest?.changelog || {};
  result.changedServices = comparisons.filter(item => item.changed).map(item => item.service);
  result.available = result.changedServices.length > 0;
  if (result.available && manager && !Object.keys(result.changelog).length
      && manager.latest.configSize > 0 && manager.latest.configSize <= 1024 * 1024) {
    // Release notes are optional. A registry timeout must not block an update.
    result.changelog = await fetchGhcrChangelog(selection.images['chatter-manager'], manager.latest.id).catch(() => ({}));
  }
  result.rebuiltFromSameCommit = false;
  result.storage = buildUpdateStorageInfo(comparisons);
  if (pull) result.checkedAt = new Date().toISOString();
  serverUpdateSnapshotCache = { key: cacheKey, checkedAtMs: now, operationUpdatedAt: operation.updatedAt, value: { ...result, operation: undefined } };
  return attachUpdateOperation(result);
}

function attachUpdateOperation(snapshot) {
  // Operation identity is independent of the registry's current tag. A new
  // release must not erase the terminal result of an update being watched.
  return { ...snapshot, operation: readUpdateState() };
}

const lastCheckFile = path.join(CONFIG_DIR, 'server-update-check.json');
let savedCheckTime;
let managerVersion;
async function getServerUpdateInfo(options) {
  const result = await runDeploymentExclusive(() => getServerUpdateInfoUnlocked(options));
  const snapshot = serverUpdateSnapshotCache;
  if (result.supported && snapshot && snapshot.checkedAtMs !== savedCheckTime
      && !['queued', 'pulling', 'backup', 'restarting'].includes(result.operation.status)) {
    try {
      const { installedHash, latestHash, available, changedServices } = result;
      atomicWrite(lastCheckFile, JSON.stringify({ key: snapshot.key, checkedAt: new Date(snapshot.checkedAtMs).toISOString(),
        installedHash, latestHash, available, changedServices }));
      savedCheckTime = snapshot.checkedAtMs;
    } catch (error) { console.warn('[manager] could not cache update check:', error.message); }
  }
  return result;
}

async function launchServerUpdateHelper(targetHash, selection, rollbackSelection, updatedDeploymentFiles, targetImageId, operationId) {
  const managerImage = selection.images['chatter-manager'] || await currentManagerImageReference();
  const profileArgs = shellProfileArgs(selection.profiles);
  const listContainersCommand = [
    'docker', 'ps', '-a', '-q',
    '--filter', 'label=com.docker.compose.project=$COMPOSE_PROJECT_NAME'
  ].join(' ');
  // Stop the running services BEFORE recreating them. Otherwise the backend
  // keeps chatter.db open and the recreation step fails with "database is
  // being used by another connection" on servers with slow I/O. The helper
  // runs in a standalone container detached from the project, so it keeps
  // executing even after every service it stops has gone away.
  const stopCommand = [
    'docker', 'compose', '--project-name', '"$COMPOSE_PROJECT_NAME"',
    '--project-directory', '"$HOST_PROJECT_DIR"',
    '--env-file', '"$HOST_CONFIG_DIR/compose.env"',
    '-f', '"$HOST_PROJECT_DIR/docker-compose.yml"',
    ...profileArgs,
    'stop', ...selection.services
  ].join(' ');
  const composeCommand = [
    'docker', 'compose', '--project-name', '"$COMPOSE_PROJECT_NAME"',
    '--project-directory', '"$HOST_PROJECT_DIR"',
    '--env-file', '"$HOST_CONFIG_DIR/compose.env"',
    '-f', '"$HOST_PROJECT_DIR/docker-compose.yml"',
    ...profileArgs,
    'up', '-d', '--no-build', '--pull', 'never', '--force-recreate', '--remove-orphans', '--wait', '--wait-timeout', '180',
    ...selection.services
  ].join(' ');
  const managerContainerCommand = [
    'docker', 'compose', '--project-name', '"$COMPOSE_PROJECT_NAME"',
    '--project-directory', '"$HOST_PROJECT_DIR"',
    '--env-file', '"$HOST_CONFIG_DIR/compose.env"',
    '-f', '"$HOST_PROJECT_DIR/docker-compose.yml"',
    ...profileArgs,
    'ps', '-q', 'chatter-manager',
  ].join(' ');
  const rollbackProfileArgs = shellProfileArgs(rollbackSelection.profiles);
  const rollbackComposeCommand = [
    'docker', 'compose', '--project-name', '"$COMPOSE_PROJECT_NAME"',
    '--project-directory', '"$HOST_PROJECT_DIR"',
    '--env-file', '"$HOST_CONFIG_DIR/compose.env"',
    '-f', '"$HOST_PROJECT_DIR/docker-compose.yml"',
    ...rollbackProfileArgs,
    'up', '-d', '--no-build', '--pull', 'never', '--force-recreate', '--remove-orphans',
    ...rollbackSelection.services,
  ].join(' ');
  const restoreDeploymentCommands = updatedDeploymentFiles
    .map(relative => `restore_file ${JSON.stringify(relative)}`)
    .join('\n');
  const script = `set -eu
LOG_FILE="$HOST_CONFIG_DIR/server-update.log"
exec >> "$LOG_FILE" 2>&1
STEP=inspect_previous_images
log() { printf '%s %s\\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >> "$LOG_FILE"; }
restore_file() {
  RELATIVE="$1"
  PREVIOUS="$HOST_PROJECT_DIR/$RELATIVE.previous"
  TARGET="$HOST_PROJECT_DIR/$RELATIVE"
  if [ -f "$PREVIOUS" ]; then
    if cp "$PREVIOUS" "$TARGET"; then
      log "restored deployment file $RELATIVE"
    else
      log "could not restore deployment file $RELATIVE"
    fi
  fi
}
OLD_IMAGES=""
finish_update() {
  CODE=$?
  trap - EXIT
  if [ "$CODE" -eq 0 ]; then
    log "update to $TARGET_HASH: cleaning up old images"
    for ITEM in $OLD_IMAGES; do
      IMAGE_ID="\${ITEM%%|*}"
      if docker image rm "$IMAGE_ID" >> "$LOG_FILE" 2>&1; then
        log "removed old image $IMAGE_ID"
      else
        log "could not remove image $IMAGE_ID (still used by a container or shared)"
      fi
    done
    docker image prune -f >> "$LOG_FILE" 2>&1 || log "docker image prune failed"
    log "update to $TARGET_HASH complete"
    printf '{"status":"complete","operationId":"%s","targetHash":"%s","message":"server_update_complete","updatedAt":"%s"}\n' "$OPERATION_ID" "$TARGET_HASH" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$HOST_CONFIG_DIR/server-update.json.tmp"
    mv "$HOST_CONFIG_DIR/server-update.json.tmp" "$HOST_CONFIG_DIR/server-update.json"
  else
    log "update to $TARGET_HASH failed at $STEP (exit $CODE); restoring previous image tags and services"
    ${restoreDeploymentCommands}
    for ITEM in $OLD_IMAGES; do
      IMAGE_ID="\${ITEM%%|*}"
      IMAGE_REF="\${ITEM#*|}"
      docker image tag "$IMAGE_ID" "$IMAGE_REF" >> "$LOG_FILE" 2>&1 || log "could not restore tag $IMAGE_REF"
    done
    if ${rollbackComposeCommand}; then
      log "previous services restored after failed update"
    else
      log "automatic service recovery failed"
    fi
    docker image prune -f >> "$LOG_FILE" 2>&1 || log "docker image prune failed after update failure"
    printf '{"status":"failed","operationId":"%s","targetHash":"%s","message":"server_restart_failed:%s:%s","updatedAt":"%s"}\n' "$OPERATION_ID" "$TARGET_HASH" "$STEP" "$CODE" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$HOST_CONFIG_DIR/server-update.json.tmp"
    mv "$HOST_CONFIG_DIR/server-update.json.tmp" "$HOST_CONFIG_DIR/server-update.json"
  fi
  exit "$CODE"
}
trap finish_update EXIT
sleep 2
for CONTAINER_ID in $(${listContainersCommand}); do
  IMAGE_ID="$(docker inspect --format '{{.Image}}' "$CONTAINER_ID")"
  IMAGE_REF="$(docker inspect --format '{{.Config.Image}}' "$CONTAINER_ID")"
  OLD_IMAGES="$OLD_IMAGES $IMAGE_ID|$IMAGE_REF"
done
STEP=stop_services
${stopCommand}
STEP=start_services
${composeCommand}
STEP=verify_manager_image
MANAGER_CONTAINER_ID="$(${managerContainerCommand})"
if [ -z "$MANAGER_CONTAINER_ID" ]; then
  log "updated chatter-manager container was not found"
  exit 42
fi
MANAGER_IMAGE_ID="$(docker inspect --format '{{.Image}}' "$MANAGER_CONTAINER_ID")"
if [ "$MANAGER_IMAGE_ID" != "$TARGET_IMAGE_ID" ]; then
  log "chatter-manager image mismatch: expected $TARGET_IMAGE_ID, got $MANAGER_IMAGE_ID"
  exit 43
fi
log "verified chatter-manager image $TARGET_IMAGE_ID (content $TARGET_HASH)"`;
  await runDocker([
    'run', '--detach', '--rm', '--name', `chatter-server-updater-${Date.now()}`,
    '--entrypoint', '/bin/sh',
    '--env', `HOST_PROJECT_DIR=${HOST_PROJECT_DIR}`,
    '--env', `HOST_CONFIG_DIR=${HOST_CONFIG_DIR}`,
    '--env', `COMPOSE_PROJECT_NAME=${PROJECT_NAME}`,
    '--env', `TARGET_HASH=${targetHash}`,
    '--env', `TARGET_IMAGE_ID=${targetImageId}`,
    '--env', `OPERATION_ID=${operationId}`,
    '--volume', '/var/run/docker.sock:/var/run/docker.sock',
    '--volume', `${HOST_PROJECT_DIR}:${HOST_PROJECT_DIR}`,
    '--volume', `${HOST_CONFIG_DIR}:${HOST_CONFIG_DIR}`,
    managerImage, '-c', script
  ], 60000);
}

async function ensureSelectedImagesAvailable(selection) {
  const missingServices = [];
  for (const service of selection.services) {
    const image = selection.images[service];
    if (!image) throw new Error(`compose_image_missing:${service}`);
    try {
      await runDocker(['image', 'inspect', image], 30000, 0);
    } catch {
      missingServices.push(service);
    }
  }
  if (!missingServices.length) return;

  const profileArgs = selection.profiles.flatMap(profile => ['--profile', profile]);
  await runDocker(
    composeArgs(...profileArgs, 'pull', ...missingServices),
    60 * 60 * 1000,
  );
  for (const service of missingServices) {
    await runDocker(['image', 'inspect', selection.images[service]], 30000, 0);
  }
}

function assertUpdateStorage(storage) {
  const requiredBytes = Math.max(0, Number(storage?.requiredBytes) || 0);
  const { availableBytes } = diskSpaceAt(CONFIG_DIR);
  if (requiredBytes > 0 && availableBytes < requiredBytes) {
    throw new Error(`insufficient_disk_space:${availableBytes}:${requiredBytes}`);
  }
}

function assertBackupStorageAvailable() {
  const databaseBytes = fs.existsSync(DATABASE_FILE) ? fs.statSync(DATABASE_FILE).size : 0;
  const requiredBytes = databaseBytes * 2 + 64 * 1024 * 1024 + 256 * 1024 * 1024;
  const { availableBytes } = diskSpaceAt(CONFIG_DIR);
  if (availableBytes < requiredBytes) {
    throw new Error(`insufficient_disk_space:${availableBytes}:${requiredBytes}`);
  }
}

async function pullServerUpdateImages() {
  const targetManagerImage = `${currentImagePrefix()}-manager:${currentImageTag()}`;
  let updatedDeploymentFiles = [];
  try {
    await runDocker(['pull', targetManagerImage], 60 * 60 * 1000);
    updatedDeploymentFiles = await syncBundledDeploymentFiles(targetManagerImage);
    const selection = await updateServiceSelection();
    const profileArgs = selection.profiles.flatMap(profile => ['--profile', profile]);
    await runDocker(composeArgs(...profileArgs, 'pull', ...selection.releaseServices), 60 * 60 * 1000);
    // Keep the cache: the running operation serves it instantly, and its
    // terminal transition already invalidates it for the next idle check.
    return { selection, updatedDeploymentFiles };
  } catch (error) {
    const normalized = error instanceof Error ? error : new Error(`${error}`);
    normalized.updatedDeploymentFiles = updatedDeploymentFiles;
    throw normalized;
  }
}

function restoreDeploymentFiles(updatedDeploymentFiles) {
  for (const relative of updatedDeploymentFiles) {
    const target = path.join(HOST_PROJECT_DIR, relative);
    const previous = `${target}.previous`;
    if (fs.existsSync(previous)) fs.copyFileSync(previous, target);
  }
}

async function captureRollbackImages(selection) {
  const images = [];
  for (const service of selection.releaseServices) {
    const running = await inspectRunningService(service, selection.profiles);
    const reference = selection.images[service];
    if (running?.id && reference) images.push({ id: running.id, reference });
  }
  return images;
}

async function restoreImageTags(images) {
  for (const image of images) {
    await runDocker(['image', 'tag', image.id, image.reference], 30000);
  }
}

async function restartStoppedDataServices(selection) {
  const profileArgs = selection.profiles.flatMap(profile => ['--profile', profile]);
  const dataServices = selection.services.filter(service => service !== 'chatter-manager' && service !== 'admin-panel');
  if (!dataServices.length) return;
  await runDocker(composeArgs(...profileArgs, 'start', ...dataServices), 3 * 60 * 1000);
}

async function pruneDockerImagesBestEffort() {
  try {
    await runDocker(['image', 'prune', '-f'], 5 * 60 * 1000, 0);
  } catch (error) {
    console.error('[manager:server-update] docker image prune failed', error);
  }
}

async function performServerUpdate(snapshot, operationId) {
  let selection = null;
  let rollbackSelection = null;
  let rollbackImages = [];
  let updatedDeploymentFiles = [];
  let dataServicesStopped = false;
  let targetHash = snapshot.latestHash;
  try {
    assertUpdateStorage(snapshot.storage);
    selection = await updateServiceSelection();
    rollbackSelection = selection;
    rollbackImages = await captureRollbackImages(rollbackSelection);
    // Downloads begin only after the administrator confirmed the preflight.
    writeUpdateState({ status: 'pulling', targetHash: snapshot.latestHash, message: 'pulling_server_images' });
    const pulled = await pullServerUpdateImages();
    selection = pulled.selection;
    updatedDeploymentFiles = pulled.updatedDeploymentFiles;
    // Never stop a working installation until every image required by the
    // target Compose file is present locally. This also covers a release that
    // introduces a previously unseen service.
    await ensureSelectedImagesAvailable(selection);
    // Channel tags are mutable. A new build may be published after the
    // preflight manifest check but before (or during) the confirmed pull. From
    // this point on the operation must identify the immutable manager image
    // that was actually downloaded and will be used by Compose, not the stale
    // digest from the preflight snapshot.
    const pulledManagerReference = selection.images['chatter-manager'];
    if (!pulledManagerReference) throw new Error('manager_image_not_selected');
    const pulledManager = await inspectImage(pulledManagerReference);
    targetHash = shortImageHash({ id: await imageContentId(pulledManager, pulledManagerReference), revision: '' });
    writeUpdateState({ status: 'pulling', targetHash, message: 'pulling_server_images' });
    // Pulling may have consumed more space than the manifest estimate. Check
    // the backup workspace again before interrupting any running service.
    assertBackupStorageAvailable();
    writeUpdateState({ status: 'backup', targetHash, message: 'creating_backup' });
    // Stop the data services BEFORE taking the backup. The backend keeps
    // chatter.db open; running `sqlite3 .backup` against a live database on
    // slow-I/O hosts aborts with "database is locked" while the backend is
    // checkpointing its WAL. The manager itself is not stopped here (it owns
    // this update flow). Qdrant stays running so createBackup can capture its
    // memory snapshots after its writers stop. launchServerUpdateHelper then
    // recreates everything, including the manager, from a detached container.
    dataServicesStopped = true;
    await stopDataServicesForUpdate(selection);
    await createBackup({ includeUploads: false, source: 'automatic' });
    await pruneAutomaticBackups(getBackupSchedule().retention);
    writeUpdateState({ status: 'restarting', targetHash, message: 'restarting_server_services' });
    await launchServerUpdateHelper(targetHash, selection, rollbackSelection, updatedDeploymentFiles, pulledManager.id, operationId);
    // The detached helper now owns both restart and rollback.
    dataServicesStopped = false;
  } catch (error) {
    if (Array.isArray(error?.updatedDeploymentFiles)) updatedDeploymentFiles = error.updatedDeploymentFiles;
    try {
      restoreDeploymentFiles(updatedDeploymentFiles);
    } catch (restoreError) {
      console.error('[manager:server-update] failed to restore deployment files', restoreError);
    }
    try {
      await restoreImageTags(rollbackImages);
    } catch (restoreError) {
      console.error('[manager:server-update] failed to restore image tags', restoreError);
    }
    if (dataServicesStopped && rollbackSelection) {
      try {
        await restartStoppedDataServices(rollbackSelection);
      } catch (restartError) {
        console.error('[manager:server-update] failed to restart stopped services', restartError);
      }
    }
    await pruneDockerImagesBestEffort();
    writeUpdateState({ status: 'failed', targetHash, message: error.message || 'server_update_failed' });
    throw error;
  }
}

// Keep Qdrant available for the vector backup, and keep the manager and panel
// running while this update is prepared. The detached helper later recreates
// every selected service, including Qdrant and the manager.
async function stopDataServicesForUpdate(selection) {
  const profileArgs = selection.profiles.flatMap(profile => ['--profile', profile]);
  const dataServices = selection.services.filter(service =>
    service !== 'chatter-manager' && service !== 'admin-panel' && service !== 'qdrant');
  if (dataServices.length === 0) return;
  await runDocker(composeArgs(...profileArgs, 'stop', ...dataServices), 3 * 60 * 1000);
}

function runProcess(command, args, timeoutMs = 10 * 60 * 1000) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const append = (chunk) => {
      output += chunk.toString();
      if (output.length > 1024 * 1024) output = output.slice(-1024 * 1024);
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`${command} timed out`));
    }, timeoutMs);
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(output.trim());
      else reject(new Error(output.trim() || `${command} exited with code ${code}`));
    });
  });
}

async function pathSize(targetPath) {
  if (!fs.existsSync(targetPath)) return 0;
  try {
    const output = await runProcess('du', ['-sk', targetPath], 30000);
    return Math.max(0, Number.parseInt(output, 10) || 0) * 1024;
  } catch {
    return 0;
  }
}

function readMemoryInfo() {
  const values = {};
  try {
    for (const line of fs.readFileSync('/proc/meminfo', 'utf8').split(/\r?\n/)) {
      const match = line.match(/^([A-Za-z_()]+):\s+(\d+)\s+kB$/);
      if (match) values[match[1]] = Number(match[2]) * 1024;
    }
  } catch {
    return {
      total: os.totalmem(),
      available: os.freemem(),
      swapTotal: 0,
      swapFree: 0
    };
  }
  return {
    total: values.MemTotal || os.totalmem(),
    available: values.MemAvailable || values.MemFree || os.freemem(),
    swapTotal: values.SwapTotal || 0,
    swapFree: values.SwapFree || 0
  };
}

const cpuSnapshot = () => os.cpus().reduce((result, cpu) => {
  const total = Object.values(cpu.times).reduce((sum, value) => sum + value, 0);
  return { idle: result.idle + cpu.times.idle, total: result.total + total };
}, { idle: 0, total: 0 });

async function cpuUsagePercent() {
  const before = cpuSnapshot();
  await new Promise((resolve) => setTimeout(resolve, 120));
  const after = cpuSnapshot();
  const total = after.total - before.total;
  const idle = after.idle - before.idle;
  return total > 0 ? Math.max(0, Math.min(100, Math.round((1 - idle / total) * 1000) / 10)) : 0;
}

async function getSystemInfo() {
  const memory = readMemoryInfo();
  const disk = fs.statfsSync(DATA_DIR);
  const [cpuUsage, uploadsSize, backupsSize] = await Promise.all([
    cpuUsagePercent(),
    pathSize(UPLOADS_DIR),
    pathSize(BACKUPS_DIR)
  ]);
  const databaseSize = fs.existsSync(DATABASE_FILE) ? fs.statSync(DATABASE_FILE).size : 0;
  return {
    hostname: os.hostname(),
    platform: `${os.type()} ${os.release()}`,
    uptimeSeconds: Math.floor(os.uptime()),
    cpu: {
      model: os.cpus()[0]?.model || 'Unknown CPU',
      cores: os.cpus().length,
      usagePercent: cpuUsage,
      loadAverage: os.loadavg()
    },
    memory: {
      total: memory.total,
      used: Math.max(0, memory.total - memory.available),
      available: memory.available
    },
    swap: {
      total: memory.swapTotal,
      used: Math.max(0, memory.swapTotal - memory.swapFree),
      available: memory.swapFree
    },
    disk: {
      total: disk.blocks * disk.bsize,
      available: disk.bavail * disk.bsize,
      used: (disk.blocks - disk.bfree) * disk.bsize
    },
    storage: { databaseSize, uploadsSize, backupsSize }
  };
}

let metricsSaveCounter = 0;

async function collectMetricsSnapshot() {
  try {
    const info = await getSystemInfo();
    metricsHistory.push({
      ts: Date.now(),
      cpu: info.cpu.usagePercent,
      memUsed: info.memory.used,
      memTotal: info.memory.total,
      swapUsed: info.swap.used,
      swapTotal: info.swap.total,
      diskUsed: info.disk.used,
      diskTotal: info.disk.total,
    });
    if (metricsHistory.length > METRICS_MAX) metricsHistory.splice(0, metricsHistory.length - METRICS_MAX);
    // Persist every 10 snapshots (every 10 minutes)
    if (++metricsSaveCounter >= 10) {
      metricsSaveCounter = 0;
      atomicWrite(METRICS_FILE, `${JSON.stringify(metricsHistory)}\n`);
    }
  } catch (error) {
    console.error('[manager] metrics collection failed:', error.message);
  }
}

function downsample(arr, target) {
  if (arr.length <= target) return arr;
  const step = arr.length / target;
  const result = [];
  for (let i = 0; i < target; i++) {
    const slice = arr.slice(Math.floor(i * step), Math.floor((i + 1) * step));
    const avg = (field) => Math.round(slice.reduce((s, p) => s + p[field], 0) / slice.length);
    result.push({ ...slice[0], cpu: avg('cpu'), memUsed: avg('memUsed'), swapUsed: avg('swapUsed'), diskUsed: avg('diskUsed') });
  }
  return result;
}

const safeBackupName = (name) => /^chatter-[A-Za-z0-9._-]+\.tar\.gz$/.test(name) ? name : '';

async function readBackupManifest(filePath) {
  try {
    return JSON.parse(await runProcess('tar', ['-xOzf', filePath, 'manifest.json'], 30000));
  } catch {
    return null;
  }
}

function listBackups() {
  // Fast listing — only stat, no tar extraction. Manifest fields are loaded lazily by the frontend.
  const entries = fs.readdirSync(BACKUPS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && safeBackupName(entry.name));
  const backups = entries.map((entry) => {
    const filePath = path.join(BACKUPS_DIR, entry.name);
    const stat = fs.statSync(filePath);
    return {
      name: entry.name,
      size: stat.size,
      createdAt: stat.birthtime.toISOString(),
    };
  });
  return backups.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function qdrantBackupClient() {
  const env = parseEnv(BACKEND_ENV_FILE);
  return createQdrantBackup({
    url: env.QDRANT_URL || 'http://qdrant:6333',
    apiKey: env.QDRANT_API_KEY || '',
  });
}

async function memoryCollectionNames(database) {
  const tables = JSON.parse(await runProcess('sqlite3', ['-json', database,
    "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('vector_memory_collections','system_settings','memory_chunks')"]) || '[]');
  const names = new Set();
  const hasTable = name => tables.some(table => table.name === name);
  if (hasTable('vector_memory_collections')) {
    const rows = JSON.parse(await runProcess('sqlite3', ['-json', database, 'SELECT collection_name FROM vector_memory_collections']) || '[]');
    for (const row of rows) names.add(row.collection_name);
  }
  if (hasTable('system_settings')) {
    const rows = JSON.parse(await runProcess('sqlite3', ['-json', database,
      "SELECT value_json FROM system_settings WHERE key='vector_memory_settings'"]) || '[]');
    if (rows.length) names.add(JSON.parse(rows[0].value_json).activeCollection);
  }
  if (!names.size && hasTable('memory_chunks'))
    names.add(parseEnv(BACKEND_ENV_FILE).QDRANT_COLLECTION || 'chatter_memory');
  return [...names];
}

async function createBackup({ includeUploads = false, includeConfiguration = false, source = 'manual' } = {}) {
  if (!fs.existsSync(DATABASE_FILE)) throw new Error('Chatter database was not found');
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const timestamp = createdAt.replace(/[:.]/g, '-');
  const suffix = includeUploads ? 'full' : 'database';
  const name = `chatter-${timestamp}-${suffix}.tar.gz`;
  const tempDir = path.join(BACKUPS_DIR, `.tmp-${id}`);
  const tempArchive = path.join(BACKUPS_DIR, `.tmp-${id}.tar.gz`);
  const destination = path.join(BACKUPS_DIR, name);
  fs.mkdirSync(tempDir, { recursive: true, mode: 0o700 });
  try {
    const databaseCopy = path.join(tempDir, 'database.sqlite');
    await runProcess('sqlite3', [DATABASE_FILE, `.backup '${databaseCopy.replace(/'/g, "''")}'`]);
    const qdrant = await qdrantBackupClient().capture(tempDir, await memoryCollectionNames(databaseCopy));
    const hasUploads = includeUploads && fs.existsSync(UPLOADS_DIR);
    const configurationFiles = includeConfiguration
      ? BACKUP_CONFIG_FILES.filter((file) => fs.existsSync(path.join(CONFIG_DIR, file)))
      : [];
    if (configurationFiles.length) {
      const configBackupDir = path.join(tempDir, 'config');
      fs.mkdirSync(configBackupDir, { recursive: true, mode: 0o700 });
      for (const file of configurationFiles) {
        fs.copyFileSync(path.join(CONFIG_DIR, file), path.join(configBackupDir, file));
        fs.chmodSync(path.join(configBackupDir, file), 0o600);
      }
    }
    const manifest = {
      format: 'chatter-backup',
      schemaVersion: 2,
      createdAt,
      version: process.env.CHATTER_IMAGE_TAG || 'local',
      includesUploads: hasUploads,
      includesConfiguration: configurationFiles.length > 0,
      configurationFiles,
      includesMemoryVectors: true,
      qdrant,
      source: source === 'automatic' ? 'automatic' : 'manual'
    };
    fs.writeFileSync(path.join(tempDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
    const tarArgs = ['-czf', tempArchive, '-C', tempDir, 'manifest.json', 'database.sqlite'];
    if (qdrant.collections.length) tarArgs.push('qdrant');
    if (configurationFiles.length) tarArgs.push('config');
    if (hasUploads) {
      fs.symlinkSync(UPLOADS_DIR, path.join(tempDir, 'uploads'), 'dir');
      tarArgs[0] = '-chzf';
      tarArgs.push('uploads');
    }
    fs.writeFileSync(tempArchive, '', { mode: 0o600 });
    await runProcess('tar', tarArgs, 60 * 60 * 1000);
    fs.renameSync(tempArchive, destination);
    fs.chmodSync(destination, 0o600);
    return (await listBackups()).find((backup) => backup.name === name);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
    fs.rmSync(tempArchive, { force: true });
  }
}

function getBackupSchedule() {
  const stored = loadJson(BACKUP_SCHEDULE_FILE, {});
  return {
    frequency: ['daily', 'weekly'].includes(stored.frequency) ? stored.frequency : 'off',
    includeUploads: stored.includeUploads === true,
    retention: Math.min(100, Math.max(1, Number.parseInt(stored.retention, 10) || 7)),
    lastRunAt: typeof stored.lastRunAt === 'string' ? stored.lastRunAt : ''
  };
}

function saveBackupSchedule(input) {
  const current = getBackupSchedule();
  const schedule = {
    frequency: ['daily', 'weekly'].includes(input.frequency) ? input.frequency : 'off',
    includeUploads: input.includeUploads === true,
    retention: Math.min(100, Math.max(1, Number.parseInt(input.retention, 10) || 7)),
    lastRunAt: current.lastRunAt
  };
  atomicWrite(BACKUP_SCHEDULE_FILE, `${JSON.stringify(schedule, null, 2)}\n`);
  return schedule;
}

async function pruneAutomaticBackups(retention) {
  const automatic = [];
  for (const backup of await listBackups()) {
    const manifest = await readBackupManifest(path.join(BACKUPS_DIR, backup.name));
    if (manifest?.source === 'automatic' && !backup.name.endsWith('-imported.tar.gz')) automatic.push(backup);
  }
  for (const backup of automatic.slice(retention)) fs.rmSync(path.join(BACKUPS_DIR, backup.name), { force: true });
}

async function runScheduledBackupIfDue() {
  const schedule = getBackupSchedule();
  if (schedule.frequency === 'off' || backupPromise || serverUpdateInProgress()) return;
  const interval = schedule.frequency === 'weekly' ? 7 * 86400000 : 86400000;
  const lastRun = Date.parse(schedule.lastRunAt) || 0;
  if (Date.now() - lastRun < interval) return;
  backupPromise = createBackup({ includeUploads: schedule.includeUploads, source: 'automatic' })
    .then(async (backup) => {
      const updated = { ...schedule, lastRunAt: new Date().toISOString() };
      atomicWrite(BACKUP_SCHEDULE_FILE, `${JSON.stringify(updated, null, 2)}\n`);
      await pruneAutomaticBackups(schedule.retention);
      return backup;
    })
    .catch((error) => { console.error('[backups]', error.message); })
    .finally(() => { backupPromise = null; });
  await backupPromise;
}

async function sqliteQuickCheck(filePath) {
  const output = await runProcess('sqlite3', [filePath, 'PRAGMA quick_check;'], 2 * 60 * 1000);
  if (output.trim() !== 'ok') throw new Error(`SQLite integrity check failed: ${output || 'unknown error'}`);
}

async function inspectBackupArchive(filePath, extractDir) {
  const names = `${await runProcess('tar', ['-tzf', filePath], 2 * 60 * 1000)}`.split(/\r?\n/).filter(Boolean);
  const verbose = `${await runProcess('tar', ['-tvzf', filePath], 2 * 60 * 1000)}`.split(/\r?\n/).filter(Boolean);
  if (names.length === 0 || names.length !== verbose.length) throw new Error('Backup archive is empty or invalid');
  for (let index = 0; index < names.length; index += 1) {
    const name = names[index].replace(/^\.\//, '');
    const normalized = path.posix.normalize(name);
    const allowedConfig = name === 'config' || name === 'config/' || BACKUP_CONFIG_FILES.some((file) => name === `config/${file}`);
    const allowed = name === 'manifest.json' || name === 'database.sqlite' || name === 'uploads' || name.startsWith('uploads/') ||
      name === 'qdrant' || name === 'qdrant/' || snapshotPattern.test(name) || allowedConfig;
    if (!allowed || name.includes('\\') || normalized.startsWith('../') || path.posix.isAbsolute(name)) throw new Error('Backup archive contains an unsafe path');
    if (!['-', 'd'].includes(verbose[index][0])) throw new Error('Backup archive contains unsupported links or special files');
  }
  if (!names.some((name) => name.replace(/^\.\//, '') === 'manifest.json') || !names.some((name) => name.replace(/^\.\//, '') === 'database.sqlite')) {
    throw new Error('Backup archive must contain manifest.json and database.sqlite');
  }
  fs.mkdirSync(extractDir, { recursive: true, mode: 0o700 });
  await runProcess('tar', ['-xzf', filePath, '-C', extractDir], 60 * 60 * 1000);
  const manifest = loadJson(path.join(extractDir, 'manifest.json'), null);
  if (manifest?.format !== 'chatter-backup' || ![1, 2].includes(manifest?.schemaVersion)) throw new Error('Unsupported Chatter backup format');
  if (manifest.schemaVersion === 2 && (manifest.includesMemoryVectors !== true || !manifest.qdrant))
    throw new Error('Backup is missing its Qdrant manifest');
  await validateQdrantBackup(extractDir, manifest.qdrant);
  await sqliteQuickCheck(path.join(extractDir, 'database.sqlite'));
  return manifest;
}

function receiveUpload(req, destination) {
  return new Promise((resolve, reject) => {
    const declaredSize = Number(req.headers['content-length'] || 0);
    if (declaredSize > MAX_BACKUP_UPLOAD_BYTES) return reject(new Error('Backup file is too large'));
    const output = fs.createWriteStream(destination, { flags: 'wx', mode: 0o600 });
    let size = 0;
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      output.destroy();
      fs.rmSync(destination, { force: true });
      reject(error);
    };
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BACKUP_UPLOAD_BYTES) {
        fail(new Error('Backup file is too large'));
        req.destroy();
      }
    });
    req.on('error', fail);
    req.on('aborted', () => fail(new Error('Backup upload was interrupted')));
    output.on('error', fail);
    output.on('finish', () => {
      if (settled) return;
      settled = true;
      if (size === 0) return reject(new Error('Backup file is empty'));
      resolve(size);
    });
    req.pipe(output);
  });
}

async function importBackup(uploadPath, originalName) {
  const createdAt = new Date().toISOString();
  const timestamp = createdAt.replace(/[:.]/g, '-');
  const lowerName = originalName.toLowerCase();
  const destination = path.join(BACKUPS_DIR, `chatter-${timestamp}-imported.tar.gz`);
  const tempDir = path.join(BACKUPS_DIR, `.import-${crypto.randomUUID()}`);
  try {
    if (lowerName.endsWith('.tar.gz') || lowerName.endsWith('.tgz')) {
      const manifest = await inspectBackupArchive(uploadPath, tempDir);
      fs.writeFileSync(path.join(tempDir, 'manifest.json'), `${JSON.stringify({ ...manifest, source: 'manual', importedAt: createdAt }, null, 2)}\n`, { mode: 0o600 });
      const tarArgs = ['-czf', destination, '-C', tempDir, 'manifest.json', 'database.sqlite'];
      if (fs.existsSync(path.join(tempDir, 'uploads'))) tarArgs.push('uploads');
      if (fs.existsSync(path.join(tempDir, 'config'))) tarArgs.push('config');
      if (manifest.qdrant?.collections.length) tarArgs.push('qdrant');
      await runProcess('tar', tarArgs, 60 * 60 * 1000);
    } else if (lowerName.endsWith('.db') || lowerName.endsWith('.sqlite') || lowerName.endsWith('.sqlite3')) {
      await sqliteQuickCheck(uploadPath);
      fs.mkdirSync(tempDir, { recursive: true, mode: 0o700 });
      fs.copyFileSync(uploadPath, path.join(tempDir, 'database.sqlite'));
      const manifest = {
        format: 'chatter-backup', schemaVersion: 1, createdAt,
        version: 'imported', includesUploads: false, source: 'manual'
      };
      fs.writeFileSync(path.join(tempDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
      await runProcess('tar', ['-czf', destination, '-C', tempDir, 'manifest.json', 'database.sqlite']);
    } else throw new Error('Use a .db, .sqlite, .sqlite3, .tar.gz or .tgz file');
    return (await listBackups()).find((backup) => backup.name === path.basename(destination));
  } catch (error) {
    fs.rmSync(destination, { force: true });
    throw error;
  } finally {
    fs.rmSync(uploadPath, { force: true });
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

async function stopDataServices() {
  await runDocker(composeArgs('--profile', 'telegram', '--profile', 'notes', 'stop', 'telegram-bot', 'webapp-notes', 'backend'), 3 * 60 * 1000);
}

// Docker orchestration stays here; durable rotation/recovery lives in its own module.
async function runningSecretEnvironment(service) {
  const id = await runDocker(composeArgs('--profile', '*', 'ps', '--status', 'running', '-q', service), 30000);
  if (!id) {
    if (service === 'backend') throw new Error('backend_not_running');
    return null;
  }
  if (id.split(/\r?\n/).length !== 1) throw new Error('running_secret_config_mismatch');
  // Never log .Config.Env: it contains secrets. Only equality is exposed.
  return containerEnvironment(JSON.parse(await runDocker(['inspect', '--format', '{{json .Config.Env}}', id], 30000, 0)));
}
function validateRotationEncryption() {
  const env = parseEnv(BACKEND_ENV_FILE);
  return runDocker(composeArgs('run', '--rm', '--no-deps', '-T', '--user', '0', '--entrypoint', 'node', 'backend', '/app/scripts/rotate-encryption.cjs'), 10 * 60 * 1000, 20000,
    JSON.stringify({ file: '/data/chatter.db', oldKey: env.ENCRYPTION_KEY, newKey: env.ENCRYPTION_KEY,
      overrides: { DEVOPS_ENCRYPTION_KEY: env.DEVOPS_ENCRYPTION_KEY, MAP_PINS_ENCRYPTION_KEY: env.MAP_PINS_ENCRYPTION_KEY }, verifyOnly: true })).then(JSON.parse);
}
let rotationDrainOwned = false;
const secretRotation = createSecretRotation({
  configDir: CONFIG_DIR, dataDir: DATA_DIR, atomicWrite, parseEnv,
  updateEnv: updateEnvFileValue,
  exclusive: runDeploymentExclusive,
  preflight: async (kind) => {
    rotationDrainOwned = false;
    // Let already-authorized admin requests finish before taking env snapshots.
    const deadline = Date.now() + 10000;
    while (activeApiRequests > 0) {
      if (Date.now() > deadline) throw new Error('admin_requests_busy');
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    const backend = parseEnv(BACKEND_ENV_FILE);
    assertSecretEnvironment(backend, await runningSecretEnvironment('backend'));
    const config = JSON.parse(await runDocker(composeArgs('--profile', '*', 'config', '--format', 'json'), 30000, 0));
    for (const name of ['API_JWT_SECRET', 'BACKEND_INTERNAL_TOKEN', 'ENCRYPTION_KEY', 'DEVOPS_ENCRYPTION_KEY', 'MAP_PINS_ENCRYPTION_KEY']) {
      if (`${config.services?.backend?.environment?.[name] || ''}` !== `${backend[name] || ''}`) throw new Error('backend_secret_env_override');
    }
    const telegram = parseEnv(TELEGRAM_ENV_FILE);
    for (const service of ['telegram-bot', 'webapp-notes']) {
      if (config.services?.[service] && `${config.services[service].environment?.BACKEND_INTERNAL_TOKEN || ''}` !== `${telegram.BACKEND_INTERNAL_TOKEN || ''}`) throw new Error('internal_token_env_override');
      const running = await runningSecretEnvironment(service);
      if (running) assertSecretEnvironment(telegram, running, ['BACKEND_INTERNAL_TOKEN']);
    }
    if (config.services?.backend?.command && JSON.stringify(config.services.backend.command) !== JSON.stringify(['node', 'scripts/start.cjs'])) throw new Error('backend_start_command_override');
    const size = fs.statSync(DATABASE_FILE).size + (fs.existsSync(DATABASE_FILE + '-wal') ? fs.statSync(DATABASE_FILE + '-wal').size : 0);
    for (const directory of [DATA_DIR, CONFIG_DIR, BACKUPS_DIR]) {
      if (diskSpaceAt(directory).availableBytes < size * 3 + 64 * 1024 * 1024) throw new Error('not_enough_space_for_secret_rotation');
    }
    const probe = JSON.parse(await runDocker(composeArgs('run', '--rm', '--no-deps', '-T', '--entrypoint', 'node', 'backend', '/app/scripts/rotate-encryption.cjs', '--probe'), 60000));
    if (probe.version !== 1) throw new Error('backend_rotation_helper_missing');
    await validateRotationEncryption();
    // Use the existing generation drain, without silently aborting user replies.
    const drain = await backendInternalRequest('/internal/admin/update/prepare');
    if (drain.preparing || drain.activeUsers > 0) throw new Error('active_generations_try_later');
    rotationDrainOwned = true;
    await backendInternalRequest('/internal/admin/update/prepare', { method: 'POST', body: JSON.stringify({ action: 'prepare' }) });
    const prepared = await backendInternalRequest('/internal/admin/update/prepare');
    if (prepared.activeUsers > 0) {
      await backendInternalRequest('/internal/admin/update/prepare', { method: 'POST', body: JSON.stringify({ action: 'cancel' }) });
      rotationDrainOwned = false;
      throw new Error('active_generations_try_later');
    }
  },
  cancelPrepare: async () => {
    if (!rotationDrainOwned) return;
    await backendInternalRequest('/internal/admin/update/prepare', { method: 'POST', body: JSON.stringify({ action: 'cancel' }) });
    rotationDrainOwned = false;
  },
  services: async () => {
    const running = await runDocker(composeArgs('--profile', '*', 'ps', '--status', 'running', '--services'), 30000);
    return running.split(/\r?\n/).filter(service => ['backend', 'telegram-bot', 'webapp-notes'].includes(service));
  },
  stop: async (services) => {
    await runDocker(composeArgs('--profile', '*', 'stop', '--timeout', '60', ...services), 3 * 60 * 1000);
    const running = await runDocker(composeArgs('--profile', '*', 'ps', '--status', 'running', '--services'), 30000);
    if (running.split(/\r?\n/).some(service => services.includes(service))) throw new Error('data_services_not_stopped');
  },
  restart: services => runDocker(composeArgs('--profile', '*', 'up', '-d', '--no-build', '--no-deps', '--pull', 'never', '--force-recreate', '--wait', '--wait-timeout', '120', ...services), 4 * 60 * 1000),
  check: async () => { await backendInternalRequest('/internal/admin/model-settings', { timeoutMs: 15000 }); },
  validate: validateRotationEncryption,
  snapshot: destination => runProcess('sqlite3', [DATABASE_FILE, `.backup '${destination.replace(/'/g, "''")}'`]),
  backup: () => createBackup({ includeConfiguration: true }),
  transform: (file, oldKey, newKey, backend, verifyOnly = false) => {
    const containerFile = '/data/' + path.basename(file);
    const overrides = { DEVOPS_ENCRYPTION_KEY: backend.DEVOPS_ENCRYPTION_KEY, MAP_PINS_ENCRYPTION_KEY: backend.MAP_PINS_ENCRYPTION_KEY };
    return runDocker(composeArgs('run', '--rm', '--no-deps', '-T', '--user', '0', '--entrypoint', 'node', 'backend', '/app/scripts/rotate-encryption.cjs'), 10 * 60 * 1000, 20000,
      JSON.stringify({ file: containerFile, oldKey, newKey, overrides, verifyOnly })).then(JSON.parse);
  },
});

function setOwnershipRecursive(targetPath, uid, gid) {
  const stat = fs.lstatSync(targetPath);
  if (stat.isDirectory()) {
    for (const entry of fs.readdirSync(targetPath)) {
      setOwnershipRecursive(path.join(targetPath, entry), uid, gid);
    }
  }
  if (stat.isSymbolicLink()) fs.lchownSync(targetPath, uid, gid);
  else fs.chownSync(targetPath, uid, gid);
}

async function restoreBackup(name) {
  const safeName = safeBackupName(name);
  const archivePath = safeName ? path.join(BACKUPS_DIR, safeName) : '';
  if (!archivePath || !fs.existsSync(archivePath)) throw new Error('Backup was not found');
  const id = crypto.randomUUID();
  const extractDir = path.join(BACKUPS_DIR, `.restore-${id}`);
  const oldDatabase = path.join(DATA_DIR, `.restore-old-${id}.sqlite`);
  const newDatabase = path.join(DATA_DIR, `.restore-new-${id}.sqlite`);
  const oldUploads = path.join(DATA_DIR, `.restore-old-uploads-${id}`);
  const newUploads = path.join(DATA_DIR, `.restore-new-uploads-${id}`);
  const qdrantClient = qdrantBackupClient();
  const qdrantRollbackDir = path.join(extractDir, 'before-restore');
  const previousConfiguration = new Map();
  let previousVectors;
  let incomingVectors;
  let vectorsChanged = false;
  let preserveRecovery = false;
  let databaseMoved = false;
  let uploadsMoved = false;
  try {
    const manifest = await inspectBackupArchive(archivePath, extractDir);
    await createBackup({ includeUploads: Boolean(manifest.includesUploads), includeConfiguration: Boolean(manifest.includesConfiguration), source: 'manual' });
    await stopDataServices();
    if (manifest.qdrant) {
      incomingVectors = manifest.qdrant;
      previousVectors = await qdrantClient.capture(qdrantRollbackDir, [
        ...incomingVectors.collections.map(entry => entry.name),
        ...(incomingVectors.absentCollections ?? []),
      ]);
    }

    const databaseOwner = fs.statSync(fs.existsSync(DATABASE_FILE) ? DATABASE_FILE : DATA_DIR);
    fs.copyFileSync(path.join(extractDir, 'database.sqlite'), newDatabase);
    if (fs.existsSync(DATABASE_FILE)) { fs.renameSync(DATABASE_FILE, oldDatabase); databaseMoved = true; }
    fs.renameSync(newDatabase, DATABASE_FILE);
    fs.chownSync(DATABASE_FILE, databaseOwner.uid, databaseOwner.gid);
    fs.chmodSync(DATABASE_FILE, 0o600);
    fs.rmSync(`${DATABASE_FILE}-wal`, { force: true });
    fs.rmSync(`${DATABASE_FILE}-shm`, { force: true });

    if (manifest.includesUploads && fs.existsSync(path.join(extractDir, 'uploads'))) {
      const uploadsOwner = fs.statSync(fs.existsSync(UPLOADS_DIR) ? UPLOADS_DIR : DATA_DIR);
      fs.cpSync(path.join(extractDir, 'uploads'), newUploads, { recursive: true });
      if (fs.existsSync(UPLOADS_DIR)) { fs.renameSync(UPLOADS_DIR, oldUploads); uploadsMoved = true; }
      fs.renameSync(newUploads, UPLOADS_DIR);
      setOwnershipRecursive(UPLOADS_DIR, uploadsOwner.uid, uploadsOwner.gid);
    }

    if (incomingVectors) {
      vectorsChanged = true;
      await qdrantClient.restore(extractDir, incomingVectors);
    }

    if (manifest.includesConfiguration && fs.existsSync(path.join(extractDir, 'config'))) {
      for (const file of BACKUP_CONFIG_FILES) {
        const source = path.join(extractDir, 'config', file);
        if (!fs.existsSync(source)) continue;
        const current = path.join(CONFIG_DIR, file);
        previousConfiguration.set(current, fs.existsSync(current) ? fs.readFileSync(current) : null);
        atomicWrite(current, fs.readFileSync(source), 0o600);
      }
    }

    await applyConfiguration();
    // Cleanup failures must not roll back vectors after the previous SQLite was deleted.
    try {
      fs.rmSync(oldDatabase, { force: true });
      fs.rmSync(oldUploads, { recursive: true, force: true });
    } catch (error) { console.error('[backups] restore cleanup:', error.message); }
    return { ok: true };
  } catch (error) {
    try {
      // A failed service restart may already have started a backend against the restored data.
      if (databaseMoved) await stopDataServices();
      if (databaseMoved && fs.existsSync(oldDatabase)) {
        fs.rmSync(DATABASE_FILE, { force: true });
        fs.renameSync(oldDatabase, DATABASE_FILE);
      }
      if (uploadsMoved && fs.existsSync(oldUploads)) {
        fs.rmSync(UPLOADS_DIR, { recursive: true, force: true });
        fs.renameSync(oldUploads, UPLOADS_DIR);
      }
      for (const [file, content] of previousConfiguration) {
        if (content === null) fs.rmSync(file, { force: true });
        else atomicWrite(file, content, 0o600);
      }
      if (vectorsChanged)
        await qdrantClient.restore(qdrantRollbackDir, previousVectors);
    } catch (rollbackError) {
      preserveRecovery = true;
      throw new Error(`Backup restore failed (${error.message}) and rollback failed (${rollbackError.message}). Recovery files retained in ${extractDir}.`);
    }
    try { await applyConfiguration(); } catch {}
    throw error;
  } finally {
    if (!preserveRecovery) fs.rmSync(extractDir, { recursive: true, force: true });
    fs.rmSync(newDatabase, { force: true });
    fs.rmSync(newUploads, { recursive: true, force: true });
  }
}

async function removeServices(profile, services) {
  await runDocker(composeArgs('--profile', profile, 'rm', '-s', '-f', ...services), 2 * 60 * 1000);
}

async function pullServices(profile, services) {
  if (process.env.CHATTER_PULL_IMAGES !== '1') return;
  await runDocker(composeArgs('--profile', profile, 'pull', ...services));
}

async function applyConfiguration() {
  const settings = loadSettings();
  await runDocker(composeArgs('up', '-d', '--no-build', '--force-recreate', 'backend'));
  if (settings.telegramEnabled) {
    await pullServices('telegram', ['telegram-bot']);
    await runDocker(composeArgs('--profile', 'telegram', 'up', '-d', '--no-build', 'telegram-bot'));
  } else await removeServices('telegram', ['telegram-bot']);
  if (settings.notesEnabled) {
    await pullServices('notes', ['webapp-notes']);
    await runDocker(composeArgs('--profile', 'notes', 'up', '-d', '--no-build', 'webapp-notes'));
  } else await removeServices('notes', ['webapp-notes']);
  if (settings.voiceMode === 'local') {
    await pullServices('voice', ['voice']);
    await runDocker(composeArgs('--profile', 'voice', 'up', '-d', '--no-build', 'voice'));
  } else await removeServices('voice', ['voice']);
}

async function getServiceStatus() {
  try {
    const output = await runDocker(composeArgs(
      '--profile', 'telegram',
      '--profile', 'notes',
      '--profile', 'voice',
      '--profile', 'admin',
      'ps', '-a',
      '--format', '{{.Service}}\t{{.Name}}\t{{.State}}\t{{.Health}}\t{{.Status}}'
    ), 30000);
    if (!output) return [];
    return output.split(/\r?\n/).filter(Boolean).map((line) => {
      const [service = '', name = '', state = '', health = '', ...statusParts] = line.split('\t');
      return { service, name, state: state.toLowerCase(), health: health.toLowerCase(), status: statusParts.join('\t') };
    });
  } catch (error) {
    return [{ service: 'docker', state: 'error', status: error.message }];
  }
}

const LOG_SERVICES = {
  backend: ['backend'],
  telegram: ['telegram-bot'],
  notes: ['webapp-notes'],
  voice: ['voice'],
  manager: ['chatter-manager'],
  admin: ['admin-panel']
};

const CONTROLLED_SERVICES = {
  backend: { profile: null },
  'telegram-bot': { profile: 'telegram' },
  'webapp-notes': { profile: 'notes' },
  voice: { profile: 'voice' }
};

async function controlService(service, action) {
  const config = CONTROLLED_SERVICES[service];
  if (!config) throw new Error('unknown_service');
  if (!['start', 'stop', 'restart'].includes(action)) throw new Error('unknown_service_action');
  const profileArgs = config.profile ? ['--profile', config.profile] : [];
  const changedSettings = {};
  let hasVoiceToken;
  if (service === 'voice' && action !== 'restart') {
    const enabled = action === 'start';
    const backendEnv = parseEnv(BACKEND_ENV_FILE);
    const voiceEnv = parseEnv(VOICE_ENV_FILE);
    const voiceToken = voiceEnv.VOICE_TRANSCRIBE_TOKEN || backendEnv.VOICE_TRANSCRIBE_TOKEN || randomSecret(32);
    backendEnv.BACKEND_VOICE_API_ENABLED = enabled ? '1' : '0';
    backendEnv.VOICE_TRANSCRIBE_URL = enabled ? 'http://voice:3030/api/voice' : '';
    backendEnv.VOICE_TRANSCRIBE_TOKEN = enabled ? voiceToken : '';
    voiceEnv.VOICE_TRANSCRIBE_TOKEN = voiceToken;
    hasVoiceToken = Boolean(voiceToken);
    writeEnv(BACKEND_ENV_FILE, backendEnv);
    writeEnv(VOICE_ENV_FILE, voiceEnv);
  }
  if (action === 'start') {
    await runDocker(composeArgs(...profileArgs, 'up', '-d', '--no-build', service), 5 * 60 * 1000);
  } else if (action === 'restart') {
    // A plain `docker restart` reuses the existing container and never picks
    // up changes from the private env files. Recreate the container so the
    // service sees the current configuration after a single click.
    await runDocker(composeArgs(...profileArgs, 'up', '-d', '--no-build', '--force-recreate', service), 5 * 60 * 1000);
  } else {
    await runDocker(composeArgs(...profileArgs, action, service), 5 * 60 * 1000);
  }
  if (service === 'voice' && action !== 'restart') {
    await runDocker(composeArgs('up', '-d', '--no-build', '--force-recreate', 'backend'), 5 * 60 * 1000);
  }
  if (action !== 'restart') {
    const running = action === 'start';
    const settings = loadSettings();
    if (service === 'telegram-bot') changedSettings.telegramEnabled = running;
    if (service === 'webapp-notes') changedSettings.notesEnabled = running;
    if (service === 'voice') changedSettings.voiceMode = running ? 'local' : 'off';
    Object.assign(settings, changedSettings);
    settings.updatedAt = new Date().toISOString();
    atomicWrite(SETTINGS_FILE, `${JSON.stringify(settings, null, 2)}\n`);
  }
  if (hasVoiceToken !== undefined) changedSettings.hasVoiceToken = hasVoiceToken;
  return { ok: true, service, action, changedSettings };
}

function redactLogLine(line) {
  return `${line}`
    .replace(/\b\d{6,12}:[A-Za-z0-9_-]{30,}\b/g, '[REDACTED_TELEGRAM_TOKEN]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\b(sk|sk-or-v1|pcsk|pplx)-[A-Za-z0-9_-]{16,}\b/gi, '[REDACTED_API_KEY]')
    .replace(/\bAIza[A-Za-z0-9_-]{30,}\b/g, '[REDACTED_API_KEY]')
    .replace(/([?&](?:token|api_key|key)=)[^&\s]+/gi, '$1[REDACTED]');
}

function streamDockerLogs(req, res, service, tail) {
  if (activeLogStreams >= 3) return sendJson(res, 429, { error: 'too_many_log_streams' });
  const selectedServices = service === 'all' ? Object.values(LOG_SERVICES).flat() : LOG_SERVICES[service];
  if (!selectedServices) return sendJson(res, 400, { error: 'unknown_log_service' });
  activeLogStreams += 1;
  securityHeaders(res);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.write(`event: ready\ndata: ${JSON.stringify({ service, tail })}\n\n`);

  const args = composeArgs(
    '--profile', 'telegram', '--profile', 'notes', '--profile', 'voice', '--profile', 'admin',
    'logs', '--follow', '--timestamps', '--tail', String(tail), '--no-color', ...selectedServices
  );
  const child = spawn(DOCKER_BIN, args, {
    cwd: PROJECT_DIR,
    env: { ...process.env, BACKEND_ENV_FILE, TELEGRAM_ENV_FILE, VOICE_ENV_FILE },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let buffer = '';
  let closed = false;
  const sendChunk = (chunk) => {
    buffer += chunk.toString('utf8');
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    for (const line of lines) if (line) res.write(`data: ${JSON.stringify({ line: redactLogLine(line) })}\n\n`);
  };
  child.stdout.on('data', sendChunk);
  child.stderr.on('data', sendChunk);
  child.on('error', (error) => {
    if (!closed) res.write(`event: stream-error\ndata: ${JSON.stringify({ error: error.message })}\n\n`);
  });
  child.on('close', (code) => {
    if (buffer && !closed) res.write(`data: ${JSON.stringify({ line: redactLogLine(buffer) })}\n\n`);
    if (!closed) {
      res.write(`event: ended\ndata: ${JSON.stringify({ code })}\n\n`);
      res.end();
    }
  });
  const heartbeat = setInterval(() => { if (!closed) res.write(': heartbeat\n\n'); }, 15000);
  const close = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    activeLogStreams = Math.max(0, activeLogStreams - 1);
    if (!child.killed) child.kill('SIGTERM');
  };
  req.on('close', close);
  res.on('close', close);
}

function securityHeaders(res) {
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
}

function sendJson(res, status, data) {
  securityHeaders(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readJson(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; if (Buffer.byteLength(body) > limit) { reject(new Error('Request body is too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(body ? JSON.parse(body) : {}); } catch { reject(new Error('Invalid JSON')); } });
    req.on('error', reject);
  });
}

function mergeCapability(target, name, descriptor) {
  target.supportedParameters.add(name);
  if (!descriptor || typeof descriptor !== 'object' || Array.isArray(descriptor)) return;
  const current = target.parameters[name] || {};
  const values = Array.isArray(descriptor.values)
    ? descriptor.values.filter((value) => ['string', 'number', 'boolean'].includes(typeof value))
    : [];
  target.parameters[name] = {
    type: typeof descriptor.type === 'string' ? descriptor.type : current.type,
    values: [...new Set([...(current.values || []), ...values])],
    ...(Number.isFinite(descriptor.min) ? { min: descriptor.min } : {}),
    ...(Number.isFinite(descriptor.max) ? { max: descriptor.max } : {})
  };
}

async function getOpenRouterImageConfig(input = {}) {
  // The stored key lives in the backend DB now; env is only a transition
  // fallback for when the backend is temporarily unreachable.
  let savedApiKey = parseEnv(BACKEND_ENV_FILE).OPENROUTER_API_KEY || '';
  let savedBaseUrl = parseEnv(BACKEND_ENV_FILE).OPENROUTER_BASE_URL || OPENROUTER_BASE_URL;
  try {
    const runtime = await backendInternalRequest('/internal/admin/image-generation/settings');
    savedApiKey = `${runtime?.openrouter?.apiKey || ''}`.trim() || savedApiKey;
    savedBaseUrl = `${runtime?.openrouter?.baseUrl || ''}`.trim() || savedBaseUrl;
  } catch {
    // Keep the env-derived key while backend is unavailable.
  }
  const apiKey = `${input.apiKey || ''}`.trim() || savedApiKey;
  if (!apiKey) throw new Error('OpenRouter API key is required for image models');
  const baseUrl = (`${input.baseUrl || ''}`.trim() || savedBaseUrl).replace(/\/+$/, '');
  return { apiKey, baseUrl };
}

async function listOpenRouterImageModels(query) {
  const { apiKey, baseUrl } = await getOpenRouterImageConfig();
  const cacheKey = `image-models:${baseUrl}`;
  let payload = openRouterCacheGet(cacheKey);
  if (!payload) {
    const response = await fetch(`${baseUrl}/images/models`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error(`OpenRouter image models failed (HTTP ${response.status})`);
    payload = await response.json();
    openRouterCacheSet(cacheKey, payload);
  }
  const needle = `${query || ''}`.trim().toLowerCase();
  const models = Array.isArray(payload?.data) ? payload.data : [];
  const data = needle
    ? models.filter((entry) => `${entry?.id || ''} ${entry?.name || ''} ${entry?.description || ''}`.toLowerCase().includes(needle))
    : models;
  return { ...payload, data };
}

async function getOpenRouterEmbeddingConfig(apiKeyIdRaw) {
  const apiKeyId = Number(apiKeyIdRaw);
  if (!Number.isInteger(apiKeyId) || apiKeyId <= 0) {
    throw new Error('OpenRouter API key is required for embedding models');
  }
  const storedKey = await backendInternalRequest(`/internal/admin/api-keys/${encodeURIComponent(apiKeyId)}`);
  const apiKey = `${storedKey?.key || ''}`.trim();
  if (!apiKey) throw new Error('OpenRouter API key is required for embedding models');
  return { apiKey, baseUrl: OPENROUTER_BASE_URL };
}

async function openRouterAuthenticatedFetch(pathname, apiKeyId) {
  const { apiKey, baseUrl } = await getOpenRouterEmbeddingConfig(apiKeyId);
  const cacheKey = `authenticated:${apiKeyId}:${pathname}`;
  const cached = openRouterCacheGet(cacheKey);
  if (cached) return cached;
  const response = await fetch(`${baseUrl}${pathname}`, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`OpenRouter API error (HTTP ${response.status})`);
  const payload = await response.json();
  openRouterCacheSet(cacheKey, payload);
  return payload;
}

async function listOpenRouterEmbeddingModels(query, apiKeyId) {
  const { apiKey, baseUrl } = await getOpenRouterEmbeddingConfig(apiKeyId);
  const cacheKey = `embedding-models:${apiKeyId}:${baseUrl}`;
  let payload = openRouterCacheGet(cacheKey);
  if (!payload) {
    const response = await fetch(`${baseUrl}/embeddings/models`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`OpenRouter embedding models failed (HTTP ${response.status})`);
    payload = await response.json();
    openRouterCacheSet(cacheKey, payload);
  }
  const needle = `${query || ''}`.trim().toLowerCase();
  const models = Array.isArray(payload?.data) ? payload.data : [];
  const data = needle
    ? models.filter((model) => `${model?.id || ''} ${model?.name || ''}`.toLowerCase().includes(needle))
    : models;
  return { ...payload, data };
}

async function listOpenRouterRerankModels(query, apiKeyId) {
  const payload = await openRouterAuthenticatedFetch('/models?output_modalities=rerank', apiKeyId);
  const needle = `${query || ''}`.trim().toLowerCase();
  const models = Array.isArray(payload?.data) ? payload.data : [];
  const rerankModels = models.filter((model) =>
    Array.isArray(model?.architecture?.output_modalities)
    && model.architecture.output_modalities.includes('rerank')
  );
  const data = needle
    ? rerankModels.filter((model) => `${model?.id || ''} ${model?.name || ''}`.toLowerCase().includes(needle))
    : rerankModels;
  return { ...payload, data };
}

async function listOpenRouterDecisionModels(query, apiKeyId) {
  const payload = await openRouterAuthenticatedFetch('/models?output_modalities=decisions', apiKeyId);
  const needle = `${query || ''}`.trim().toLowerCase();
  const models = Array.isArray(payload?.data) ? payload.data : [];
  const data = models.filter(model =>
    Array.isArray(model?.architecture?.output_modalities)
    && model.architecture.output_modalities.includes('decisions')
    && (!needle || `${model?.id || ''} ${model?.name || ''}`.toLowerCase().includes(needle)));
  return { ...payload, data };
}

async function listOpenRouterTranscriptionModels(query, apiKeyId) {
  const payload = await openRouterAuthenticatedFetch('/models?output_modalities=transcription', apiKeyId);
  const needle = `${query || ''}`.trim().toLowerCase();
  const models = Array.isArray(payload?.data) ? payload.data : [];
  const data = needle
    ? models.filter((model) =>
        `${model?.id || ''} ${model?.name || ''} ${model?.description || ''}`.toLowerCase().includes(needle))
    : models;
  return { ...payload, data };
}

async function getOpenRouterImageCapabilities(input) {
  const model = `${input.model || ''}`.trim();
  const modelParts = model.split('/');
  if (modelParts.length < 2 || modelParts.some((part) => !/^[A-Za-z0-9._:@-]+$/.test(part))) {
    throw new Error('Use an OpenRouter model slug such as x-ai/grok-imagine-image-quality');
  }
  const { apiKey, baseUrl } = await getOpenRouterImageConfig(input);

  const modelPath = modelParts.map(encodeURIComponent).join('/');
  const response = await fetch(`${baseUrl}/images/models/${modelPath}/endpoints`, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`OpenRouter model check failed (HTTP ${response.status})`);

  const payload = await response.json();
  const endpoints = payload?.data?.endpoints || payload?.endpoints || (Array.isArray(payload?.data) ? payload.data : []);
  if (!Array.isArray(endpoints) || endpoints.length === 0) throw new Error('OpenRouter did not return image endpoints for this model');

  const merged = { supportedParameters: new Set(), parameters: {} };
  for (const endpoint of endpoints) {
    const supported = endpoint?.supported_parameters;
    if (Array.isArray(supported)) {
      for (const name of supported) if (typeof name === 'string') mergeCapability(merged, name, null);
    } else if (supported && typeof supported === 'object') {
      for (const [name, descriptor] of Object.entries(supported)) mergeCapability(merged, name, descriptor);
    }
  }

  return {
    model,
    endpointCount: endpoints.length,
    supportedParameters: [...merged.supportedParameters].sort(),
    parameters: merged.parameters
  };
}

const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';

async function getCloudflareImageCredentials() {
  let savedToken = '';
  let savedAccountId = '';
  try {
    const runtime = await backendInternalRequest('/internal/admin/image-generation/settings');
    savedToken = `${runtime?.cloudflare?.apiToken || ''}`.trim();
    savedAccountId = `${runtime?.cloudflare?.accountId || ''}`.trim();
  } catch {
    // Backend temporarily unreachable — caller falls back to the input only.
  }
  return { savedToken, savedAccountId };
}

async function getCloudflareImageCapabilities(input) {
  const model = `${input.model || ''}`.trim();
  if (!/^@cf\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(model)) {
    throw new Error('Use a Cloudflare model id such as @cf/black-forest-labs/flux-2-klein-4b');
  }

  const { savedToken, savedAccountId } = await getCloudflareImageCredentials();
  const token = `${input.apiKey || ''}`.trim() || savedToken;
  const accountId = `${input.accountId || ''}`.trim() || savedAccountId;
  if (!token) throw new Error('Cloudflare API token is required to check the model');
  if (!accountId) throw new Error('Cloudflare Account ID is required to check the model');

  // Lists the account's available Workers AI models — validates the token,
  // the account id, and that the account can actually run this model.
  const response = await fetch(
    `${CLOUDFLARE_API_BASE}/accounts/${encodeURIComponent(accountId)}/ai/models/search?task=text-to-image&per_page=100`,
    {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(15000)
    }
  );
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success !== true) {
    const detail = payload?.errors?.[0]?.message ? `: ${payload.errors[0].message}` : '';
    throw new Error(`Cloudflare model check failed (HTTP ${response.status})${detail}`);
  }

  const models = Array.isArray(payload?.result) ? payload.result : [];
  if (!models.some((entry) => `${entry?.name || ''}` === model)) {
    throw new Error('This Cloudflare model is not available for the account (check the model id)');
  }

  // Static capability descriptor for the FLUX.2 Klein family; width/height are
  // derived from aspect_ratio x quality by the backend adapter.
  return {
    model,
    endpointCount: 1,
    supportedParameters: ['input_references', 'quality'],
    parameters: {
      quality: { type: 'enum', values: ['auto', 'low', 'medium', 'high'] },
      input_references: { type: 'images', max: 4, maxSide: 512 },
      width: { type: 'integer', min: 256, max: 1920, default: 1024 },
      height: { type: 'integer', min: 256, max: 1920, default: 768 }
    }
  };
}

function parseCookies(req) {
  const result = {};
  for (const part of `${req.headers.cookie || ''}`.split(';')) {
    const index = part.indexOf('=');
    if (index > 0) result[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1));
  }
  return result;
}

function getSession(req) {
  const token = parseCookies(req).chatter_admin_session;
  const session = token ? sessions.get(token) : null;
  if (!session || session.expiresAt <= Date.now()) {
    if (token && sessions.delete(token)) persistSessions();
    return null;
  }
  const now = Date.now();
  session.expiresAt = now + SESSION_TTL_MS;
  if (!session.lastPersistedAt || now - session.lastPersistedAt > 5 * 60 * 1000) {
    session.lastPersistedAt = now;
    persistSessions();
  }
  return session;
}

function requireSession(req, res) {
  if (getSession(req)) return true;
  sendJson(res, 401, { error: 'unauthorized' });
  return false;
}

async function backendInternalRequest(pathname, options = {}) {
  const internalToken = parseEnv(BACKEND_ENV_FILE).BACKEND_INTERNAL_TOKEN || '';
  if (!internalToken) throw new Error('backend_internal_token_not_configured');

  const timeout = AbortSignal.timeout(options.timeoutMs || 5000);
  const response = await fetch(new URL(pathname, BACKEND_INTERNAL_URL), {
    ...options,
    headers: {
      Authorization: `Bearer ${internalToken}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
    signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
  });
  if (response.ok && options.responseType === 'buffer') {
    return Buffer.from(await response.arrayBuffer());
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(new Error(body.error || `backend_http_${response.status}`), {
      status: response.status,
    });
  }
  return body;
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originUrl = new URL(origin);
    if (originUrl.host === req.headers.host) return true;

    const publicUrl = process.env.CHATTER_PUBLIC_URL;
    return Boolean(publicUrl && originUrl.origin === new URL(publicUrl).origin);
  } catch {
    return false;
  }
}

const clientIp = (req) => req.socket.remoteAddress || 'unknown';
function loginAllowed(ip) {
  const now = Date.now();
  const recent = (loginAttempts.get(ip) || []).filter((timestamp) => now - timestamp < 15 * 60 * 1000);
  loginAttempts.set(ip, recent);
  return recent.length < 5;
}
function recordFailedLogin(ip) { const attempts = loginAttempts.get(ip) || []; attempts.push(Date.now()); loginAttempts.set(ip, attempts); }

function proxyAdminPanel(req, res) {
  const headers = { ...req.headers, host: ADMIN_PANEL_URL.host };
  delete headers.connection;
  delete headers.cookie;
  delete headers.authorization;
  const proxy = http.request({
    protocol: ADMIN_PANEL_URL.protocol,
    hostname: ADMIN_PANEL_URL.hostname,
    port: ADMIN_PANEL_URL.port,
    method: req.method,
    path: req.url,
    headers
  }, (upstream) => {
    const responseHeaders = { ...upstream.headers };
    delete responseHeaders.connection;
    delete responseHeaders['set-cookie'];
    res.writeHead(upstream.statusCode || 502, responseHeaders);
    upstream.pipe(res);
  });
  proxy.on('error', (error) => {
    if (!res.headersSent) sendJson(res, 502, { error: 'admin_panel_unavailable', detail: error.message });
    else res.end();
  });
  req.pipe(proxy);
}

async function handleRequest(req, res, localControl = false) {
  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;
  if (localControl && !allowsControl(req.method, pathname)) return sendJson(res, 403, { error: 'command_not_allowed' });
  if (req.method === 'GET' && pathname === '/health') return sendJson(res, 200, { status: 'ok' });
  if (!pathname.startsWith('/api/')) return proxyAdminPanel(req, res);
  if (pathname.startsWith('/api/') && req.method !== 'GET' && !sameOrigin(req)) return sendJson(res, 403, { error: 'origin_rejected' });

  if (req.method === 'POST' && pathname === '/api/login') {
    const ip = clientIp(req);
    if (!loginAllowed(ip)) return sendJson(res, 429, { error: 'too_many_attempts' });
    const body = await readJson(req);
    if (`${body.username || ''}` !== authConfig.username || !verifyPassword(`${body.password || ''}`, authConfig)) {
      recordFailedLogin(ip);
      return sendJson(res, 401, { error: 'invalid_credentials' });
    }
    loginAttempts.delete(ip);
    const token = randomSecret(32);
    sessions.set(token, { expiresAt: Date.now() + SESSION_TTL_MS, lastPersistedAt: Date.now() });
    persistSessions();
    const secure = process.env.ADMIN_TLS === '1';
    res.setHeader('Set-Cookie', `chatter_admin_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_TTL_MS / 1000}${secure ? '; Secure' : ''}`);
    return sendJson(res, 200, { ok: true, username: authConfig.username });
  }

  if (req.method === 'POST' && pathname === '/api/logout') {
    const token = parseCookies(req).chatter_admin_session;
    if (token && sessions.delete(token)) persistSessions();
    res.setHeader('Set-Cookie', 'chatter_admin_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
    return sendJson(res, 200, { ok: true });
  }
  if (req.method === 'GET' && pathname === '/api/session') {
    const session = getSession(req);
    return sendJson(res, session ? 200 : 401, session ? { authenticated: true, username: authConfig.username } : { authenticated: false });
  }
  if (!pathname.startsWith('/api/') || (!localControl && !requireSession(req, res))) return;
  if (req.method === 'GET' && pathname === '/api/security/rotation') return sendJson(res, 200, secretRotation.status());
  if (req.method === 'POST' && ['/api/security/rotation', '/api/security/rotation/recover'].includes(pathname)) {
    const body = await readJson(req);
    if (!loginAllowed(clientIp(req))) return sendJson(res, 429, { error: 'too_many_attempts' });
    if (!verifyPassword(`${body.currentPassword || ''}`, authConfig)) {
      recordFailedLogin(clientIp(req));
      return sendJson(res, 403, { error: 'current_password_invalid' });
    }
    if (pathname.endsWith('/recover')) {
      if (secretRotation.status().status !== 'recovery_required') return sendJson(res, 409, { error: 'recovery_not_required' });
      void secretRotation.recover().catch(() => {});
      return sendJson(res, 202, { ok: true });
    }
    if (!['jwt', 'internal', 'encryption'].includes(body.kind)) return sendJson(res, 400, { error: 'invalid_rotation_kind' });
    if (body.confirm !== true) return sendJson(res, 400, { error: 'rotation_confirmation_required' });
    if (serverUpdateInProgress() || applyPromise || backupPromise || restorePromise) return sendJson(res, 409, { error: 'another_operation_is_in_progress' });
    return sendJson(res, 202, secretRotation.start(body.kind));
  }
  // Reads can also migrate legacy configuration; block all normal admin API
  // requests while env files and the DB are being switched.
  if (secretRotation.blocked()) return sendJson(res, 503, { error: 'secret_rotation_in_progress' });
  if (req.method === 'GET' && pathname === '/api/ctl/operation') return sendJson(res, 200, readUpdateState());
  if (req.method === 'GET' && pathname === '/api/ctl/status') {
    const last = loadJson(lastCheckFile, null);
    const services = await getServiceStatus();
    if (services.some(item => item.service === 'docker' && item.state === 'error')) return sendJson(res, 503, { error: 'docker_status_unavailable' });
    const tag = currentImageTag();
    if (!managerVersion) {
      // Only local Docker metadata. Opening a widget must not contact the registry.
      const id = await runDocker(composeArgs('--profile', 'admin', 'ps', '-q', 'chatter-manager'), 10000);
      const metadata = await runDocker(['inspect', '--format', '{{.Image}} {{index .Config.Labels "org.opencontainers.image.revision"}}', id], 10000);
      const [image, revision] = metadata.split(/\s+/);
      managerVersion = /^[0-9a-f]{7,64}$/i.test(revision || '') ? revision.slice(0, 7) : image.replace(/^sha256:/, '').slice(0, 12);
    }
    return sendJson(res, 200, { services, installedVersion: managerVersion, imageTag: tag, supported: serverUpdatesSupported(),
      lastCheck: last?.key === currentImagePrefix() + ':' + tag ? last : null, operation: readUpdateState() });
  }
  if (req.method === 'GET' && pathname === '/api/ctl/logs') {
    const service = url.searchParams.get('service');
    if (!Object.hasOwn(LOG_SERVICES, service)) return sendJson(res, 400, { error: 'unknown_log_service' });
    const output = await runDocker(composeArgs('--profile', '*', 'logs', '--no-color', '--timestamps', '--tail', '80', ...LOG_SERVICES[service]), 30000);
    return sendJson(res, 200, { service, lines: output ? output.split(/\r?\n/).map(redactLogLine) : [] });
  }
  if (req.method === 'GET' && pathname === '/api/logs/stream') {
    const service = `${url.searchParams.get('service') || 'all'}`;
    const tail = Math.min(1000, Math.max(50, Number.parseInt(url.searchParams.get('tail') || '200', 10) || 200));
    return streamDockerLogs(req, res, service, tail);
  }
  if (req.method === 'GET' && pathname === '/api/settings') {
    const settings = publicSettings();
    // Fail closed rather than present stale env models if the authoritative DB is unavailable.
    Object.assign(settings, await backendInternalRequest('/internal/admin/model-settings'));
    try {
      const runtime = await backendInternalRequest('/internal/admin/image-generation/settings');
      removeLegacyImageGenerationEnv();
      const or = runtime.openrouter || {};
      const orModel = or.model || {};
      const orParams = orModel.params || {};
      const cf = runtime.cloudflare || {};
      const cfModel = cf.model || {};
      const cfParams = cfModel.params || {};
      settings.imageGeneration = {
        enabled: runtime.enabled === true,
        img2imgEnabled: runtime.img2imgEnabled === true,
        provider: runtime.provider === 'cloudflare' ? 'cloudflare' : 'openrouter',
        // Secrets are never exposed: empty string means "keep the stored
        // value" (secret merge on the backend).
        openrouter: {
          apiKeyId: Number.isInteger(or.apiKeyId) ? or.apiKeyId : null,
          apiKey: '',
          hasApiKey: Boolean(or.apiKey),
          baseUrl: or.baseUrl || OPENROUTER_BASE_URL,
          model: {
            id: orModel.id || 'x-ai/grok-imagine-image-quality',
            name: orModel.name || orModel.id || 'Grok Imagine',
            capabilities: orModel.capabilities ?? null,
            params: {
              resolution: orParams.resolution || null,
              quality: orParams.quality || null,
            },
          },
        },
        cloudflare: {
          apiTokenId: Number.isInteger(cf.apiTokenId) ? cf.apiTokenId : null,
          apiToken: '',
          hasApiToken: Boolean(cf.apiToken),
          accountId: cf.accountId || '',
          model: {
            id: cfModel.id || '@cf/black-forest-labs/flux-2-klein-4b',
            name: cfModel.name || cfModel.id || 'FLUX.2 [klein] 4B',
            capabilities: cfModel.capabilities ?? null,
            params: {
              quality: cfParams.quality || { allowed: ['auto', 'low', 'medium', 'high'], default: 'auto' },
            },
          },
        },
      };
    } catch {
      // Keep the safe env-derived default while backend is temporarily unavailable.
    }
    try {
      const vectorRuntime = await backendInternalRequest('/internal/admin/vector-memory/settings');
      settings.pinecone = {
        ...settings.pinecone,
        embeddingBaseUrl: vectorRuntime.baseUrl || '',
        embeddingApiKey: '',
        hasEmbeddingApiKey: vectorRuntime.hasApiKey === true,
        embeddingModel: vectorRuntime.model || '',
      };
      removeLegacyVectorMemoryEnv();
    } catch {
      // Keep the safe env-derived default while backend is temporarily unavailable.
    }
    try {
      const runtime = await backendInternalRequest('/internal/admin/web-search/runtime');
      settings.webSearch.enabled = runtime.enabled === true;
      settings.webSearch.searxngEnabled = runtime.searxngEnabled === true;
      settings.webSearch.engines = runtime.engines && typeof runtime.engines === 'object'
        ? { ...settings.webSearch.engines, ...runtime.engines }
        : settings.webSearch.engines;
    } catch {
      // Keep safe runtime defaults while backend is temporarily unavailable.
    }
    try {
      const runtime = await backendInternalRequest('/internal/admin/web-reader/runtime');
      settings.webReader.enabled = runtime.enabled === true;
      settings.webReader.desktopEnabled = runtime.desktopEnabled === true;
      settings.webReader.browserlessEnabled = runtime.browserlessEnabled === true;
    } catch {
      // Keep safe runtime defaults while backend is temporarily unavailable.
    }
    return sendJson(res, 200, settings);
  }
  const chatGptConnectionMatch = pathname.match(/^\/api\/chatgpt\/connections(?:\/(\d+)(?:\/(models|test))?)?$/);
  if (chatGptConnectionMatch && ['GET', 'PATCH', 'DELETE', 'POST'].includes(req.method)) {
    const id = chatGptConnectionMatch[1];
    const tail = id ? '/' + id + (chatGptConnectionMatch[2] ? '/' + chatGptConnectionMatch[2] : '') : '';
    const body = req.method === 'PATCH' || req.method === 'POST' ? await readJson(req) : undefined;
    return sendJson(res, 200, await backendInternalRequest('/internal/admin/chatgpt/connections' + tail, {
      method: req.method, ...(body ? { body: JSON.stringify(body) } : {}),
    }));
  }
  const mcpMatch = pathname.match(/^\/api\/mcp(?:\/(policy|servers|users|catalog|access)(?:\/(\d+))?)?$/);
  if (mcpMatch && ['GET','POST','PUT','PATCH','DELETE'].includes(req.method)) {
    res.setHeader('Cache-Control','no-store');
    const tail = mcpMatch[1] ? '/' + mcpMatch[1] + (mcpMatch[2] ? '/' + mcpMatch[2] : '') : '';
    const query = mcpMatch[1] === 'catalog' ? '?' + new URLSearchParams({search:url.searchParams.get('search')||'',cursor:url.searchParams.get('cursor')||''}) : '';
    const body = ['POST','PUT','PATCH'].includes(req.method) ? await readJson(req) : undefined;
    return sendJson(res,200,await backendInternalRequest('/internal/admin/mcp'+tail+query,{
      method:req.method,...(body?{body:JSON.stringify(body)}:{})
    }));
  }
  const modelApiMatch = pathname.match(/^\/api\/model-api\/(keys|models)(?:\/(\d+))?$/);
  if (modelApiMatch && ['GET','POST','PATCH','DELETE'].includes(req.method)) {
    res.setHeader('Cache-Control', 'no-store');
    const tail = modelApiMatch[2] ? '/' + modelApiMatch[2] : '';
    const query = modelApiMatch[1] === 'models' ? '?owner_user_id=' + encodeURIComponent(url.searchParams.get('owner_user_id') || '') : '';
    const body = req.method === 'POST' || req.method === 'PATCH' ? await readJson(req) : undefined;
    return sendJson(res, req.method === 'POST' ? 201 : 200, await backendInternalRequest('/internal/admin/model-api/' + modelApiMatch[1] + tail + query, {
      method:req.method, ...(body ? {body:JSON.stringify(body)} : {}),
    }));
  }
  if (pathname === '/api/model-access-users' && req.method === 'GET') {
    return sendJson(res, 200, await backendInternalRequest('/internal/admin/model-access-users'));
  }
  if (pathname === '/api/themes/settings' || pathname === '/api/context/settings') {
    if (!['GET', 'PUT'].includes(req.method)) return sendJson(res, 405, { error: 'method_not_allowed' });
    const body = req.method === 'PUT' ? JSON.stringify(await readJson(req)) : undefined;
    return sendJson(res, 200, await backendInternalRequest('/internal/admin' + pathname.slice(4), { method: req.method, body }));
  }
  if (pathname === '/api/assistant' && ['GET', 'POST'].includes(req.method)) {
    const connection = new AbortController();
    res.once('close', () => connection.abort());
    res.setHeader('Cache-Control', 'no-store');
    const body = req.method === 'POST' ? JSON.stringify(await readJson(req, 1024 * 1024)) : undefined;
    try {
      const result = await backendInternalRequest('/internal/admin/assistant', {
        method: req.method, body, signal: connection.signal, timeoutMs: 125000,
      });
      if (!res.destroyed) return sendJson(res, 200, result);
    } catch (error) {
      if (!res.destroyed) return sendJson(res, error.status || 502, {
        error: error.status ? error.message : 'assistant_failed',
      });
    }
    return;
  }
  if (pathname === '/api/model-settings' && req.method === 'PUT') {
    const body = await readJson(req, 2 * 1024 * 1024);
    return sendJson(res, 200, await backendInternalRequest('/internal/admin/model-settings', { method: 'PUT', body: JSON.stringify(body) }));
  }
  if (pathname === '/api/model-config/export' && req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store');
    return sendJson(res, 200, await backendInternalRequest(`/internal/admin/model-config/export?includeKeys=${url.searchParams.get('includeKeys') === 'true'}`));
  }
  if (pathname === '/api/model-config/preview' && req.method === 'POST') {
    res.setHeader('Cache-Control', 'no-store');
    if (req.headers['content-type']?.split(';')[0] === 'application/zip') {
      return sendJson(res, 200, await backendInternalRequest('/internal/admin/model-config/preview', {
        method: 'POST', body: req, duplex: 'half', headers: { 'Content-Type': 'application/zip' }, timeoutMs: 120000,
      }));
    }
    const body = await readJson(req, 2 * 1024 * 1024);
    return sendJson(res, 200, await backendInternalRequest('/internal/admin/model-config/preview', { method: 'POST', body: JSON.stringify(body) }));
  }
  if (pathname === '/api/model-config/import' && req.method === 'POST') {
    const body = await readJson(req, 2 * 1024 * 1024);
    return sendJson(res, 200, await backendInternalRequest('/internal/admin/model-config/import', { method: 'POST', body: JSON.stringify(body), timeoutMs: 10000 }));
  }
  if (req.method === 'GET' && pathname === '/api/status') return sendJson(res, 200, { applying: Boolean(applyPromise), services: await getServiceStatus() });
  if (req.method === 'GET' && pathname === '/api/server-update') {
    if (url.searchParams.get('refresh') === '1' && serverUpdateInProgress()) return sendJson(res, 409, { error: 'server_update_is_in_progress' });
    try {
      return sendJson(res, 200, await getServerUpdateInfo({
        pull: url.searchParams.get('refresh') === '1',
        forcePull: url.searchParams.get('force') === '1',
      }));
    } catch (error) {
      return sendJson(res, 502, { error: error.message || 'server_update_check_failed' });
    }
  }
  if (req.method === 'POST' && pathname === '/api/server-update') {
    if (!serverUpdatesSupported()) return sendJson(res, 409, { error: 'server_updates_not_available_for_this_installation' });
    if (serverUpdateInProgress() || applyPromise || backupPromise || restorePromise) return sendJson(res, 409, { error: 'another_operation_is_in_progress' });
    let snapshot;
    try {
      snapshot = await getServerUpdateInfo();
    } catch (error) {
      return sendJson(res, 502, { error: error.message || 'server_update_check_failed' });
    }
    if (!snapshot.available) return sendJson(res, 409, { error: 'server_is_already_current' });
    const currentStorage = snapshot.storage
      ? { ...snapshot.storage, ...diskSpaceAt(CONFIG_DIR) }
      : null;
    if (currentStorage && currentStorage.availableBytes < currentStorage.requiredBytes) {
      return sendJson(res, 507, { error: 'insufficient_disk_space', storage: { ...currentStorage, sufficient: false } });
    }
    // Recheck after the asynchronous preflight: another POST may have queued
    // an update while this request was waiting for Docker inspection.
    if (serverUpdateInProgress()) return sendJson(res, 409, { error: 'another_operation_is_in_progress' });
    const operation = writeUpdateState({ status: 'queued', operationId: crypto.randomUUID(), targetHash: snapshot.latestHash, message: 'server_update_queued' });
    updatePromise = performServerUpdate(snapshot, operation.operationId)
      .catch(error => console.error('[manager:server-update]', error))
      .finally(() => { updatePromise = null; });
    return sendJson(res, 202, { ok: true, targetHash: snapshot.latestHash, operation });
  }

  // Switch the update channel (image tag): `latest` for production, a branch
  // tag (e.g. `feature-x`) to track a working branch. Persists the tag into
  // the host compose.env (used by the update helper and container recreation)
  // and into compose.runtime.env (used by this manager's own compose calls),
  // so the change takes effect without restarting the manager.
  if (req.method === 'POST' && pathname === '/api/server-update/tag') {
    if (!serverUpdatesSupported()) return sendJson(res, 409, { error: 'server_updates_not_available_for_this_installation' });
    if (serverUpdateInProgress() || applyPromise || backupPromise || restorePromise) return sendJson(res, 409, { error: 'another_operation_is_in_progress' });
    let tag;
    try {
      tag = `${(await readJson(req)).tag || ''}`.trim();
    } catch {
      return sendJson(res, 400, { error: 'invalid_json' });
    }
    if (!IMAGE_TAG_PATTERN.test(tag)) return sendJson(res, 400, { error: 'invalid_image_tag' });
    if (tag === 'local') return sendJson(res, 400, { error: 'invalid_image_tag' });
    try {
      await runDeploymentExclusive(async () => {
        await waitForComposeReconcileHelpers();
        // Do not persist a channel that cannot provide its manager. Keeping
        // the old tag makes a typo, deleted tag, or incomplete publication a
        // recoverable UI error instead of breaking every later Compose call.
        const targetManagerImage = `${currentImagePrefix()}-manager:${tag}`;
        await inspectRemoteImage(targetManagerImage);
        updateEnvFileValue(COMPOSE_ENV_FILE, 'CHATTER_IMAGE_TAG', tag);
        updateEnvFileValue(COMPOSE_RUNTIME_ENV_FILE, 'CHATTER_IMAGE_TAG', tag);
      });
    } catch (error) {
      return sendJson(res, 502, { error: error.message || 'target_update_channel_unavailable' });
    }
    serverUpdateSnapshotCache = null;
    console.log(`[manager:server-update] image tag switched to '${tag}'`);
    return sendJson(res, 200, { ok: true, imageTag: tag });
  }

  // Keep the old update-specific path as an alias for existing admin panels.
  if (pathname === '/api/restart/prepare' || pathname === '/api/update/prepare') {
    if (req.method === 'GET') {
      try {
        return sendJson(res, 200, await backendInternalRequest('/internal/admin/update/prepare'));
      } catch (error) {
        return sendJson(res, 502, { error: error.message || 'backend_drain_state_failed' });
      }
    }
    if (req.method === 'POST') {
      const body = await readJson(req);
      try {
        return sendJson(res, 200, await backendInternalRequest('/internal/admin/update/prepare', {
          method: 'POST',
          body: JSON.stringify({ action: `${body.action || ''}`.trim().toLowerCase() }),
        }));
      } catch (error) {
        const status = error.message === 'bad_action' ? 400 : 502;
        return sendJson(res, status, { error: error.message || 'backend_drain_action_failed' });
      }
    }
  }
  const serviceActionMatch = pathname.match(/^\/api\/services\/([^/]+)\/(start|stop|restart)$/);
  if (req.method === 'POST' && serviceActionMatch) {
    if (serverUpdateInProgress()) return sendJson(res, 409, { error: 'server_update_is_in_progress' });
    try {
      return sendJson(res, 200, await controlService(serviceActionMatch[1], serviceActionMatch[2]));
    } catch (error) {
      const status = ['unknown_service', 'unknown_service_action'].includes(error.message) ? 400 : 500;
      return sendJson(res, status, { error: error.message || 'service_action_failed' });
    }
  }
  if (req.method === 'GET' && pathname === '/api/users') {
    return sendJson(res, 200, await backendInternalRequest('/internal/admin/users-overview'));
  }
  if (req.method === 'GET' && pathname === '/api/server-access-keys') {
    return sendJson(res, 200, await backendInternalRequest('/internal/admin/server-access-keys'));
  }
  if (req.method === 'POST' && pathname === '/api/server-access-keys') {
    const body = await readJson(req);
    return sendJson(res, 201, await backendInternalRequest('/internal/admin/server-access-keys', {
      method: 'POST',
      body: JSON.stringify({ name: `${body.name || ''}`.trim() }),
    }));
  }
  const revealKeyMatch = pathname.match(/^\/api\/server-access-keys\/(\d+)\/reveal$/);
  if (req.method === 'POST' && revealKeyMatch) {
    try {
      return sendJson(res, 200, await backendInternalRequest(`/internal/admin/server-access-keys/${revealKeyMatch[1]}/reveal`, {
        method: 'POST',
      }));
    } catch (error) {
      return sendJson(res, error.status || 502, { error: error.message || 'key_not_available' });
    }
  }
  const serverAccessKeyMatch = pathname.match(/^\/api\/server-access-keys\/(\d+)$/);
  if (req.method === 'DELETE' && serverAccessKeyMatch) {
    return sendJson(res, 200, await backendInternalRequest(`/internal/admin/server-access-keys/${serverAccessKeyMatch[1]}`, {
      method: 'DELETE',
    }));
  }

  // ── API keys ────────────────────────────────────────────────────────
  if (req.method === 'GET' && pathname === '/api/api-keys') {
    return sendJson(res, 200, await backendInternalRequest('/internal/admin/api-keys'));
  }
  if (req.method === 'POST' && pathname === '/api/api-keys') {
    const body = await readJson(req);
    const name = `${body.name || ''}`.trim();
    const key = `${body.key || ''}`.trim();
    if (!name || !key) return sendJson(res, 400, { error: 'name_and_key_required' });
    return sendJson(res, 201, await backendInternalRequest('/internal/admin/api-keys', {
      method: 'POST',
      body: JSON.stringify({ name, key }),
    }));
  }
  if (req.method === 'GET' && pathname.startsWith('/api/api-keys/')) {
    const rest = decodeURIComponent(pathname.slice('/api/api-keys/'.length));
    if (rest.endsWith('/used-by')) {
      const keyId = rest.replace('/used-by', '');
      if (keyId && !keyId.includes('/')) {
        try {
          return sendJson(res, 200, await backendInternalRequest(`/internal/admin/api-keys/${encodeURIComponent(keyId)}/used-by`));
        } catch { return sendJson(res, 404, { error: 'api_key_not_found' }); }
      }
    } else if (rest && !rest.includes('/')) {
      try {
        return sendJson(res, 200, await backendInternalRequest(`/internal/admin/api-keys/${encodeURIComponent(rest)}`));
      } catch { return sendJson(res, 404, { error: 'api_key_not_found' }); }
    }
  }
  if (req.method === 'DELETE' && pathname.startsWith('/api/api-keys/')) {
    const keyId = decodeURIComponent(pathname.slice('/api/api-keys/'.length));
    if (keyId && !keyId.includes('/')) {
      const body = await readJson(req);
      return sendJson(res, 200, await backendInternalRequest(`/internal/admin/api-keys/${encodeURIComponent(keyId)}`, {
        method: 'DELETE',
        body: JSON.stringify(body || {}),
      }));
    }
  }

  // ── Plan limits (token quotas per plan) ────────────────────────────────
  if (pathname === '/api/storage' && ['GET', 'PUT'].includes(req.method)) {
    const body = req.method === 'PUT' ? JSON.stringify(await readJson(req)) : undefined;
    const snapshot = await backendInternalRequest('/internal/admin/storage', { method: req.method, body, timeoutMs: 30000 });
    // Measure disjoint paths only on the data filesystem. Pool usage is a logical
    // quota metric and is never subtracted again from physical disk categories.
    const disk = diskSpaceAt(DATA_DIR);
    const device = fs.statSync(DATA_DIR).dev;
    const sameDevice = target => { try { return fs.statSync(target).dev === device; } catch { return false; } };
    const fileSize = file => { try { return sameDevice(file) ? fs.statSync(file).size : 0; } catch { return 0; } };
    const size = async target => sameDevice(target) ? pathSize(target) : 0;
    const [uploadsBytes, backupsBytes, logSizes] = await Promise.all([
      size(UPLOADS_DIR), size(BACKUPS_DIR),
      Promise.all([UPDATER_LOG_FILE, path.join(CONFIG_DIR, 'deployment-sync.log')].map(size))
    ]);
    const dbBytes = [DATABASE_FILE, `${DATABASE_FILE}-wal`, `${DATABASE_FILE}-shm`]
      .reduce((sum, file) => sum + fileSize(file), 0);
    const logsBytes = logSizes.reduce((sum, value) => sum + value, 0);
    const otherBytes = Math.max(0, disk.totalBytes - disk.availableBytes - dbBytes - uploadsBytes - backupsBytes - logsBytes);
    return sendJson(res, 200, { ...snapshot, disk: { ...disk, dbBytes, uploadsBytes, backupsBytes, logsBytes, otherBytes } });
  }

  if (req.method === 'GET' && pathname === '/api/plan-limits') {
    return sendJson(res, 200, await backendInternalRequest('/internal/admin/plan-limits'));
  }
  if (req.method === 'PUT' && pathname === '/api/plan-limits') {
    const body = await readJson(req);
    return sendJson(res, 200, await backendInternalRequest('/internal/admin/plan-limits', {
      method: 'PUT',
      body: JSON.stringify(body),
    }));
  }
  if (req.method === 'POST' && pathname === '/api/sync-plan-limits') {
    return sendJson(res, 200, await backendInternalRequest('/internal/admin/sync-plan-limits', {
      method: 'POST',
      body: '{}',
    }));
  }

  // ── Weekly cost quota: per-user overrides & resets ────────────────────
  const weeklyCostQuotaMatch = pathname.match(/^\/api\/users\/(\d+)\/weekly-cost-quota$/);
  if (weeklyCostQuotaMatch && req.method === 'PUT') {
    const body = await readJson(req);
    return sendJson(res, 200, await backendInternalRequest(`/internal/admin/users/${weeklyCostQuotaMatch[1]}/weekly-cost-quota`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }));
  }
  const resetUserUsageMatch = pathname.match(/^\/api\/users\/(\d+)\/reset-weekly-usage$/);
  if (resetUserUsageMatch && req.method === 'POST') {
    return sendJson(res, 200, await backendInternalRequest(`/internal/admin/users/${resetUserUsageMatch[1]}/reset-weekly-usage`, {
      method: 'POST',
      body: '{}',
    }));
  }
  if (req.method === 'POST' && pathname === '/api/users/reset-weekly-usage-all') {
    return sendJson(res, 200, await backendInternalRequest('/internal/admin/users/reset-weekly-usage-all', {
      method: 'POST',
      body: '{}',
    }));
  }

  // ── Admin: generate new password for user ───────────────────────────────
  const generatePasswordMatch = pathname.match(/^\/api\/users\/([^/]+)\/generate-password$/);
  if (req.method === 'POST' && generatePasswordMatch) {
    const userId = generatePasswordMatch[1];
    return sendJson(res, 200, await backendInternalRequest(`/internal/admin/users/${userId}/generate-password`, {
      method: 'POST',
      body: '{}',
    }));
  }

  // ── Model coefficients (token quota multipliers) ───────────────────────
  if (req.method === 'GET' && pathname === '/api/model-coefficients') {
    return sendJson(res, 200, await backendInternalRequest('/internal/admin/model-coefficients'));
  }
  const modelCoefficientMatch = pathname.match(/^\/api\/model-coefficients\/(.+)$/);
  if (modelCoefficientMatch) {
    const modelId = decodeURIComponent(modelCoefficientMatch[1]);
    const safePath = `/internal/admin/model-coefficients/${encodeURIComponent(modelId)}`;
    if (req.method === 'PUT') {
      const body = await readJson(req);
      return sendJson(res, 200, await backendInternalRequest(safePath, {
        method: 'PUT',
        body: JSON.stringify(body),
      }));
    }
    if (req.method === 'DELETE') {
      return sendJson(res, 200, await backendInternalRequest(safePath, { method: 'DELETE' }));
    }
  }

  // ── Prompts (global presets, admin-panel) ─────────────────────────────

  if (req.method === 'GET' && pathname === '/api/prompts') {
    return sendJson(res, 200, await backendInternalRequest('/internal/admin/prompts'));
  }
  if (req.method === 'POST' && pathname === '/api/prompts') {
    const body = await readJson(req);
    return sendJson(res, 201, await backendInternalRequest('/internal/admin/prompts', {
      method: 'POST',
      body: JSON.stringify(body),
    }));
  }
  const promptIdMatch = pathname.match(/^\/api\/prompts\/(\d+)$/);

  if (promptIdMatch) {
    const pid = promptIdMatch[1];
    if (req.method === 'GET') {
      return sendJson(res, 200, await backendInternalRequest(`/internal/admin/prompts/${pid}`));
    }
    if (req.method === 'DELETE') {
      return sendJson(res, 200, await backendInternalRequest(`/internal/admin/prompts/${pid}`, { method: 'DELETE' }));
    }
  }
  const promptFieldMatch = pathname.match(/^\/api\/prompts\/(\d+)\/(name|description|content|default)$/);

  if (req.method === 'PUT' && promptFieldMatch) {
    const pid = promptFieldMatch[1];
    const field = promptFieldMatch[2];
    const body = await readJson(req);
    const endpoint = field === 'default' ? `/internal/admin/prompts/${pid}/default` : `/internal/admin/prompts/${pid}/${field}`;
    return sendJson(res, 200, await backendInternalRequest(endpoint, {
      method: 'PUT',
      body: JSON.stringify(body),
    }));
  }




  const userDetailMatch = pathname.match(/^\/api\/users\/(\d+)$/);

  if (req.method === 'GET' && userDetailMatch) {
    return sendJson(res, 200, await backendInternalRequest(`/internal/admin/users-overview/${userDetailMatch[1]}`));
  }
  if (req.method === 'DELETE' && userDetailMatch) {
    return sendJson(res, 200, await backendInternalRequest(`/internal/users/${userDetailMatch[1]}`, {
      method: 'DELETE',
    }));
  }
  const userUsageMatch = pathname.match(/^\/api\/users\/(\d+)\/usage$/);
  if (req.method === 'GET' && userUsageMatch) {
    const query = new URLSearchParams();
    for (const key of ['from', 'to', 'time_zone']) {
      if (url.searchParams.has(key)) query.set(key, url.searchParams.get(key));
    }
    try {
      return sendJson(res, 200, await backendInternalRequest(`/internal/admin/users/${userUsageMatch[1]}/usage${query.size ? '?' + query : ''}`));
    } catch (error) {
      return sendJson(res, error.status || 502, { error: error.message || 'user_usage_failed' });
    }
  }
  const userRoleMatch = pathname.match(/^\/api\/users\/(\d+)\/role$/);
  if (req.method === 'PUT' && userRoleMatch) {
    const body = await readJson(req);
    if (!['user', 'admin'].includes(body.role)) return sendJson(res, 400, { error: 'invalid_role' });
    return sendJson(res, 200, await backendInternalRequest(`/internal/users/${userRoleMatch[1]}/role`, {
      method: 'PUT',
      body: JSON.stringify({ role: body.role }),
    }));
  }
  const userStatusMatch = pathname.match(/^\/api\/users\/(\d+)\/status$/);
  if (req.method === 'PUT' && userStatusMatch) {
    const body = await readJson(req);
    if (!['none', 'approved', 'disapproved'].includes(body.status)) return sendJson(res, 400, { error: 'invalid_status' });
    return sendJson(res, 200, await backendInternalRequest(`/internal/users/${userStatusMatch[1]}/status`, {
      method: 'PUT',
      body: JSON.stringify({ status: body.status }),
    }));
  }
  const userPlanMatch = pathname.match(/^\/api\/users\/(\d+)\/plan$/);
  if (req.method === 'PUT' && userPlanMatch) {
    const body = await readJson(req);
    if (!['free', 'standart', 'pro'].includes(body.plan)) return sendJson(res, 400, { error: 'invalid_plan' });
    const duration = `${body.duration || 'forever'}`;
    if (!['day', 'week', 'month', 'year', 'forever'].includes(duration)) return sendJson(res, 400, { error: 'invalid_duration' });
    return sendJson(res, 200, await backendInternalRequest(`/internal/users/${userPlanMatch[1]}/plan`, {
      method: 'POST',
      body: JSON.stringify({ plan: body.plan, duration }),
    }));
  }
  const userBanMatch = pathname.match(/^\/api\/users\/(\d+)\/ban$/);
  if (req.method === 'POST' && userBanMatch) {
    const body = await readJson(req);
    return sendJson(res, 200, await backendInternalRequest(`/internal/users/${userBanMatch[1]}/ban`, {
      method: 'POST',
      body: JSON.stringify({ reason: `${body.reason || ''}`.trim() }),
    }));
  }
  if (req.method === 'DELETE' && userBanMatch) {
    return sendJson(res, 200, await backendInternalRequest(`/internal/users/${userBanMatch[1]}/ban`, { method: 'DELETE' }));
  }
  if (req.method === 'GET' && pathname === '/api/system') return sendJson(res, 200, await getSystemInfo());
  if (req.method === 'GET' && pathname === '/api/system/metrics') {
    const range = url.searchParams.get('range') || '24h';
    const rangeMs = range === '7d' ? 7 * 86400000 : range === '3d' ? 3 * 86400000 : 86400000;
    const cutoff = Date.now() - rangeMs;
    const filtered = metricsHistory.filter((p) => p.ts >= cutoff);
    const points = downsample(filtered, 1440).map((p) => ({
      ts: p.ts,
      cpu: p.cpu,
      mem: p.memTotal > 0 ? Math.round((p.memUsed / p.memTotal) * 1000) / 10 : 0,
      swap: p.swapTotal > 0 ? Math.round((p.swapUsed / p.swapTotal) * 1000) / 10 : 0,
      disk: p.diskTotal > 0 ? Math.round((p.diskUsed / p.diskTotal) * 1000) / 10 : 0,
    }));
    return sendJson(res, 200, { range, points });
  }

  if (req.method === 'GET' && pathname === '/api/backups') return sendJson(res, 200, { creating: Boolean(backupPromise), restoring: Boolean(restorePromise), backups: listBackups() });
  if (req.method === 'GET' && pathname === '/api/backups/schedule') return sendJson(res, 200, getBackupSchedule());

  const backupDetailsMatch = pathname.match(/^\/api\/backups\/([^/]+)\/details$/);
  if (req.method === 'GET' && backupDetailsMatch) {
    const name = safeBackupName(decodeURIComponent(backupDetailsMatch[1]));
    const filePath = name ? path.join(BACKUPS_DIR, name) : '';
    if (!filePath || !fs.existsSync(filePath)) return sendJson(res, 404, { error: 'backup_not_found' });
    const manifest = await readBackupManifest(filePath);
    return sendJson(res, 200, {
      name,
      includesUploads: Boolean(manifest?.includesUploads),
      includesConfiguration: Boolean(manifest?.includesConfiguration),
      includesMemoryVectors: manifest?.includesMemoryVectors === true,
      version: `${manifest?.version || 'unknown'}`,
      source: manifest?.source === 'automatic' ? 'automatic' : 'manual',
    });
  }

  if (req.method === 'PUT' && pathname === '/api/backups/schedule') {
    const schedule = saveBackupSchedule(await readJson(req));
    void runScheduledBackupIfDue();
    return sendJson(res, 200, schedule);
  }

  const backupDownloadMatch = pathname.match(/^\/api\/backups\/([^/]+)\/download$/);
  if (req.method === 'GET' && backupDownloadMatch) {
    const name = safeBackupName(decodeURIComponent(backupDownloadMatch[1]));
    const filePath = name ? path.join(BACKUPS_DIR, name) : '';
    if (!filePath || !fs.existsSync(filePath)) return sendJson(res, 404, { error: 'backup_not_found' });
    const stat = fs.statSync(filePath);
    securityHeaders(res);
    res.writeHead(200, {
      'Content-Type': 'application/gzip',
      'Content-Length': stat.size,
      'Content-Disposition': `attachment; filename="${name}"`
    });
    return fs.createReadStream(filePath).pipe(res);
  }

  if (req.method === 'POST' && pathname === '/api/backups/import') {
    if (backupPromise || restorePromise || serverUpdateInProgress()) return sendJson(res, 409, { error: 'backup_operation_in_progress' });
    const originalName = path.basename(`${url.searchParams.get('filename') || ''}`);
    if (!originalName) return sendJson(res, 400, { error: 'backup_filename_required' });
    const uploadPath = path.join(BACKUPS_DIR, `.upload-${crypto.randomUUID()}`);
    try {
      await receiveUpload(req, uploadPath);
      return sendJson(res, 201, { ok: true, backup: await importBackup(uploadPath, originalName) });
    } catch (error) {
      fs.rmSync(uploadPath, { force: true });
      return sendJson(res, 400, { error: error.message || 'backup_import_failed' });
    }
  }

  const backupRestoreMatch = pathname.match(/^\/api\/backups\/([^/]+)\/restore$/);
  if (req.method === 'POST' && backupRestoreMatch) {
    if (backupPromise || restorePromise || serverUpdateInProgress()) return sendJson(res, 409, { error: 'backup_operation_in_progress' });
    const name = safeBackupName(decodeURIComponent(backupRestoreMatch[1]));
    if (!name) return sendJson(res, 400, { error: 'invalid_backup_name' });
    restorePromise = restoreBackup(name).finally(() => { restorePromise = null; });
    return sendJson(res, 200, await restorePromise);
  }

  const backupDeleteMatch = pathname.match(/^\/api\/backups\/([^/]+)$/);
  if (req.method === 'DELETE' && backupDeleteMatch) {
    if (backupPromise || restorePromise || serverUpdateInProgress()) return sendJson(res, 409, { error: 'backup_operation_in_progress' });
    const name = safeBackupName(decodeURIComponent(backupDeleteMatch[1]));
    const filePath = name ? path.join(BACKUPS_DIR, name) : '';
    if (!filePath || !fs.existsSync(filePath)) return sendJson(res, 404, { error: 'backup_not_found' });
    fs.rmSync(filePath);
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === 'POST' && pathname === '/api/backups') {
    if (backupPromise || restorePromise || serverUpdateInProgress()) return sendJson(res, 409, { error: 'backup_operation_in_progress' });
    const body = await readJson(req);
    backupPromise = createBackup({
      includeUploads: body.includeUploads === true,
      includeConfiguration: body.includeConfiguration === true,
      source: 'manual'
    })
      .finally(() => { backupPromise = null; });
    return sendJson(res, 201, { ok: true, backup: await backupPromise });
  }

  // ── OpenRouter providers proxy ─────────────────────────────────────────
  if (req.method === 'GET' && pathname === '/api/openrouter/providers') {
    try {
      const apiKeyId = url.searchParams.get('apiKeyId');
      const data = apiKeyId
        ? await openRouterAuthenticatedFetch('/providers', apiKeyId)
        : await openRouterFetch('/providers');
      return sendJson(res, 200, data);
    } catch (error) {
      return sendJson(res, 502, { error: error.message || 'openrouter_providers_failed' });
    }
  }

  // ── OpenRouter model search proxy ─────────────────────────────────────────
  if (req.method === 'GET' && pathname === '/api/openrouter/models') {
    const query = `${url.searchParams.get('q') || ''}`.trim();
    if (!query || query.length < 2) return sendJson(res, 400, { error: 'query_too_short' });
    try {
      const data = await openRouterFetch(`/models?q=${encodeURIComponent(query)}`);
      return sendJson(res, 200, data);
    } catch (error) {
      return sendJson(res, 502, { error: error.message || 'openrouter_models_search_failed' });
    }
  }

  if (req.method === 'GET' && pathname === '/api/openrouter/embedding-models') {
    const query = `${url.searchParams.get('q') || ''}`.trim();
    const apiKeyId = url.searchParams.get('apiKeyId');
    if (!query || query.length < 2) return sendJson(res, 400, { error: 'query_too_short' });
    try {
      return sendJson(res, 200, await listOpenRouterEmbeddingModels(query, apiKeyId));
    } catch (error) {
      return sendJson(res, 502, { error: error.message || 'openrouter_embedding_models_failed' });
    }
  }

  if (req.method === 'GET' && pathname === '/api/openrouter/rerank-models') {
    const query = `${url.searchParams.get('q') || ''}`.trim();
    const apiKeyId = url.searchParams.get('apiKeyId');
    if (!query || query.length < 2) return sendJson(res, 400, { error: 'query_too_short' });
    try {
      return sendJson(res, 200, await listOpenRouterRerankModels(query, apiKeyId));
    } catch (error) {
      return sendJson(res, 502, { error: error.message || 'openrouter_rerank_models_failed' });
    }
  }

  if (req.method === 'GET' && pathname === '/api/openrouter/decision-models') {
    const query = `${url.searchParams.get('q') || ''}`.trim();
    const apiKeyId = url.searchParams.get('apiKeyId');
    try {
      return sendJson(res, 200, await listOpenRouterDecisionModels(query, apiKeyId));
    } catch (error) {
      return sendJson(res, 502, { error: error.message || 'openrouter_decision_models_failed' });
    }
  }

  if (req.method === 'GET' && pathname === '/api/openrouter/speech-models') {
    try {
      const catalogs = await Promise.allSettled([
        openRouterFetch('/models?output_modalities=speech'),
        openRouterFetch('/audio/speech/models'),
      ]);
      const data = new Map();
      let foundCatalog = false;
      for (const result of catalogs) {
        if (result.status !== 'fulfilled') continue;
        const payload = result.value;
        const models = Array.isArray(payload) ? payload : payload?.data;
        if (!Array.isArray(models)) continue;
        foundCatalog = true;
        for (const model of models) {
          if (!model?.id) continue;
          const speech = model.output_modalities?.find((output) => output.type === 'speech');
          const voices = speech?.supported_parameters?.voice?.values ?? model.supported_voices;
          data.set(model.id, {
            id: model.id,
            name: model.name || model.id,
            voices: Array.isArray(voices)
              ? voices.filter((voice) => typeof voice === 'string')
              : data.get(model.id)?.voices ?? [],
          });
        }
      }
      if (!foundCatalog) throw new Error('invalid_openrouter_speech_catalog');
      return sendJson(res, 200, { data: [...data.values()] });
    } catch (error) {
      return sendJson(res, 502, { error: error.message || 'openrouter_speech_models_failed' });
    }
  }

  if (req.method === 'GET' && pathname === '/api/openrouter/transcription-models') {
    const query = `${url.searchParams.get('q') || ''}`.trim();
    const apiKeyId = url.searchParams.get('apiKeyId');
    if (!query || query.length < 2) return sendJson(res, 400, { error: 'query_too_short' });
    try {
      return sendJson(res, 200, await listOpenRouterTranscriptionModels(query, apiKeyId));
    } catch (error) {
      return sendJson(res, 502, { error: error.message || 'openrouter_transcription_models_failed' });
    }
  }

  if (req.method === 'GET' && pathname === '/api/openrouter/image-models') {
    const query = `${url.searchParams.get('q') || ''}`.trim();
    if (!query || query.length < 2) return sendJson(res, 400, { error: 'query_too_short' });
    try {
      return sendJson(res, 200, await listOpenRouterImageModels(query));
    } catch (error) {
      return sendJson(res, 502, { error: error.message || 'openrouter_image_models_failed' });
    }
  }

  // ── OpenRouter model provider endpoints ───────────────────────────────────
  const orEndpointsMatch = pathname.match(/^\/api\/openrouter\/models\/([^/]+)\/([^/]+)\/endpoints$/);
  if (req.method === 'GET' && orEndpointsMatch) {
    const author = encodeURIComponent(orEndpointsMatch[1]);
    const slug = encodeURIComponent(orEndpointsMatch[2]);
    if (!author || !slug) return sendJson(res, 400, { error: 'invalid_model_slug' });
    try {
      const apiKeyId = url.searchParams.get('apiKeyId');
      const endpoint = `/models/${author}/${slug}/endpoints`;
      const data = apiKeyId
        ? await openRouterAuthenticatedFetch(endpoint, apiKeyId)
        : await openRouterFetch(endpoint);
      return sendJson(res, 200, data);
    } catch (error) {
      return sendJson(res, 502, { error: error.message || 'openrouter_endpoints_failed' });
    }
  }

  // ── OpenRouter provider monitor (proxied to backend internal API) ────────
  if (pathname === '/api/image-generation/settings') {
    if (req.method === 'GET') {
      try {
        const runtime = await backendInternalRequest('/internal/admin/image-generation/settings');
        // Never expose stored secrets to the panel.
        if (runtime?.openrouter) runtime.openrouter.apiKey = '';
        if (runtime?.cloudflare) runtime.cloudflare.apiToken = '';
        return sendJson(res, 200, runtime);
      } catch (error) {
        return sendJson(res, 502, { error: error.message || 'image_generation_settings_failed' });
      }
    }
    if (req.method === 'PUT') {
      const body = await readJson(req);
      try {
        const runtime = await backendInternalRequest('/internal/admin/image-generation/settings', {
          method: 'PUT',
          body: JSON.stringify(body),
        });
        if (runtime?.openrouter) runtime.openrouter.apiKey = '';
        if (runtime?.cloudflare) runtime.cloudflare.apiToken = '';
        return sendJson(res, 200, runtime);
      } catch (error) {
        return sendJson(res, 400, { error: error.message || 'image_generation_settings_save_failed' });
      }
    }
  }

  if (pathname === '/api/decision/settings' || pathname === '/api/decision/test') {
    if (!['GET', 'PUT', 'POST'].includes(req.method)) return sendJson(res, 405, { error: 'method_not_allowed' });
    try {
      const options = { method: req.method };
      if (req.method !== 'GET') options.body = JSON.stringify(await readJson(req));
      return sendJson(res, 200, await backendInternalRequest('/internal/admin' + pathname.slice(4), options));
    } catch { return sendJson(res, 400, { error: 'decision_request_failed' }); }
  }

  if (['/api/cloud-tts/settings', '/api/elevenlabs-tts/settings'].includes(pathname) && ['GET', 'PUT'].includes(req.method)) {
    try {
      const body = req.method === 'PUT' ? JSON.stringify(await readJson(req)) : undefined;
      const runtime = await backendInternalRequest(pathname.replace('/api/', '/internal/admin/'), {
        method: req.method,
        body,
      });
      return sendJson(res, 200, runtime);
    } catch (error) {
      return sendJson(res, 502, { error: error.message || 'cloud_tts_settings_failed' });
    }
  }

  if (req.method === 'POST' && pathname === '/api/elevenlabs-tts/catalog') {
    try {
      return sendJson(res, 200, await backendInternalRequest('/internal/admin/elevenlabs-tts/catalog', {
        method: 'POST',
        body: JSON.stringify(await readJson(req)),
        timeoutMs: 35000,
      }));
    } catch (error) {
      return sendJson(res, error.status || 502, { error: error.message || 'elevenlabs_tts_catalog_failed' });
    }
  }

  if (req.method === 'POST' && ['/api/cloud-tts/preview', '/api/elevenlabs-tts/preview'].includes(pathname)) {
    const connection = new AbortController();
    const stop = () => connection.abort();
    res.once('close', stop);
    try {
      const audio = await backendInternalRequest(pathname.replace('/api/', '/internal/admin/'), {
        method: 'POST',
        body: JSON.stringify(await readJson(req)),
        responseType: 'buffer',
        timeoutMs: 65000,
        signal: connection.signal,
      });
      res.writeHead(200, {
        'Content-Type': 'audio/wav',
        'Content-Length': audio.length,
        'Cache-Control': 'no-store',
      });
      return res.end(audio);
    } catch (error) {
      if (connection.signal.aborted) return;
      return sendJson(res, error.status || 502, { error: error.message || 'cloud_tts_preview_failed' });
    } finally {
      res.removeListener('close', stop);
    }
  }

  if (pathname === '/api/transcription/settings') {
    if (req.method === 'GET') {
      try {
        return sendJson(res, 200, await backendInternalRequest('/internal/admin/transcription/settings'));
      } catch (error) {
        return sendJson(res, 502, { error: error.message || 'transcription_settings_failed' });
      }
    }
    if (req.method === 'PUT') {
      const body = await readJson(req);
      try {
        return sendJson(res, 200, await backendInternalRequest('/internal/admin/transcription/settings', {
          method: 'PUT',
          body: JSON.stringify(body),
        }));
      } catch (error) {
        return sendJson(res, 400, { error: error.message || 'transcription_settings_save_failed' });
      }
    }
  }

  if (req.method === 'GET' && pathname === '/api/transcription/status') {
    try {
      return sendJson(res, 200, await backendInternalRequest('/internal/admin/transcription/status?refresh=1'));
    } catch (error) {
      return sendJson(res, 502, { error: error.message || 'transcription_status_failed' });
    }
  }

  if (pathname === '/api/web-search/runtime') {
    if (req.method === 'GET') {
      try {
        return sendJson(res, 200, await backendInternalRequest('/internal/admin/web-search/runtime'));
      } catch (error) {
        return sendJson(res, 502, { error: error.message || 'web_search_settings_failed' });
      }
    }
    if (req.method === 'PUT') {
      const body = await readJson(req);
      try {
        return sendJson(res, 200, await backendInternalRequest('/internal/admin/web-search/runtime', {
          method: 'PUT',
          body: JSON.stringify(body),
        }));
      } catch (error) {
        return sendJson(res, 400, { error: error.message || 'web_search_settings_save_failed' });
      }
    }
  }

  if (pathname === '/api/vector-memory/settings') {
    if (req.method === 'GET') {
      try {
        const runtime = await backendInternalRequest('/internal/admin/vector-memory/settings');
        removeLegacyVectorMemoryEnv();
        return sendJson(res, 200, runtime);
      } catch (error) {
        return sendJson(res, 502, { error: error.message || 'vector_memory_settings_failed' });
      }
    }
    if (req.method === 'PUT') {
      const body = await readJson(req);
      try {
        return sendJson(res, 200, await backendInternalRequest('/internal/admin/vector-memory/settings', {
          method: 'PUT', body: JSON.stringify(body),
        }));
      } catch (error) {
        return sendJson(res, 400, { error: error.message || 'vector_memory_settings_save_failed' });
      }
    }
  }

  if (req.method === 'GET' && pathname === '/api/vector-memory/collections') {
    try {
      return sendJson(res, 200, await backendInternalRequest('/internal/admin/vector-memory/collections'));
    } catch (error) {
      return sendJson(res, 502, { error: error.message || 'vector_memory_collections_failed' });
    }
  }

  if (req.method === 'POST' && pathname === '/api/vector-memory/migrate-embedding') {
    const body = await readJson(req);
    try {
      return sendJson(res, 200, await backendInternalRequest('/internal/admin/vector-memory/migrate-embedding', {
        method: 'POST', body: JSON.stringify(body), timeoutMs: 30 * 60 * 1000,
      }));
    } catch (error) {
      return sendJson(res, 400, { error: error.message || 'vector_memory_embedding_migration_failed' });
    }
  }

  const vectorCollectionMatch = pathname.match(/^\/api\/vector-memory\/collections\/([^/]+)$/);
  if (vectorCollectionMatch) {
    const name = encodeURIComponent(decodeURIComponent(vectorCollectionMatch[1]));
    if (req.method === 'DELETE') {
      try {
        return sendJson(res, 200, await backendInternalRequest(`/internal/admin/vector-memory/collections/${name}`, { method: 'DELETE' }));
      } catch (error) {
        return sendJson(res, 400, { error: error.message || 'vector_memory_collection_delete_failed' });
      }
    }
  }

  const activateVectorCollectionMatch = pathname.match(/^\/api\/vector-memory\/collections\/([^/]+)\/activate$/);
  if (req.method === 'POST' && activateVectorCollectionMatch) {
    const name = encodeURIComponent(decodeURIComponent(activateVectorCollectionMatch[1]));
    try {
      return sendJson(res, 200, await backendInternalRequest(`/internal/admin/vector-memory/collections/${name}/activate`, { method: 'POST' }));
    } catch (error) {
      return sendJson(res, 400, { error: error.message || 'vector_memory_collection_activate_failed' });
    }
  }

  if (req.method === 'POST' && pathname === '/api/vector-memory/migrate-to-qdrant') {
    try {
      return sendJson(res, 200, await backendInternalRequest('/internal/admin/vector-memory/migrate-to-qdrant', {
        method: 'POST', timeoutMs: 10 * 60 * 1000,
      }));
    } catch (error) {
      return sendJson(res, 400, { error: error.message || 'vector_memory_migration_failed' });
    }
  }

  if (req.method === 'GET' && pathname === '/api/web-search/stats') {
    try {
      return sendJson(res, 200, await backendInternalRequest('/internal/admin/web-search/stats'));
    } catch (error) {
      return sendJson(res, 502, { error: error.message || 'web_search_stats_failed' });
    }
  }

  if (pathname === '/api/web-reader/runtime') {
    if (req.method === 'GET') {
      try {
        return sendJson(res, 200, await backendInternalRequest('/internal/admin/web-reader/runtime'));
      } catch (error) {
        return sendJson(res, 502, { error: error.message || 'web_reader_settings_failed' });
      }
    }
    if (req.method === 'PUT') {
      const body = await readJson(req);
      try {
        return sendJson(res, 200, await backendInternalRequest('/internal/admin/web-reader/runtime', {
          method: 'PUT',
          body: JSON.stringify(body),
        }));
      } catch (error) {
        return sendJson(res, 400, { error: error.message || 'web_reader_settings_save_failed' });
      }
    }
  }

  if (req.method === 'GET' && pathname === '/api/web-reader/stats') {
    try {
      return sendJson(res, 200, await backendInternalRequest('/internal/admin/web-reader/stats'));
    } catch (error) {
      return sendJson(res, 502, { error: error.message || 'web_reader_stats_failed' });
    }
  }

  if (pathname === '/api/openrouter-monitor/settings') {
    if (req.method === 'GET') {
      try {
        return sendJson(res, 200, await backendInternalRequest('/internal/admin/openrouter-monitor/settings'));
      } catch (error) {
        return sendJson(res, 502, { error: error.message || 'monitor_settings_failed' });
      }
    }
    if (req.method === 'PUT') {
      const body = await readJson(req);
      try {
        return sendJson(res, 200, await backendInternalRequest('/internal/admin/openrouter-monitor/settings', {
          method: 'PUT',
          body: JSON.stringify(body),
        }));
      } catch (error) {
        return sendJson(res, 400, { error: error.message || 'monitor_settings_save_failed' });
      }
    }
  }

  if (req.method === 'GET' && pathname === '/api/openrouter-monitor/status') {
    try {
      return sendJson(res, 200, await backendInternalRequest('/internal/admin/openrouter-monitor/status', { timeoutMs: 15000 }));
    } catch (error) {
      return sendJson(res, 502, { error: error.message || 'monitor_status_failed' });
    }
  }

  if (req.method === 'POST' && pathname === '/api/openrouter-monitor/check') {
    const body = await readJson(req);
    try {
      // A full cycle fetches every unique model slug with a 12s timeout each —
      // allow plenty of time before the manager gives up.
      return sendJson(res, 200, await backendInternalRequest('/internal/admin/openrouter-monitor/check', {
        method: 'POST',
        body: JSON.stringify(body || {}),
        timeoutMs: 300000,
      }));
    } catch (error) {
      return sendJson(res, 502, { error: error.message || 'monitor_check_failed' });
    }
  }

  if (req.method === 'POST' && pathname === '/api/openrouter-monitor/test-notification') {
    const body = await readJson(req);
    try {
      return sendJson(res, 200, await backendInternalRequest('/internal/admin/openrouter-monitor/test-notification', {
        method: 'POST',
        body: JSON.stringify(body || {}),
        timeoutMs: 30000,
      }));
    } catch (error) {
      return sendJson(res, 502, { error: error.message || 'monitor_test_notification_failed' });
    }
  }

  // ── OpenRouter model billing info proxy (admin panel billing setup) ──────
  const orBillingMatch = pathname.match(/^\/api\/models\/([^/]+)\/billing$/);
  if (orBillingMatch) {
    const modelId = decodeURIComponent(orBillingMatch[1]);
    const safePath = `/internal/admin/models/${encodeURIComponent(modelId)}/billing`;
    if (req.method === 'GET') {
      try {
        return sendJson(res, 200, await backendInternalRequest(safePath));
      } catch { return sendJson(res, 404, { error: 'model_override_not_found' }); }
    }
    if (req.method === 'PUT') {
      const body = await readJson(req);
      return sendJson(res, 200, await backendInternalRequest(safePath, {
        method: 'PUT',
        body: JSON.stringify(body),
      }));
    }
  }

  if (req.method === 'POST' && pathname === '/api/image-model/check') {
    const body = await readJson(req);
    try {
      if (body.provider === 'cloudflare') {
        return sendJson(res, 200, await getCloudflareImageCapabilities(body));
      }
      return sendJson(res, 200, await getOpenRouterImageCapabilities(body));
    } catch (error) {
      return sendJson(res, 400, { error: error.message || 'image_model_check_failed' });
    }
  }

  if (req.method === 'PUT' && pathname === '/api/settings') {
    if (applyPromise || serverUpdateInProgress()) return sendJson(res, 409, { error: 'configuration_is_being_applied' });
    let input;
    try {
      input = await readJson(req, 2 * 1024 * 1024);
      await backendInternalRequest('/internal/admin/model-settings', { method: 'PUT', body: JSON.stringify(input) });
      saveSettings(input);
    } catch (error) {
      return sendJson(res, 400, { error: error.message || 'invalid_settings' });
    }
    // Image generation lives in the backend DB now: forward the panel payload
    // to the runtime API. Done BEFORE applyConfiguration — the DB write survives
    // container restarts, and a failure here should block the restart so the
    // admin can retry instead of silently losing image settings.
    if (input.imageGeneration && typeof input.imageGeneration === 'object') {
      try {
        await backendInternalRequest('/internal/admin/image-generation/settings', {
          method: 'PUT',
          body: JSON.stringify(input.imageGeneration),
          timeoutMs: 10_000,
        });
        removeLegacyImageGenerationEnv();
      } catch (error) {
        return sendJson(res, 502, { error: `image_generation_settings_failed: ${error.message || 'unknown'}` });
      }
    }
    applyPromise = applyConfiguration().finally(() => { applyPromise = null; });
    await applyPromise;
    return sendJson(res, 200, { ok: true, settings: publicSettings() });
  }

  if (req.method === 'PUT' && pathname === '/api/account') {
    const body = await readJson(req);
    const username = `${body.username || ''}`.trim();
    const currentPassword = `${body.currentPassword || ''}`;
    const newPassword = `${body.newPassword || ''}`;
    if (!verifyPassword(currentPassword, authConfig)) return sendJson(res, 403, { error: 'current_password_invalid' });
    if (!username || newPassword.length < 12) return sendJson(res, 400, { error: 'username_and_12_character_password_required' });
    authConfig = { username, ...hashPassword(newPassword), updatedAt: new Date().toISOString() };
    atomicWrite(AUTH_FILE, `${JSON.stringify(authConfig, null, 2)}\n`);
    fs.rmSync(PENDING_PASSWORD_FILE, { force: true });
    sessions.clear();
    persistSessions();
    return sendJson(res, 200, { ok: true });
  }
  return sendJson(res, 404, { error: 'not_found' });
}

const requestHandler = (req, res, localControl = false) => {
  const track = req.url.startsWith('/api/') && !req.url.startsWith('/api/security/rotation');
  if (track) activeApiRequests++;
  return Promise.resolve(handleRequest(req, res, localControl)).catch((error) => {
  console.error('[manager]', error);
  if (!res.headersSent) sendJson(res, 500, { error: error.message || 'internal_error' });
  else res.end();
  }).finally(() => { if (track) activeApiRequests--; });
};

let server;
if (process.env.ADMIN_TLS === '1') {
  const certPath = process.env.ADMIN_TLS_CERT || path.join(CONFIG_DIR, 'tls.crt');
  const keyPath = process.env.ADMIN_TLS_KEY || path.join(CONFIG_DIR, 'tls.key');
  server = https.createServer({ cert: fs.readFileSync(certPath), key: fs.readFileSync(keyPath) }, requestHandler);
} else server = http.createServer(requestHandler);

// Backup archives can take longer than Node's five-minute default to upload
// over a slow connection. Size is still bounded by MAX_BACKUP_UPLOAD_BYTES.
server.requestTimeout = 60 * 60 * 1000;

server.listen(PORT, '0.0.0.0', () => console.log(`Chatter Manager is listening on ${process.env.ADMIN_TLS === '1' ? 'https' : 'http'}://0.0.0.0:${PORT}`));
if (process.platform === 'linux') {
  try { listenControlSocket(CONFIG_DIR, requestHandler); }
  catch (error) { console.error('[manager] local control socket unavailable:', error.message); }
}
scheduleComposeBootstrap();
// Never reconcile/start data services ahead of interrupted rotation recovery.
void secretRotation.recover().catch(() => { console.error('[manager] secret rotation recovery requires attention'); });

setTimeout(() => { void runScheduledBackupIfDue(); }, 10000).unref();
setInterval(() => { void runScheduledBackupIfDue(); }, 5 * 60 * 1000).unref();
void collectMetricsSnapshot();
setInterval(() => { void collectMetricsSnapshot(); }, METRICS_INTERVAL_MS).unref();
