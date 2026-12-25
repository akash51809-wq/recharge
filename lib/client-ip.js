'use strict';

const net = require('node:net');

/**
 * Checks if two IP addresses are equal (normalizing IPv6-mapped IPv4).
 */
function normalizeIp(ip) {
  return String(ip || '').replace(/^::ffff:/i, '').trim().toLowerCase();
}

function isIpEqual(ip1, ip2) {
  const c1 = normalizeIp(ip1);
  const c2 = normalizeIp(ip2);
  if (!c1 || !c2) return false;
  return c1 === c2;
}

/**
 * Checks whether an incoming socket remote IP is a designated trusted reverse proxy.
 */
function isTrustedProxy(socketIp) {
  if (!socketIp) return false;
  const cleanSocket = normalizeIp(socketIp);

  // If TRUST_PROXY is set to 'false' explicitly, disable proxy trust
  if (process.env.TRUST_PROXY === 'false') {
    return false;
  }

  // Local loopback (127.0.0.1, ::1) is the standard reverse proxy on Render, Nginx, and cloud platforms
  if (cleanSocket === '127.0.0.1' || cleanSocket === '::1') {
    return true;
  }

  // Private network ranges (Render, Docker, Kubernetes, AWS VPC)
  if (
    cleanSocket.startsWith('10.') ||
    cleanSocket.startsWith('192.168.') ||
    /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(cleanSocket) ||
    /^100\.(6[4-9]|[7-9][0-9]|1[0-1][0-9]|12[0-7])\./.test(cleanSocket)
  ) {
    return true;
  }

  // If explicit comma-separated TRUSTED_PROXIES list is provided
  if (process.env.TRUSTED_PROXIES) {
    const list = process.env.TRUSTED_PROXIES
      .split(',')
      .map((s) => normalizeIp(s))
      .filter(Boolean);
    if (list.includes(cleanSocket)) {
      return true;
    }
  }

  return false;
}

/**
 * Resolves the genuine client IP address.
 * Prevents IP spoofing:
 *  - X-Forwarded-For / CF-Connecting-IP are ONLY inspected when the direct socket is a trusted proxy.
 *  - X-Forwarded-For is walked right-to-left skipping trusted proxy hops, so attacker-injected
 *    leftmost X-Forwarded-For values cannot spoof a whitelisted IP.
 */
function getClientIp(request) {
  const socketIp = normalizeIp(request?.socket?.remoteAddress || '');

  // If the direct connection is NOT from a trusted proxy, ignore ALL forwarded headers
  if (!isTrustedProxy(socketIp)) {
    return socketIp || '127.0.0.1';
  }

  // 1. Cloudflare edge header
  const cfIp = request?.headers?.['cf-connecting-ip'];
  if (cfIp && typeof cfIp === 'string') {
    const cleanCf = normalizeIp(cfIp);
    if (net.isIP(cleanCf)) return cleanCf;
  }

  // 2. True-Client-IP
  const trueIp = request?.headers?.['true-client-ip'];
  if (trueIp && typeof trueIp === 'string') {
    const cleanTrue = normalizeIp(trueIp);
    if (net.isIP(cleanTrue)) return cleanTrue;
  }

  // 3. X-Forwarded-For (walk right-to-left stopping at the rightmost non-trusted-proxy IP)
  const forwarded = request?.headers?.['x-forwarded-for'];
  if (forwarded && typeof forwarded === 'string') {
    const parts = forwarded
      .split(',')
      .map((p) => normalizeIp(p))
      .filter((p) => net.isIP(p));
    for (let i = parts.length - 1; i >= 0; i--) {
      if (!isTrustedProxy(parts[i])) {
        return parts[i];
      }
    }
    if (parts.length > 0) {
      return parts[0];
    }
  }

  const realIp = request?.headers?.['x-real-ip'];
  if (realIp && typeof realIp === 'string') {
    const cleanReal = normalizeIp(realIp);
    if (net.isIP(cleanReal)) return cleanReal;
  }

  return socketIp || '127.0.0.1';
}

/**
 * Verifies if the resolved client IP is included in the approved whitelist.
 * Does not grant automatic bypass for loopback unless loopback is explicitly whitelisted.
 */
function verifyIpWhitelisted(clientIp, allowedIps = []) {
  if (!allowedIps || allowedIps.length === 0) return true;
  const cleanClient = normalizeIp(clientIp);
  if (!net.isIP(cleanClient)) return false;
  return allowedIps.some((allowed) => {
    const cleanAllowed = normalizeIp(allowed);
    return net.isIP(cleanAllowed) && cleanAllowed === cleanClient;
  });
}

module.exports = {
  getClientIp,
  isTrustedProxy,
  verifyIpWhitelisted,
  isIpEqual,
};
