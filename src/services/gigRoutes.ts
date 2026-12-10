import { LocationPoint } from '../data/gigs';

/**
 * Route interface for gig routes
 */
export type GigRoute = {
  coordinates: LocationPoint[];
  distanceMeters: number;
  durationSeconds: number;
};

/**
 * In Expo Go without Firebase config, route tracking is disabled
 * and we return null with a warning
 * The app falls back to local data for all gig operations
 */
export function getFunctionsSafe() {
  return null;
}

/**
 * Get gig route - returns null in Expo Go
 * Route tracking via Cloud Functions is disabled in Expo Go mode
 */
export async function getGigRoute(_gigId: string): Promise<GigRoute | null> {
  return null;
}