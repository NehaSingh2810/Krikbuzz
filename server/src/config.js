import dotenv from 'dotenv';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const parseBool = (val, fallback) => {
  if (val === undefined || val === '') return fallback;
  return String(val).toLowerCase() === 'true' || val === '1';
};

const parseIntEnv = (val, fallback) => {
  const n = Number.parseInt(val, 10);
  return Number.isFinite(n) ? n : fallback;
};

const detectedProvider = (() => {
  if (process.env.AI_PROVIDER) return process.env.AI_PROVIDER.toLowerCase().trim();
  if (process.env.GEMINI_API_KEY) return 'gemini';
  if (process.env.GROQ_API_KEY) return 'groq';
  if (process.env.OPENAI_API_KEY) return 'openai';
  if (process.env.OPENROUTER_API_KEY) return 'openrouter';
  return 'local';
})();

const DEFAULT_JWT_SECRET = 'krikbuzz-dev-secret-change-in-production-9f8e7d6c5b4a';

export const config = {
  port: parseIntEnv(process.env.PORT, 3001),
  host: process.env.HOST || '0.0.0.0',
  nodeEnv: process.env.NODE_ENV || 'development',
  instanceId: process.env.INSTANCE_ID || `node-${process.pid}-${crypto.randomBytes(2).toString('hex')}`,
  jwtSecret: process.env.JWT_SECRET || DEFAULT_JWT_SECRET,
  tokenTtlSeconds: parseIntEnv(process.env.TOKEN_TTL_SECONDS, 60 * 60 * 24 * 7), // 7 days
  adminEmail: (process.env.ADMIN_EMAIL || 'admin@krikbuzz.live').toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || 'Admin@1234',
  adminName: process.env.ADMIN_NAME || 'Match Admin',
  dbPath: process.env.DB_PATH
    ? path.resolve(process.cwd(), process.env.DB_PATH)
    : path.resolve(__dirname, '../data/krikbuzz.db'),
  simulatorEnabled: parseBool(process.env.SIMULATOR_ENABLED, true),
  simulatorIntervalMs: Math.max(500, Math.min(3000, parseIntEnv(process.env.SIMULATOR_INTERVAL_MS, 2500))),
  demoOversPerInnings: Math.max(2, parseIntEnv(process.env.DEMO_OVERS_PER_INNINGS, 5)),
  redisUrl: process.env.REDIS_URL || '',
  vapid: {
    publicKey: process.env.VAPID_PUBLIC_KEY || '',
    privateKey: process.env.VAPID_PRIVATE_KEY || '',
    subject: process.env.VAPID_SUBJECT || 'mailto:alerts@krikbuzz.live',
  },
  ai: {
    provider: detectedProvider,
    timeoutMs: parseIntEnv(process.env.AI_TIMEOUT_MS, 6000),
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    geminiModel: process.env.GEMINI_MODEL || 'gemini-2.0-flash',
    groqApiKey: process.env.GROQ_API_KEY || '',
    groqModel: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
    openaiApiKey: process.env.OPENAI_API_KEY || '',
    openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    openrouterApiKey: process.env.OPENROUTER_API_KEY || '',
    openrouterModel: process.env.OPENROUTER_MODEL || 'google/gemini-2.0-flash-001',
  },
  chatRateLimit: {
    maxMessages: 5,
    windowMs: 10_000,
  },
  clientDistPath: path.resolve(__dirname, '../../client/dist'),
};

if (config.nodeEnv === 'production' && config.jwtSecret === DEFAULT_JWT_SECRET) {
  console.warn('[config] WARNING: Using default JWT_SECRET in production. Set JWT_SECRET in your environment.');
}
