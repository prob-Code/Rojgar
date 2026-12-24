import { describe, expect, it } from 'vitest';
import type { Gig } from '../locales/data/gigs';
import { recommendGigs } from './recommendations';

const makeGig = (overrides: Partial<Gig> = {}): Gig => ({
  id: 'gig',
  title: 'Test gig',
  customer: 'Test customer',
  description: 'Test description',
  area: 'Nagpur',
  payout: 500,
  category: 'plumbing',
  latitude: 21.1458,
  longitude: 79.0882,
  distanceKm: 1,
  etaMinutes: 30,
  status: 'open',
  createdAt: 'today',
  ...overrides,
});

describe('gig recommendations', () => {
  it('only recommends open gigs', () => {
    const recommendations = recommendGigs([
      makeGig({ id: 'open' }),
      makeGig({ id: 'accepted', status: 'accepted' }),
      makeGig({ id: 'completed', status: 'completed' }),
    ], 'plumbing', null);

    expect(recommendations.map(({ id }) => id)).toEqual(['open']);
  });

  it('ranks a matching-skill gig ahead of a closer gig with a different skill', () => {
    const recommendations = recommendGigs([
      makeGig({ id: 'nearby', category: 'cleaning' }),
      makeGig({ id: 'skill-match', category: 'plumbing', latitude: 21.2, longitude: 79.2 }),
    ], 'plumbing', { latitude: 21.1458, longitude: 79.0882 });

    expect(recommendations[0].id).toBe('skill-match');
  });
});
