// Что видно каждому ключу: список сайтов GSC по service account и Bing по API-ключу. Значения ключей не печатаются.
import { readFileSync } from 'node:fs';
import { parseServiceAccount, gscAccessToken, gscListSites, gscHost } from '../src/gsc.ts';
import { bingListSites } from '../src/bing.ts';

const sas = (process.env.SA_FILES ?? '').split(',').filter(Boolean);
for (const f of sas) {
  const sa = parseServiceAccount(readFileSync(f, 'utf8'));
  const sites = await gscListSites(await gscAccessToken(sa)).catch((e: Error) => [{ siteUrl: `ERR ${e.message}`, permissionLevel: '' }]);
  console.log(`GSC ${sa.client_email}: ${sites.length}`);
  for (const s of sites) console.log('  ' + s.siteUrl + '  → ' + (s.permissionLevel ? gscHost(s.siteUrl) + '  [' + s.permissionLevel + ']' : ''));
}
const keys = (process.env.BING_KEYS ?? '').split(',').filter(Boolean);
for (const [i, k] of keys.entries()) {
  const sites = await bingListSites(k).catch((e: Error) => [{ host: `ERR ${e.message}`, url: '', verified: false }]);
  console.log(`BING key #${i + 1} (${k.length} chars, …${k.slice(-2)}): ${sites.length}`);
  for (const s of sites) console.log(`  ${s.url}  → ${s.host}`);
}
