# Rojgar Satthii - System Design Documentation

## Overview
**Rojgar Satthii** is a React Native Expo application (v58) connecting gig workers with employers for local services. The app supports both worker and employer roles with role-based navigation.

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────────┐
│                          FRONTEND (Expo)                       │
│  (React Native + TypeScript + React Navigation)                │
├─────────────────────┬──────────────────────┬─────────────────┤
│                     │                      │                 │
│   App.tsx           │                      │                 │
│  (Root Navigation)  │                      │                 │
├─────────────────────┼──────────────────────┼─────────────────┤
│                     │                      │                 │
│   Screens           │  State (AppContext)│                 │
│  • Onboarding       │  • User auth state │                 │
│  • WorkerTabs       │  • Gig/Job lists   │                 │
│  • EmployerTabs     │  • Profiles        │                 │
│  • GigMap           │  • Categories      │                 │
│  • Assistant        │  • Notifications   │                 │
│  • PostGig          │  • Settings        │                 │
│                     │                      │                 │
└─────────────────────┴──────────────────────┴─────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────┐
│                         SERVICES LAYER                         │
│  (src/services/ - TypeScript, fetch from API or Firebase)       │
├─────────────────┬─────────────────────┬───────────────────────┤
│                 │                     │                       │
│   api.ts        │   firebaseAuth.ts   │   gigPayments.ts      │
│  • REST API     │  • Firebase Auth    │  • DB: Firestore/Realtime│
│  • 30+ endpoints│  • Google Sign-In   │  • Razorpay payments   │
│  • Token mgmt   │  • Auth state sync  │                         │
├─────────────────┼─────────────────────┼───────────────────────┤
│                 │                     │                       │
│   gigRoutes.ts  │   rozgarAssistant.ts│   api.ts (continued)  │
│  • Map routes   │  • AI chat agent  │  • AI sessions & msg   │
│  • Google Routes│  • Firestore funcs│                         │
└─────────────────┴─────────────────────┴───────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────┐
│                         BACKEND & INFRA                        │
│  (Express Mock Server + Firebase)                              │
├─────────────────┬─────────────────────┬───────────────────────┤
│                 │                     │                       │
│   server.js     │   firebase.json     │   functions/          │
│  • Mock API     │  • Emulators config│  • HTTPS Cloud Funcs  │
│  • Port 3001    │  • DB rules         │  • Payment gateway    │
│                 │                       │                       │
├─────────────────┼─────────────────────┼───────────────────────┤
│                 │                     │                       │
│   Expo Config   │   env vars          │   External Services   │
│  • EXPO_PUBLIC  │  • API_BASE_URL     │  • Google Maps/Places │
│   API_URL       │  • Firebase config  │  • Razorpay           │
│  • Firebase     │                       │                       │
└─────────────────┴─────────────────────┴───────────────────────┘
```

## Data Flow

### Authentication Flow
1. **Onboarding → Role Selection → Login/Register**
2. **Login methods:**
   - Email/password via Firebase Auth
   - Google Sign-In (requires native build)
3. **Token storage:** SecureStore (native) / AsyncStorage (web)
4. **Auth state:** `onAuthStateChanged` → `AppContext` → navigation roles

### Data Fetching Flow
```
App Start
  ↓
useAppState effect → getStoredToken + AsyncStorage prefs
  ↓
fetchCurrentUser(token) → /users/me
  ↓
resolveUserRoles() → preferred role determination
  ↓
syncFromApi(user, role) → parallel API calls
  ↓
setIsReady(true)
```

### Gig/Job Listing Flow
```
API Endpoints:
  • /local-work/requests?status=open → open gigs
  • /jobs?status=active&limit=50 → active jobs
  • /workers/profile → worker profile
  • /employers/profile → employer profile
  • /saved-jobs → bookmarked items
```

### Payment Flow (Razorpay + Firebase Functions)
```
publishLocalGig()
  ↓
getFirebaseServices() → Firestore gig doc
  ↓
createGigPaymentOrder(gigId) → HTTPS Cloud Function
  ↓
Razorpay order creation → user pays
  ↓
verifyGigPayment(params) → HTTPS Cloud Function
  ↓
update gig status → 'accepted' → 'completed'
```

### Location & Routing
```
getGigRoute(gigId, origin)
  ↓
fetchLocalGigRoute(gigId, origin) → Express proxy
  ↓
Google Routes API → encoded polyline
  ↓
decodePolyline() → GigRoute for react-native-maps
```

## Key Components

### Navigation (App.tsx)
- **RootStackParamList**: Welcome, RoleSelection, Login, WorkerTabs, EmployerTabs, GigDetails, JobDetails, GigMap, PostGig, Assistant
- **Role-based initial routing** based on user role

### Screens
| Screen | Role | Purpose |
|--------|------|---------|
| Onboarding | All | New user welcome |
| RoleSelection | All | Choose worker/employer |
| Login | All | Authenticate |
| WorkerTabs | Worker | My gigs, map, assistant |
| EmployerTabs | Employer | Post gigs, view jobs, applications |
| Assistant | Both | AI chat with "Rozgar Assistant" |
| GigMap | Worker | Live location + routes |
| PostGig | Employer | Create new gig/job |

### State Management (AppContext.tsx)
Global state slice covering:
- Authentication: `currentUser`, `role`, `authUid`
- Catalogs: `serviceCategories`, `jobCategories`, `skillsCatalog`, `locationsCatalog`
- Lists: `gigs`, `jobs`, `applications`, `notifications`, `workHistory`
- User preferences: `language`, `savedIds`, `workerSkill`, `workerLocation`
- Actions: `refreshData`, `toggleSaved`, `acceptGig`, `completeGig`, `publishGig`, `publishJobListing`, etc.

### Types & APIs
- **ApiUser**: `_id`, `fullName`, `email`, `phone`, `role`, `preferredLanguage`, `isVerified`, `isActive`
- **ApiWorkerProfile**: skills, experience, dailyWage, availability, verificationStatus
- **ApiEmployerProfile**: companyName, description, verificationStatus
- **CatalogItem**: `_id`, `name`, `description`, `code`, `category`
- **ApiWorkRequest**: local gig/work request model
- **ApiJob**: posted job listing model

### External Services
- **Firebase**: Auth, Firestore Realtime Database, Cloud Functions (asia-south1)
- **Razorpay**: Payment gateway for gig payments
- **Google Maps/Places**: Location services, routing
- **expo-location**: GPS/location permissions
- **expo-secure-store**: Secure token storage

## Development & Deployment

### Build Configuration (app.json)
- **Expo**: v58, orientation: portrait
- **Plugins**: expo-secure-store, expo-location
- **Web**: favicon support
- **iOS**: bundleIdentifier `com.rojgarsatthii.app`, tablet support
- **Android**: package `com.rojgarsatthii.app`, adaptive icon

### Environment Variables
- `EXPO_PUBLIC_API_URL`: Override API base URL
- Firebase config via `app.json` → `extra.firebase`

### Mock Backend
- `backend/server.js`: Express mock server on port 3001
- Used for local development when no real backend
- Matches app's expected API response format

### Testing
- `vitest` for unit tests
- `recommendations.test.ts` tests
- Mock API server for integration testing

## Security & Data Persistence

### Storage Strategy
- **Auth token**: SecureStore (native) / AsyncStorage (web)
- **UI preferences**: AsyncStorage (`rojgar-saathi:ui-prefs:v1`)
- **Firebase**: Auth tokens managed by Firebase SDK

### Data Storage
- **Firestore/Realtime DB**: Gig records, user profiles, notifications, applications
- **Cloud Functions**: Payment processing, AI chat, route calculation

### Role Management
- Users can have dual roles: `['worker', 'employer']`
- `preferredRole` in UI prefs determines default tab
- `switchUserRole()` API endpoint for role switching
- Profile separation: `workers/profile` vs `employers/profile`