import { describe, expect, it } from 'vitest';
import { copy } from '../copy.js';
import { routeHeadMeta } from './head.js';

describe('routeHeadMeta', () => {
  it('marks home and about as indexable with route-specific descriptions and canonicals', () => {
    expect(routeHeadMeta({ name: 'home' })).toEqual({
      robots: 'index, follow',
      description: copy.meta.description,
      canonicalPath: '/',
    });

    expect(routeHeadMeta({ name: 'about' })).toEqual({
      robots: 'index, follow',
      description: copy.about.description,
      canonicalPath: '/about',
    });
  });

  it('marks private draft, note, legacy, and dev routes as noindex with no canonical', () => {
    for (const route of [
      { name: 'write', letterId: 'draft-1' } as const,
      { name: 'read', remoteId: 'note-1' } as const,
      { name: 'legacy', text: 'hello' } as const,
      { name: 'styleguide' } as const,
    ]) {
      const meta = routeHeadMeta(route);
      expect(meta.robots).toBe('noindex, nofollow');
      expect(meta.canonicalPath).toBeNull();
    }
  });
});
