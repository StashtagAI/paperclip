import { runningCode } from '@/lib/build-info';

describe('runningCode', () => {
  const base = {
    isEnabled: true,
    isEmbeddedLaunch: false,
    updateId: '3f2a9c1e-0000-4000-8000-000000000000',
    createdAt: new Date('2026-12-04T21:58:30Z'),
    channel: 'preview',
  };

  it('names a downloaded update by its short id', () => {
    expect(runningCode(base)).toBe('Update 3f2a9c1e from 2026-12-04 21:58 UTC · preview');
  });

  it('says when the code is the one built into the app', () => {
    expect(runningCode({ ...base, isEmbeddedLaunch: true })).toBe('Built-in code from 2026-12-04 21:58 UTC · preview');
  });

  it('leaves out what it does not know', () => {
    expect(runningCode({ ...base, createdAt: null, channel: null })).toBe('Update 3f2a9c1e');
  });

  it('is empty in development and when updates are off', () => {
    expect(runningCode({ ...base, isEnabled: false })).toBeNull();
    expect(runningCode({ ...base, updateId: null })).toBeNull();
  });
});
