export type GigStatus = 'open' | 'accepted' | 'completed';

export type LocationPoint = {
  latitude: number;
  longitude: number;
};

export type Gig = {
  id: string;
  title: string;
  customer: string;
  description: string;
  area: string;
  payout: number;
  category: 'plumbing' | 'electrical' | 'carpentry' | 'cleaning' | 'delivery' | 'other';
  latitude: number;
  longitude: number;
  distanceKm: number;
  etaMinutes: number;
  status: GigStatus;
  customerUid?: string;
  workerUid?: string;
  workerId?: string;
  createdAt: string;
};

export const seedGigs: Gig[] = [
  { id: 'gig-1', title: 'Fix leaking kitchen tap', customer: 'Neha · Dharampeth', description: 'Repair the kitchen tap leak and check the connection. Parts provided by customer.', area: 'Dharampeth', payout: 500, category: 'plumbing', latitude: 21.1459, longitude: 79.0756, distanceKm: 1.2, etaMinutes: 45, status: 'open', createdAt: '8 min ago' },
  { id: 'gig-2', title: 'Install two ceiling fans', customer: 'Amit · Civil Lines', description: 'Install two customer-provided ceiling fans and check the wiring.', area: 'Civil Lines', payout: 750, category: 'electrical', latitude: 21.1538, longitude: 79.0802, distanceKm: 2.4, etaMinutes: 60, status: 'open', createdAt: '14 min ago' },
  { id: 'gig-3', title: 'Assemble a study table', customer: 'Riya · Sadar', description: 'Assemble a flat-pack study table. Tools required; assembly instructions available.', area: 'Sadar', payout: 400, category: 'carpentry', latitude: 21.1578, longitude: 79.0871, distanceKm: 3.1, etaMinutes: 50, status: 'open', createdAt: '22 min ago' },
  { id: 'gig-4', title: 'Deep clean a 1 BHK', customer: 'Kunal · Sitabuldi', description: 'One-time cleaning of an empty 1 BHK flat. Cleaning supplies are provided.', area: 'Sitabuldi', payout: 900, category: 'cleaning', latitude: 21.1475, longitude: 79.0849, distanceKm: 3.8, etaMinutes: 120, status: 'open', createdAt: '31 min ago' },
  { id: 'gig-5', title: 'Replace a faulty switchboard', customer: 'Farah · Manish Nagar', description: 'Replace one damaged switchboard and verify all switches are safe.', area: 'Manish Nagar', payout: 550, category: 'electrical', latitude: 21.1057, longitude: 79.0611, distanceKm: 6.7, etaMinutes: 40, status: 'open', createdAt: '40 min ago' },
  { id: 'gig-6', title: 'Clear a blocked bathroom drain', customer: 'Vivek · Ramdaspeth', description: 'Clear the bathroom drain blockage and check water flow after the repair.', area: 'Ramdaspeth', payout: 650, category: 'plumbing', latitude: 21.1358, longitude: 79.0841, distanceKm: 2.2, etaMinutes: 55, status: 'open', createdAt: '5 min ago' },
];

export function coordinatesForArea(area: string): LocationPoint {
  const normalized = area.toLowerCase();
  if (normalized.includes('dharampeth')) return { latitude: 21.1459, longitude: 79.0756 };
  if (normalized.includes('civil')) return { latitude: 21.1538, longitude: 79.0802 };
  if (normalized.includes('sadar')) return { latitude: 21.1578, longitude: 79.0871 };
  if (normalized.includes('sitabuldi')) return { latitude: 21.1475, longitude: 79.0849 };
  if (normalized.includes('manish')) return { latitude: 21.1057, longitude: 79.0611 };
  if (normalized.includes('ramdaspeth')) return { latitude: 21.1358, longitude: 79.0841 };
  return { latitude: 21.1458, longitude: 79.0882 };
}
