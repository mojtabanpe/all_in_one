import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { Agent, ProxyAgent } from 'undici';

/** Addresses a user-supplied url must not reach (SSRF), unless the operator allows it. */
const PRIVATE_V4 = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  PRIVATE_V4.addSubnet(net, bits, 'ipv4');
const GLOBAL_V6 = new BlockList();
GLOBAL_V6.addSubnet('2000::', 3, 'ipv6');
const MAPPED_V4 = new BlockList();
MAPPED_V4.addSubnet('::ffff:0:0', 96, 'ipv6');
const PRIVATE_V6 = new BlockList();
for (const [net, bits] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const)
  PRIVATE_V6.addSubnet(net, bits, 'ipv6');

export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (!family) return true;
  if (family === 4) return PRIVATE_V4.check(address, 'ipv4');
  if (MAPPED_V4.check(address, 'ipv6'))
    return PRIVATE_V4.check(address, 'ipv6');
  return !GLOBAL_V6.check(address, 'ipv6') || PRIVATE_V6.check(address, 'ipv6');
}

export const PRIVATE_NETWORK_MESSAGE = 'این نشانی به شبکه داخلی سرور می‌رسد';

/**
 * A DNS lookup that refuses private and loopback addresses. It runs for the
 * address actually connected to, so DNS rebinding can't slip past it.
 */
export function guardedLookup(allowPrivate: boolean): LookupFunction {
  return (hostname, options, callback) => {
    dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) return callback(error, '', 0);
      const list = addresses as LookupAddress[];
      if (
        !list.length ||
        (!allowPrivate && list.some((a) => isPrivateAddress(a.address)))
      )
        return callback(new Error(PRIVATE_NETWORK_MESSAGE), '', 0);
      if (options.all)
        return (callback as unknown as (e: null, a: LookupAddress[]) => void)(
          null,
          list,
        );
      callback(null, list[0].address, list[0].family);
    });
  };
}

/** Throws for urls that name a private address directly (the lookup never runs for IPs). */
export function assertPublicUrl(url: URL, allowPrivate: boolean): void {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!allowPrivate && isIP(host) && isPrivateAddress(host))
    throw new Error(PRIVATE_NETWORK_MESSAGE);
}

const agents = new Map<boolean, Agent>();
/** An undici dispatcher using the guarded lookup. */
export function guardedAgent(allowPrivate: boolean): Agent {
  let agent = agents.get(allowPrivate);
  if (!agent) {
    agent = new Agent({ connect: { lookup: guardedLookup(allowPrivate) } });
    agents.set(allowPrivate, agent);
  }
  return agent;
}

const proxies = new Map<string, ProxyAgent>();
/**
 * A dispatcher through the user's own HTTP proxy (e.g. http://127.0.0.1:7890 on the
 * server). The proxy resolves the target itself, so the guarded lookup does not run
 * for it; the target's IP literal is still checked by assertPublicUrl.
 */
export function proxyAgent(url: string): ProxyAgent {
  let agent = proxies.get(url);
  if (!agent) {
    if (proxies.size >= 50) {
      const [first, old] = proxies.entries().next().value as [
        string,
        ProxyAgent,
      ];
      proxies.delete(first);
      void old.close();
    }
    agent = new ProxyAgent(url);
    proxies.set(url, agent);
  }
  return agent;
}
