import { Gig, LocationPoint } from '../locales/data/gigs';

const DEFAULT_LOCATION: LocationPoint = { latitude: 21.1458, longitude: 79.0882 };

export type RecommendedGig = Gig & {
  distanceFromWorkerKm: number;
  matchScore: number;
  recommendationReason: 'skill' | 'nearby' | 'value';
};

export function distanceInKm(from: LocationPoint, to: LocationPoint): number {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const latitudeDelta = radians(to.latitude - from.latitude);
  const longitudeDelta = radians(to.longitude - from.longitude);
  const value = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(radians(from.latitude)) * Math.cos(radians(to.latitude)) * Math.sin(longitudeDelta / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

export function recommendGigs(
  gigs: Gig[],
  skill: Gig['category'],
  location: LocationPoint | null,
): RecommendedGig[] {
  const origin = location ?? DEFAULT_LOCATION;
  return gigs
    .filter((gig) => gig.status === 'open')
    .map((gig) => {
      const distanceFromWorkerKm = distanceInKm(origin, gig);
      const skillMatch = gig.category === skill;
      const proximityScore = Math.max(0, 100 - distanceFromWorkerKm * 12);
      const payoutScore = Math.min(100, gig.payout / 10);
      const matchScore = Math.round((skillMatch ? 55 : 0) + proximityScore * 0.3 + payoutScore * 0.15);
      const recommendationReason = skillMatch ? 'skill' : distanceFromWorkerKm <= 3 ? 'nearby' : 'value';
      return { ...gig, distanceFromWorkerKm, matchScore, recommendationReason } satisfies RecommendedGig;
    })
    .sort((left, right) => right.matchScore - left.matchScore || left.distanceFromWorkerKm - right.distanceFromWorkerKm);
}
