import { postShareMessage, postShareUrl, SHARE_ORIGIN, shareMessage, shareUrl } from '../share';

jest.mock('@react-native-async-storage/async-storage', () => ({}));
jest.mock('expo-clipboard', () => ({}));
jest.mock('expo-linking', () => ({ createURL: (path: string) => `stashtag://${path}` }));

const TOKEN = '0123456789abcdef0123456789abcdef';

describe('shareUrl', () => {
  it('points at stashtag.ai, which opens the app where it is installed', () => {
    expect(SHARE_ORIGIN).toBe('https://stashtag.ai');
    expect(shareUrl(TOKEN)).toBe(`https://stashtag.ai/s/${TOKEN}`);
    expect(shareUrl(TOKEN, 'https://staging.stashtag.ai/')).toBe(`https://staging.stashtag.ai/s/${TOKEN}`);
  });

  it('falls back to the app scheme', () => {
    expect(shareUrl(TOKEN, '')).toBe(`stashtag://s/${TOKEN}`);
  });
});

describe('shareMessage', () => {
  it('sends only the list name and the link, never the items', () => {
    expect(shareMessage('Restaurants', 'Denver', 'https://stashtag.ai/s/x')).toBe(
      'Restaurants › Denver on Stashtag: https://stashtag.ai/s/x',
    );
  });
});

describe('postShareUrl', () => {
  it('uses /p/ on stashtag.ai', () => {
    expect(postShareUrl(TOKEN)).toBe(`https://stashtag.ai/p/${TOKEN}`);
  });

  it('falls back to the app scheme', () => {
    expect(postShareUrl(TOKEN, '')).toBe(`stashtag://p/${TOKEN}`);
  });
});

describe('postShareMessage', () => {
  it('names the post and adds the link', () => {
    expect(postShareMessage('Hop Alley', 'https://stashtag.ai/p/x')).toBe('Hop Alley on Stashtag: https://stashtag.ai/p/x');
  });

  it('has a fallback when nothing was filed', () => {
    expect(postShareMessage(null, 'https://stashtag.ai/p/x')).toBe('A post on Stashtag: https://stashtag.ai/p/x');
  });
});
