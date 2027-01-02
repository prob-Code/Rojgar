export type GigStatus = 'open' | 'accepted' | 'in_progress' | 'completion_pending' | 'completed';

export type LocationPoint = {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  updatedAt?: number;
};

export type GigCategory =
  | 'plumbing'
  | 'electrical'
  | 'carpentry'
  | 'cleaning'
  | 'delivery'
  | 'other';

export type Gig = {
  id: string;
  title: string;
  customer: string;
  description: string;
  area: string;
  address?: string;
  payout: number;
  category: GigCategory;
  serviceCategoryId?: string;
  latitude: number;
  longitude: number;
  distanceKm: number;
  etaMinutes: number;
  status: GigStatus;
  employerId?: string;
  employerUserId?: string;
  workerUserId?: string;
  workerId?: string;
  customerUid?: string;
  workerUid?: string;
  workerName?: string | null;
  paymentStatus?: 'pending' | 'paid';
  paymentReference?: string;
  payoutStatus?: 'pending' | 'payout_ready' | 'processing' | 'paid';
  completionConfirmedAt?: number;
  arrivedAt?: string | null;
  createdAt: string;
};

export type ApiWorkRequest = {
  _id: string;
  employerId: string;
  employerUserId?: string | null;
  serviceCategoryId: string;
  categorySlug?: GigCategory;
  categoryName?: string;
  customerName?: string;
  assignedWorkerProfileId?: string | null;
  workerUserId?: string | null;
  workerName?: string | null;
  arrivedAt?: string | null;
  title: string;
  description?: string | null;
  budget?: { min?: number; max?: number; currency?: string; period?: string } | null;
  workLocation?: {
    address?: string;
    latitude?: number;
    longitude?: number;
  } | null;
  status: 'open' | 'assigned' | 'in_progress' | 'completion_pending' | 'completed' | 'disputed' | 'cancelled';
  createdAt: string;
};

export type ApiJob = {
  _id: string;
  employerId: string;
  employerUserId?: string | null;
  companyName?: string;
  title: string;
  description: string;
  categoryId?: string | null;
  categoryName?: string | null;
  locationId?: string | null;
  locationName?: string | null;
  requiredSkills?: string[];
  skillNames?: string[];
  jobType?: string;
  experienceRequired?: number;
  salary?: { min?: number; max?: number; currency?: string; period?: string } | null;
  workMode?: 'remote' | 'hybrid' | 'onsite';
  vacancies?: number;
  status: 'draft' | 'active' | 'closed';
  createdAt: string;
};

export type JobListing = {
  id: string;
  title: string;
  companyName: string;
  description: string;
  categoryName: string;
  locationName: string;
  skillNames: string[];
  jobType: string;
  workMode: string;
  experienceRequired: number;
  vacancies: number;
  salaryText: string;
  status: 'draft' | 'active' | 'closed';
  employerId: string;
  employerUserId?: string;
  createdAt: string;
};

function formatRelativeTime(isoDate: string): string {
  const ts = new Date(isoDate).getTime();
  if (Number.isNaN(ts)) return 'recently';
  const diffMin = Math.max(1, Math.round((Date.now() - ts) / 60000));
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 24) return `${diffHours} hr ago`;
  return `${Math.round(diffHours / 24)} d ago`;
}

export function mapWorkRequestToGig(doc: ApiWorkRequest): Gig {
  const address = doc.workLocation?.address || 'Nagpur';
  const area = address.split(',')[0]?.trim() || address;
  const payout = doc.budget?.max ?? doc.budget?.min ?? 0;
  const uiStatus: GigStatus =
    doc.status === 'assigned'
      ? 'accepted'
      : doc.status === 'in_progress'
        ? 'in_progress'
      : doc.status === 'completion_pending'
        ? 'completion_pending'
      : doc.status === 'completed'
        ? 'completed'
        : 'open';

  return {
    id: doc._id,
    title: doc.title,
    customer: `${doc.customerName || 'Customer'} · ${area}`,
    description: doc.description || doc.title,
    area,
    address,
    payout,
    category: doc.categorySlug || 'other',
    serviceCategoryId: doc.serviceCategoryId,
    latitude: doc.workLocation?.latitude ?? 21.1458,
    longitude: doc.workLocation?.longitude ?? 79.0882,
    distanceKm: 0,
    etaMinutes: 45,
    status: uiStatus,
    employerId: doc.employerId,
    employerUserId: doc.employerUserId ?? undefined,
    workerUserId: doc.workerUserId ?? undefined,
    workerId: doc.workerName ?? undefined,
    arrivedAt: doc.arrivedAt ?? null,
    createdAt: formatRelativeTime(doc.createdAt),
  };
}

function formatSalary(salary?: ApiJob['salary']): string {
  if (!salary) return 'Salary negotiable';
  const min = salary.min;
  const max = salary.max;
  const period = salary.period ? ` / ${salary.period}` : '';
  if (min !== undefined && max !== undefined) {
    return `₹${min.toLocaleString('en-IN')} – ₹${max.toLocaleString('en-IN')}${period}`;
  }
  if (max !== undefined) return `Up to ₹${max.toLocaleString('en-IN')}${period}`;
  if (min !== undefined) return `From ₹${min.toLocaleString('en-IN')}${period}`;
  return 'Salary negotiable';
}

export function mapApiJobToListing(doc: ApiJob): JobListing {
  return {
    id: doc._id,
    title: doc.title,
    companyName: doc.companyName || 'Employer',
    description: doc.description,
    categoryName: doc.categoryName || 'General',
    locationName: doc.locationName || 'Nagpur, Maharashtra',
    skillNames: doc.skillNames || [],
    jobType: doc.jobType || 'full-time',
    workMode: doc.workMode || 'onsite',
    experienceRequired: doc.experienceRequired ?? 0,
    vacancies: doc.vacancies ?? 1,
    salaryText: formatSalary(doc.salary),
    status: doc.status,
    employerId: doc.employerId,
    employerUserId: doc.employerUserId ?? undefined,
    createdAt: formatRelativeTime(doc.createdAt),
  };
}

// Retained only for recommendation unit tests (`src/services/recommendations.test.ts`), never used as runtime DB
export const seedGigs: Gig[] = [
  { id: 'gig-1', title: 'Fix leaking kitchen tap', customer: 'Neha · Dharampeth', description: 'Repair the kitchen tap leak and check the connection. Parts provided by customer.', area: 'Dharampeth', payout: 500, category: 'plumbing', latitude: 21.1459, longitude: 79.0756, distanceKm: 1.2, etaMinutes: 45, status: 'open', createdAt: '8 min ago' },
  { id: 'gig-2', title: 'Install two ceiling fans', customer: 'Amit · Civil Lines', description: 'Install two customer-provided ceiling fans and check the wiring.', area: 'Civil Lines', payout: 750, category: 'electrical', latitude: 21.1538, longitude: 79.0802, distanceKm: 2.4, etaMinutes: 60, status: 'open', createdAt: '14 min ago' },
  { id: 'gig-3', title: 'Assemble a study table', customer: 'Riya · Sadar', description: 'Assemble a flat-pack study table. Tools required; assembly instructions available.', area: 'Sadar', payout: 400, category: 'carpentry', latitude: 21.1578, longitude: 79.0871, distanceKm: 3.1, etaMinutes: 50, status: 'open', createdAt: '22 min ago' },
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
