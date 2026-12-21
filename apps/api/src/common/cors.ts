const LAN_DEVELOPMENT_ORIGIN = 'http://192.168.1.11:3001';

export function resolveCorsOrigins(configuredOrigins: string, environment: string | undefined) {
  const origins = configuredOrigins.split(',').map((origin) => origin.trim()).filter(Boolean);
  for (const origin of origins) {
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      throw new Error(`CORS origin is invalid: ${origin}`);
    }
    if (origin.includes('*') || !['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== origin) {
      throw new Error('CORS origins must be explicit HTTP(S) origins when credentials are enabled.');
    }
  }
  if (environment !== 'production') origins.push(LAN_DEVELOPMENT_ORIGIN);
  return [...new Set(origins)];
}
