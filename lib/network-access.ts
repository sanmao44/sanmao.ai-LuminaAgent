import { networkInterfaces } from 'node:os';

/** Private IPv4 addresses other devices can use to reach this workstation. */
export function getLanAccessAddresses(): string[] {
  const addresses = Object.values(networkInterfaces()).flatMap((entries) => entries ?? [])
    .filter((entry) => entry.family === 'IPv4' && !entry.internal)
    .map((entry) => entry.address)
    .filter((address) => /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/u.test(address));
  return [...new Set(addresses)].sort();
}
