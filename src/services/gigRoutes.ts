import { LocationPoint } from '../locales/data/gigs';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { getFirebaseApp } from './firebaseAuth';

export type GigRoute = {
  coordinates: LocationPoint[];
  distanceMeters: number;
  durationSeconds: number;
};

function decodePolyline(encoded: string): LocationPoint[] {
  const points: LocationPoint[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const dLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const dLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += dLng;

    points.push({
      latitude: lat / 1e5,
      longitude: lng / 1e5,
    });
  }

  return points;
}

/**
 * Fetches road directions from the Express backend (server-side Google Routes API)
 * and decodes the polyline for react-native-maps. Returns null if server Routes API is unconfigured.
 */
export async function getGigRoute(
  gigId: string,
  origin?: LocationPoint | null,
): Promise<GigRoute | null> {
  if (!origin) return null;
  try {
    const app = getFirebaseApp();
    if (!app) throw new Error('Firebase is not configured.');
    const getRoute = httpsCallable<{
      gigId: string;
      origin: LocationPoint;
    }, { encodedPolyline: string; distanceMeters: number; durationSeconds: number }>(getFunctions(app, 'asia-south1'), 'getGigRoute');
    const response = await getRoute({ gigId, origin });
    const res = response.data;
    const coordinates = res.encodedPolyline ? decodePolyline(res.encodedPolyline) : [];
    return {
      coordinates,
      distanceMeters: res.distanceMeters,
      durationSeconds: res.durationSeconds,
    };
  } catch (error) {
    console.warn('Route API unavailable; falling back to straight-line distance', error);
    return null;
  }
}
