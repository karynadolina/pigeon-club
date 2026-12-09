import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { FastifyError, FastifyInstance, FastifyRequest } from 'fastify';

/**
 * Everything that protects the HTTP surface, in one place:
 *
 *  - browsers on other sites cannot post events into the app (no CSRF-style injection),
 *    also not through a domain of their own pointed at this machine (DNS rebinding);
 *  - an optional shared token for POST /events;
 *  - security headers, with a Content-Security-Policy that allows no inline or third-party code;
 *  - internal errors are logged in full and answered without detail.
 *
 * What this does not do (per-timer credentials, TLS, rate limiting) is in docs/security.*.md.
 */

export interface SecurityConfig {
  /** When set, POST /events needs `Authorization: Bearer <token>`. Reading stays open. */
  ingestToken?: string;
  /**
   * Public DNS names under which a browser may change data. Not needed for IP addresses,
   * localhost and names that exist only in a local network, and never for timers and scripts.
   */
  allowedHosts?: readonly string[];
}

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'content-security-policy': CONTENT_SECURITY_POLICY,
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
};

export function hardenApp(app: FastifyInstance, { ingestToken, allowedHosts = [] }: SecurityConfig): void {
  const trustedHosts = new Set(allowedHosts.map((host) => host.trim().toLowerCase()).filter(Boolean));
  app.addHook('onRequest', async (request, reply) => {
    const changesState = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
    if (!changesState) return;
    const refusal = refuseBrowserRequest(request, trustedHosts);
    if (refusal) return reply.code(403).send(refusal);
    if (ingestToken && !presentsToken(request, ingestToken)) {
      return reply.code(401).header('www-authenticate', 'Bearer').send({ error: 'unauthorized' });
    }
  });

  app.addHook('onSend', async (_request, reply) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) reply.header(name, value);
    // Static files set their own caching; API answers are club data and are never cached.
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store');
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 400 && status < 500) {
      // Fastify's own complaints about the request (broken JSON, body too large) are safe to show.
      return reply.code(status).send({ error: 'bad_request', details: [error.message] });
    }
    // Database messages and stack traces stay in the log. The sender gets a 500 and retries.
    request.log.error({ err: error, method: request.method, url: request.url }, 'request failed');
    return reply.code(500).send({ error: 'internal_error' });
  });
}

/**
 * JSON.parse that drops "__proto__" keys, like Fastify's own JSON parser is configured to do.
 * Nothing in the app merges request objects into others, this just keeps both parsers alike.
 */
export function parseJsonBody(text: string): unknown {
  return JSON.parse(text, (key, value) => (key === '__proto__' ? undefined : value));
}

/**
 * A web page on another site can make a visitor's browser POST to this app without asking
 * (a "simple" request needs no CORS preflight). Browsers label such requests; timers, scripts
 * and curl send neither header, so they are not affected.
 *
 * Returns the answer for a request that must be refused, or null.
 */
function refuseBrowserRequest(
  request: FastifyRequest,
  trustedHosts: ReadonlySet<string>,
): { error: string; details?: string[] } | null {
  const crossSite = { error: 'cross_site_request_refused' };
  const origin = request.headers.origin;
  const fetchSite = request.headers['sec-fetch-site'];
  if (origin === undefined && fetchSite === undefined) return null; // not a browser

  let host: URL;
  try {
    host = new URL(`http://${request.headers.host ?? ''}`);
  } catch {
    return crossSite;
  }
  if (origin === undefined) {
    if (fetchSite !== 'same-origin') return crossSite;
  } else {
    let from: URL;
    try {
      from = new URL(origin);
    } catch {
      return crossSite; // "null" (sandboxed frame, file://) or garbage
    }
    // A REST client extension is something the user installed and operates, not a page they wandered onto.
    if (from.protocol.endsWith('-extension:')) return null;
    if (from.host.toLowerCase() !== host.host.toLowerCase()) return crossSite;
  }

  // The page and the app share a name. That still proves nothing if the name is the attacker's:
  // a public domain can be pointed at this machine after the page has loaded (DNS rebinding),
  // and the browser then treats the attacker's page and this app as one site.
  if (cannotBeRebound(host.hostname) || trustedHosts.has(bareName(host.hostname))) return null;
  const name = bareName(host.hostname).slice(0, 100); // the name comes from the request
  return {
    error: 'host_not_allowed',
    details: [`browsers may change data only through a trusted name; to trust ${name}, add it to ALLOWED_HOSTS`],
  };
}

/** Names nobody can register in public DNS: only those an attacker cannot point somewhere else. */
const LOCAL_ONLY_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa', '.test'];

const bareName = (hostname: string) =>
  hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');

function cannotBeRebound(hostname: string): boolean {
  const name = bareName(hostname);
  if (isIP(name) !== 0 || name === 'localhost') return true;
  if (!name.includes('.')) return true; // a single label is a machine in the local network
  return LOCAL_ONLY_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

function presentsToken(request: FastifyRequest, expected: string): boolean {
  const header = request.headers.authorization ?? '';
  const presented = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
  // Hash both sides so the comparison takes the same time whatever was sent.
  const digest = (text: string) => createHash('sha256').update(text).digest();
  return timingSafeEqual(digest(presented), digest(expected));
}
