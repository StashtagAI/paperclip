import { readFileSync } from 'fs';
import { join } from 'path';

import { SHARE_ORIGIN } from '../share';

jest.mock('@react-native-async-storage/async-storage', () => ({}));
jest.mock('expo-clipboard', () => ({}));

/**
 * Universal links (iOS) and App Links (Android) for shared posts and lists (HAN-178). The app claims a host and paths
 * in app.json; the landing site (stashtag.ai) proves it by serving landing/public/.well-known/*. If the two disagree, or an ID is still a
 * placeholder, the OS quietly opens the browser instead of the app, so check they match here.
 */
const root = join(__dirname, '../../..');
const read = (path: string) => JSON.parse(readFileSync(join(root, path), 'utf8'));

const { expo } = read('app.json');
const aasa = read('landing/public/.well-known/apple-app-site-association');
const assetlinks = read('landing/public/.well-known/assetlinks.json');

const HOST = 'stashtag.ai';
const PATHS = ['/p/', '/s/'];

it('shares links on the host the app claims', () => {
  expect(SHARE_ORIGIN).toBe(`https://${HOST}`);
});

describe('iOS universal links', () => {
  const appIds: string[] = [
    ...aasa.applinks.details.flatMap((d: { appIDs?: string[]; appID?: string }) => d.appIDs ?? [d.appID]),
  ];

  it('claims the web host in app.json', () => {
    expect(expo.ios.associatedDomains).toEqual([`applinks:${HOST}`]);
  });

  it('names the app by a real Team ID and the bundle ID', () => {
    expect(appIds.length).toBeGreaterThan(0);
    for (const id of appIds) expect(id).toMatch(new RegExp(`^[A-Z0-9]{10}\\.${expo.ios.bundleIdentifier.replace(/\./g, '\\.')}$`));
  });

  it('covers only /p/* and /s/*, in both the iOS 13+ and the older format', () => {
    const [modern, legacy] = aasa.applinks.details;
    expect(modern.components.map((c: { '/': string }) => c['/'])).toEqual(PATHS.map((p) => `${p}*`));
    expect(legacy.paths).toEqual(PATHS.map((p) => `${p}*`));
  });
});

describe('Android App Links', () => {
  it('verifies https links to /p/ and /s/ on the web host', () => {
    const filters = expo.android.intentFilters.filter((f: { autoVerify?: boolean }) => f.autoVerify);
    expect(filters).toHaveLength(1);
    expect(filters[0].category).toEqual(expect.arrayContaining(['BROWSABLE', 'DEFAULT']));
    expect(filters[0].data).toEqual(PATHS.map((pathPrefix) => ({ scheme: 'https', host: HOST, pathPrefix })));
  });

  it('names the package and a real SHA-256 signing certificate', () => {
    expect(assetlinks).toHaveLength(1);
    const { relation, target } = assetlinks[0];
    expect(relation).toEqual(['delegate_permission/common.handle_all_urls']);
    expect(target.package_name).toBe(expo.android.package);
    expect(target.sha256_cert_fingerprints.length).toBeGreaterThan(0);
    for (const sha of target.sha256_cert_fingerprints) expect(sha).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  });
});
