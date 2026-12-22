import { isPwnedPassword, rangeContains } from '@/lib/pwned-password';

// SHA-1("password") = 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA1: 'SHA-1' },
  digestStringAsync: jest.fn(async () => '5baa61e4c9b93f3f0682250b6cf8331b7ee68fd8'),
}));

const SUFFIX = '1E4C9B93F3F0682250B6CF8331B7EE68FD8';

function reply(body: string, ok = true) {
  return jest.fn(async () => ({ ok, text: async () => body }) as Response);
}

describe('isPwnedPassword', () => {
  it('sends only the first 5 hash characters, with padding', async () => {
    const fetchImpl = reply('');
    await isPwnedPassword('password', fetchImpl);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.pwnedpasswords.com/range/5BAA6');
    expect(url).not.toContain(SUFFIX);
    expect(init.headers).toEqual({ 'Add-Padding': 'true' });
  });

  it('is true when the suffix is listed', async () => {
    expect(await isPwnedPassword('password', reply(`0018A45C4D1DEF81644B54AB7F969B88D65:1\r\n${SUFFIX}:52256179\r\n`))).toBe(true);
  });

  it('is false when the suffix is not listed', async () => {
    expect(await isPwnedPassword('password', reply('0018A45C4D1DEF81644B54AB7F969B88D65:1\r\n'))).toBe(false);
  });

  it('fails open on an error status or a network error', async () => {
    expect(await isPwnedPassword('password', reply(`${SUFFIX}:5`, false))).toBe(false);
    const offline = jest.fn(async () => {
      throw new TypeError('Network request failed');
    });
    expect(await isPwnedPassword('password', offline)).toBe(false);
  });
});

describe('rangeContains', () => {
  it('ignores padding lines with a count of 0', () => {
    expect(rangeContains(`${SUFFIX}:0`, SUFFIX)).toBe(false);
  });
});
