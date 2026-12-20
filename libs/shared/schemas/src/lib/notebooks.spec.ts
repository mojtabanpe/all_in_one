import { driveUrl, notebookStreamUrl, NOTEBOOKS } from './notebooks';

describe('notebookStreamUrl', () => {
  it('maps a Drive preview URL to the admin-only API stream URL', () => {
    expect(notebookStreamUrl(driveUrl('abc123_-XYZ'))).toBe(
      '/api/notebooks/stream?id=abc123_-XYZ',
    );
  });

  it('falls back to the original URL when no file id is present', () => {
    expect(notebookStreamUrl('https://example.com/x.mp4')).toBe(
      'https://example.com/x.mp4',
    );
  });

  it('covers every catalog entry', () => {
    for (const entry of NOTEBOOKS) {
      for (const media of entry.media) {
        expect(notebookStreamUrl(media.url)).toMatch(
          /^\/api\/notebooks\/stream\?id=[A-Za-z0-9_-]{20,}$/,
        );
      }
    }
  });
});
