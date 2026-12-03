import 'node:process';

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export const config = {
  port: num('PORT', 3000),
  databaseUrl: process.env.DATABASE_URL && process.env.DATABASE_URL.trim() !== '' ? process.env.DATABASE_URL.trim() : null,
  slowOrderMinutes: num('SLOW_ORDER_MINUTES', 15),
  alertReappearMinutes: num('ALERT_REAPPEAR_MINUTES', 10),
  seedDays: num('SEED_DAYS', 14),
  isProduction: process.env.NODE_ENV === 'production',
};

export type AppConfig = typeof config;
