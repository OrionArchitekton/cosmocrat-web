import crypto from 'crypto';

const INSECURE_SALT_PLACEHOLDERS = new Set([
  ['change', 'me'].join('-'),
  'changeme',
  ['replace', 'me'].join('-'),
  'placeholder',
  'default',
]);

let ephemeralDevSalt: string | undefined;

function firstIpFromXForwardedFor(xff: string) {
  // X-Forwarded-For can be a comma separated list.
  return xff
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)[0];
}

export function isProductionDeployment(): boolean {
  if (process.env.SITE_ENV === 'production') return true;
  if (process.env.VERCEL_ENV === 'production') return true;
  if (
    process.env.NODE_ENV === 'production' &&
    !process.env.SITE_ENV &&
    !process.env.VERCEL_ENV
  ) {
    return true;
  }
  return false;
}

const MIN_PRODUCTION_SALT_LENGTH = 16;

export function resolveIpHashSalt(): string {
  const configured = process.env.IP_HASH_SALT?.trim();
  if (configured) {
    if (INSECURE_SALT_PLACEHOLDERS.has(configured.toLowerCase())) {
      throw new Error('IP_HASH_SALT must not use a placeholder value.');
    }
    if (isProductionDeployment() && configured.length < MIN_PRODUCTION_SALT_LENGTH) {
      throw new Error(
        `IP_HASH_SALT must be at least ${MIN_PRODUCTION_SALT_LENGTH} characters in production.`
      );
    }
    return configured;
  }

  if (isProductionDeployment()) {
    throw new Error('IP_HASH_SALT is required in production.');
  }

  if (!ephemeralDevSalt) {
    ephemeralDevSalt = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralDevSalt;
}

export function assertIpHashConfig(): void {
  resolveIpHashSalt();
}

export function getRequestIp(req: Request): string | undefined {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return firstIpFromXForwardedFor(xff);

  // Vercel / other proxies sometimes set this
  const realIp = req.headers.get('x-real-ip');
  if (realIp) return realIp.trim();

  return undefined;
}

export function hashIp(ip: string | undefined): string | undefined {
  if (!ip) return undefined;
  const salt = resolveIpHashSalt();
  return crypto.createHash('sha256').update(`${ip}|${salt}`).digest('hex');
}
