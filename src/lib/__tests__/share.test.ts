import { postShareMessage, postShareUrl, shareMessage, shareUrl } from '../share';

jest.mock('@react-native-async-storage/async-storage', () => ({}));
jest.mock('expo-clipboard', () => ({}));
jest.mock('expo-linking', () => ({ createURL: (path: string) => `stashtag://${path}` }));

const TOKEN = '0123456789abcdef0123456789abcdef';

describe('shareUrl', () => {
  it('uses the web app when configured', () => {
    expect(shareUrl(TOKEN, 'https://app.stashtag.ai/')).toBe(`https://app.stashtag.ai/s/${TOKEN}`);
  });

  it('falls back to the app scheme', () => {
    expect(shareUrl(TOKEN, '')).toBe(`stashtag://s/${TOKEN}`);
  });
});

describe('shareMessage', () => {
  it('sends only the list name and the link, never the items', () => {
    expect(shareMessage('Restaurants', 'Denver', 'https://app.stashtag.ai/s/x')).toBe(
      'Restaurants › Denver on Stashtag: https://app.stashtag.ai/s/x',
    );
  });
});

describe('postShareUrl', () => {
  it('uses /p/ on the web app when configured', () => {
    expect(postShareUrl(TOKEN, 'https://app.stashtag.ai')).toBe(`https://app.stashtag.ai/p/${TOKEN}`);
  });

  it('falls back to the app scheme', () => {
    expect(postShareUrl(TOKEN, '')).toBe(`stashtag://p/${TOKEN}`);
  });
});

describe('postShareMessage', () => {
  it('names the post and adds the link', () => {
    expect(postShareMessage('Hop Alley', 'https://app.stashtag.ai/p/x')).toBe('Hop Alley on Stashtag: https://app.stashtag.ai/p/x');
  });

  it('has a fallback when nothing was filed', () => {
    expect(postShareMessage(null, 'https://app.stashtag.ai/p/x')).toBe('A post on Stashtag: https://app.stashtag.ai/p/x');
  });
});
