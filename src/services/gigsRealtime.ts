import {
  child,
  DataSnapshot,
  equalTo,
  getDatabase,
  onValue,
  orderByChild,
  push,
  query,
  ref,
  runTransaction,
  set,
} from 'firebase/database';
import { Gig, seedGigs } from '../data/gigs';
import { getFirebaseApp } from './firebaseAuth';

export { seedGigs };

export class RealtimeDatabaseConfigurationError extends Error {
  constructor() {
    super('Firebase Realtime Database URL is missing from google-services.json.');
    this.name = 'RealtimeDatabaseConfigurationError';
  }
}

function getGigsReference() {
  const app = getFirebaseApp();
  const databaseURL = app?.options.databaseURL;
  if (!app || !databaseURL) throw new RealtimeDatabaseConfigurationError();
  return ref(getDatabase(app, databaseURL), 'gigs');
}

function gigsFromSnapshot(snapshot: DataSnapshot): Gig[] {
  const gigs: Gig[] = [];
  snapshot.forEach((child) => {
    const gig = child.val() as Omit<Gig, 'id'>;
    if (child.key) gigs.push({ ...gig, id: child.key });
  });
  return gigs;
}

export function subscribeToGigs(
  uid: string,
  onChange: (gigs: Gig[]) => void,
  onError: (error: Error) => void,
): () => void {
  let gigsReference;
  try {
    gigsReference = getGigsReference();
  } catch (error) {
    onError(error instanceof Error ? error : new Error('Unable to connect to Firebase Realtime Database.'));
    return () => {};
  }

  const sources = new Map<number, Gig[]>();
  const queries = [
    query(gigsReference, orderByChild('status'), equalTo('open')),
    query(gigsReference, orderByChild('customerUid'), equalTo(uid)),
    query(gigsReference, orderByChild('workerUid'), equalTo(uid)),
  ];
  const unsubscribers = queries.map((gigQuery, index) => onValue(
    gigQuery,
    (snapshot) => {
      sources.set(index, gigsFromSnapshot(snapshot));
      const merged = new Map<string, Gig>();
      for (const source of sources.values()) {
        for (const gig of source) merged.set(gig.id, gig);
      }
      onChange([...merged.values()]);
    },
    onError,
  ));

  return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
}

export async function publishSharedGig(
  uid: string,
  gig: Omit<Gig, 'id' | 'status' | 'createdAt' | 'customer' | 'customerUid' | 'workerUid' | 'workerId'>,
): Promise<Gig> {
  if (!uid) throw new Error('Sign in before posting a task.');
  const newGigReference = push(getGigsReference());
  if (!newGigReference.key) throw new Error('Could not create an ID for this task.');

  const publishedGig: Gig = {
    ...gig,
    id: newGigReference.key,
    customer: `Customer · ${gig.area}`,
    customerUid: uid,
    status: 'open',
    createdAt: new Date().toISOString(),
  };
  await set(newGigReference, publishedGig);
  return publishedGig;
}

export async function acceptSharedGig(gigId: string, workerUid: string): Promise<Gig | null> {
  const result = await runTransaction(child(getGigsReference(), gigId), (current: Gig | null) => {
    if (!current || current.status !== 'open' || current.workerUid) return;
    return { ...current, status: 'accepted', workerUid, workerId: 'Gig worker' };
  });
  return result.committed ? result.snapshot.val() as Gig : null;
}

export async function completeSharedGig(gigId: string, uid: string): Promise<Gig | null> {
  const result = await runTransaction(child(getGigsReference(), gigId), (current: Gig | null) => {
    if (
      !current
      || current.status !== 'accepted'
      || (current.customerUid !== uid && current.workerUid !== uid)
    ) return;
    return { ...current, status: 'completed' };
  });
  return result.committed ? result.snapshot.val() as Gig : null;
}

export function getLocalGigs(): Gig[] {
  return seedGigs;
}

export function isFirebaseAvailable(): boolean {
  try {
    getGigsReference();
    return true;
  } catch (error) {
    if (error instanceof RealtimeDatabaseConfigurationError) return false;
    throw error;
  }
}

export function getGigById(gigId: string): Gig | undefined {
  return seedGigs.find((gig) => gig.id === gigId);
}
