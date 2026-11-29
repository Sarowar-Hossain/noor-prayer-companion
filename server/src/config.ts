import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z.string().url().default('postgres://noor@127.0.0.1:54329/noor'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  GOOGLE_CLIENT_IDS: z.string().default('').transform((value) => value.split(',').map((id) => id.trim()).filter(Boolean)),
  /** Google OAuth "Web application" client used by the browser sign-in flow (desktop app). Optional. */
  GOOGLE_WEB_CLIENT_ID: z.string().default(''),
  GOOGLE_WEB_CLIENT_SECRET: z.string().default(''),
  /** Comma-separated: the only addresses that may use the admin panel. Empty = any editor/admin (development). */
  ADMIN_EMAILS: z.string().default('').transform((value) => value.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)),
  /** Shown on the public privacy page. */
  CONTACT_EMAIL: z.string().default(''),
  PUBLIC_URL: z.string().url().default('http://127.0.0.1:8787'),
  /** Only behind a reverse proxy that sets X-Forwarded-For: otherwise clients could fake their IP to dodge rate limits. */
  TRUST_PROXY: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ');
    throw new Error(`Invalid server configuration: ${problems}`);
  }
  return parsed.data;
}
