/**
 * Our own callers, by req.ip: e.g. a backend on the same host calling this API directly
 * (RATE_LIMIT_EXEMPT_IPS=127.0.0.1,::1), whose requests would otherwise share the public budget.
 * Requests that come through a proxy named in TRUST_PROXY carry the client's address, not these.
 */
const exemptIps = (): string[] =>
  (process.env.RATE_LIMIT_EXEMPT_IPS || '').split(',').map(ip => ip.trim()).filter(Boolean);

export const hasExemptCallers = (): boolean => exemptIps().length > 0;

export const isExemptCaller = (ip: string | undefined): boolean =>
  exemptIps().includes((ip || '').replace(/^::ffff:/, ''));
