import { getApps, initializeApp } from 'firebase-admin/app';
import { getDatabase } from 'firebase-admin/database';
import { defineSecret } from 'firebase-functions/params';
import { HttpsError, onCall } from 'firebase-functions/v2/https';

const googleRoutesApiKey = defineSecret('GOOGLE_ROUTES_API_KEY');
const functionsRegion = 'asia-south1';

if (getApps().length === 0) initializeApp();

type GigRecord = {
  status?: string;
  customerUid?: string;
  workerUid?: string;
  latitude?: number;
  longitude?: number;
};

type WorkerLocation = {
  workerUid?: string;
  latitude?: number;
  longitude?: number;
  updatedAt?: number;
};

type RoutesApiResponse = {
  routes?: Array<{
    duration?: string;
    distanceMeters?: number;
    polyline?: { encodedPolyline?: string };
  }>;
};

export const getGigRoute = onCall(
  { region: functionsRegion, secrets: [googleRoutesApiKey] },
  async (request) => {
    const uid = request.auth?.uid;
    const gigId = request.data?.gigId;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in to view this route.');
    if (typeof gigId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(gigId)) {
      throw new HttpsError('invalid-argument', 'A valid gig id is required.');
    }

    const database = getDatabase();
    const gigSnapshot = await database.ref(`gigs/${gigId}`).get();
    if (!gigSnapshot.exists()) throw new HttpsError('not-found', 'Gig not found.');
    const gig = gigSnapshot.val() as GigRecord;
    if (gig.status !== 'accepted' || (uid !== gig.customerUid && uid !== gig.workerUid)) {
      throw new HttpsError('permission-denied', 'Only the accepted gig participants can view this route.');
    }

    const locationSnapshot = await database.ref(`gigLocations/${gigId}`).get();
    if (!locationSnapshot.exists()) throw new HttpsError('failed-precondition', 'The worker has not shared a location yet.');
    const workerLocation = locationSnapshot.val() as WorkerLocation;
    if (
      workerLocation.workerUid !== gig.workerUid
      || typeof workerLocation.latitude !== 'number'
      || typeof workerLocation.longitude !== 'number'
      || typeof workerLocation.updatedAt !== 'number'
      || Date.now() - workerLocation.updatedAt > 120_000
    ) {
      throw new HttpsError('failed-precondition', 'The worker location is unavailable or out of date.');
    }
    if (typeof gig.latitude !== 'number' || typeof gig.longitude !== 'number') {
      throw new HttpsError('failed-precondition', 'This gig has no destination coordinates.');
    }

    const requestLimit = await database.ref(`gigRouteRateLimits/${gigId}`).transaction((lastRequestedAt: unknown) => {
      if (typeof lastRequestedAt === 'number' && Date.now() - lastRequestedAt < 15_000) return;
      return Date.now();
    });
    if (!requestLimit.committed) {
      throw new HttpsError('resource-exhausted', 'Please wait before refreshing this route.');
    }

    const response = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': googleRoutesApiKey.value(),
        'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline',
      },
      body: JSON.stringify({
        origin: {
          location: {
            latLng: {
              latitude: workerLocation.latitude,
              longitude: workerLocation.longitude,
            },
          },
        },
        destination: {
          location: {
            latLng: { latitude: gig.latitude, longitude: gig.longitude },
          },
        },
        travelMode: 'DRIVE',
        routingPreference: 'TRAFFIC_AWARE',
        units: 'METRIC',
      }),
    });

    if (!response.ok) {
      console.error('Google Routes API request failed with status', response.status);
      throw new HttpsError('unavailable', 'Road directions are temporarily unavailable.');
    }

    const body = await response.json() as RoutesApiResponse;
    const route = body.routes?.[0];
    const encodedPolyline = route?.polyline?.encodedPolyline;
    const distanceMeters = route?.distanceMeters;
    const durationSeconds = route?.duration ? Number.parseInt(route.duration.replace(/s$/, ''), 10) : NaN;
    if (!encodedPolyline || typeof distanceMeters !== 'number' || !Number.isFinite(durationSeconds)) {
      throw new HttpsError('not-found', 'No road route was found for this gig.');
    }
    return { encodedPolyline, distanceMeters, durationSeconds };
  },
);
