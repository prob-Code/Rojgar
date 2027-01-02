import React, { useEffect, useMemo, useRef, useState } from 'react';
import Constants from 'expo-constants';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, UIManager, View } from 'react-native';
import { Clock3, House, MapPin, Sparkles, UserRound } from 'lucide-react-native';
import type { Region } from 'react-native-maps';
import { useTranslation } from 'react-i18next';
import { Gig, LocationPoint } from '../locales/data/gigs';
import { GigRoute } from '../services/gigRoutes';
import { distanceInKm } from '../services/recommendations';
import { colors } from '../theme';
import { BodyText, Card, PrimaryButton } from './ui';

const categoryTranslation: Record<Gig['category'], string> = {
  plumbing: 'gig.category.plumbing',
  electrical: 'gig.category.electrical',
  carpentry: 'gig.category.carpentry',
  cleaning: 'gig.category.cleaning',
  delivery: 'gig.category.delivery',
  other: 'gig.category.other',
};

export const GigCard = React.memo(function GigCard({
  gig,
  distanceKm,
  matchScore,
  recommendationReason,
  saved,
  ownTask,
  accepting,
  onSave,
  onAccept,
  onOpen,
}: {
  gig: Gig;
  distanceKm?: number;
  matchScore?: number;
  recommendationReason?: string;
  saved?: boolean;
  ownTask?: boolean;
  accepting?: boolean;
  onSave?: () => void;
  onAccept: () => void;
  onOpen?: () => void;
}) {
  const { t } = useTranslation();
  const distance = distanceKm ?? gig.distanceKm;
  const distanceLabel = distanceKm !== undefined || distance > 0
    ? `${gig.area} · ${distance.toFixed(1)} km`
    : gig.area;
  return (
    <Card style={styles.gigCard}>
      <View style={styles.gigHeading}>
        <Pressable onPress={onOpen} style={styles.gigTitleArea}>
          <View style={styles.gigIcon}><MapPin size={19} color={colors.primary} /></View>
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={styles.gigTitle}>{gig.title}</Text>
            <Text style={styles.customerText}>{gig.customer}</Text>
          </View>
        </Pressable>
        {onSave ? <Pressable onPress={onSave} hitSlop={9}><Text style={styles.saveLabel}>{saved ? '♥' : '♡'}</Text></Pressable> : null}
      </View>
      <View style={styles.gigMeta}>
        <View style={styles.metaItem}><MapPin size={13} color={colors.secondary} /><Text style={styles.metaText}>{distanceLabel}</Text></View>
        <View style={styles.metaItem}><Clock3 size={13} color={colors.secondary} /><Text style={styles.metaText}>{t('gig.timeEstimate', { minutes: gig.etaMinutes })}</Text></View>
      </View>
      <View style={styles.payRow}>
        <View>
          <Text style={styles.payout}>₹{gig.payout}<Text style={styles.fixedText}> {t('gig.fixedPrice')}</Text></Text>
          {typeof matchScore === 'number' ? (
            <View style={styles.matchRow}><Sparkles size={12} color={colors.primary} /><Text style={styles.matchText}>{t('gig.matchScore', { score: matchScore })} · {recommendationReason ? t(`gig.reason.${recommendationReason}`) : ''}</Text></View>
          ) : <Text style={styles.timeText}>{t('gig.posted', { time: gig.createdAt })}</Text>}
        </View>
        <PrimaryButton title={ownTask ? t('gig.yourTask') : accepting ? t('gig.acceptanceProcessing') : gig.status === 'accepted' || gig.status === 'in_progress' ? t('gig.trackGig') : gig.status === 'completion_pending' ? t('gig.completionSubmitted') : gig.status === 'completed' ? t('gig.completed') : t('gig.viewAcceptTask')} onPress={onAccept} compact busy={accepting} disabled={ownTask || accepting || gig.status !== 'open'} />
      </View>
    </Card>
  );
});

class MapErrorBoundary extends React.Component<{ children: React.ReactNode; fallback: React.ReactNode }, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: unknown) {
    console.warn('Native map unavailable, using fallback view:', error);
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

export function LiveGigMap({
  gig,
  gigs = [],
  workerLocation,
  showWorkerLocation = false,
  loading = false,
  route,
}: {
  gig?: Gig;
  gigs?: Gig[];
  workerLocation: LocationPoint | null;
  showWorkerLocation?: boolean;
  loading?: boolean;
  route?: GigRoute | null;
}) {
  const { t } = useTranslation();

  const mapsModule = useMemo(() => {
    if (Platform.OS === 'web') return null;
    if (Platform.OS === 'android' && Constants.expoConfig?.extra?.googleMapsAndroidConfigured !== true) {
      return null;
    }
    const hasNativeMap = Boolean(
      UIManager.hasViewManagerConfig?.('RNMapsMapView')
      || UIManager.hasViewManagerConfig?.('AIRMap'),
    );
    if (!hasNativeMap) return null;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return require('react-native-maps') as typeof import('react-native-maps');
    } catch {
      return null;
    }
  }, []);
  const mapsAvailable = Boolean(mapsModule);

  const mapRef = useRef<import('react-native-maps').default | null>(null);
  const lastFit = useRef<{ key: string; workerLocation: LocationPoint | null } | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const markers = useMemo(() => gig ? [gig] : gigs.filter((item) => item.status === 'open').slice(0, 6), [gig, gigs]);
  const visibleCoordinates = useMemo<LocationPoint[]>(() => [
    ...markers.map(({ latitude, longitude }) => ({ latitude, longitude })),
    ...(showWorkerLocation && workerLocation ? [workerLocation] : []),
  ], [markers, showWorkerLocation, workerLocation]);
  const routeCoordinates = useMemo<LocationPoint[]>(() => (
    gig && showWorkerLocation && workerLocation
      ? route?.coordinates.length
        ? route.coordinates
        : [workerLocation, { latitude: gig.latitude, longitude: gig.longitude }]
      : []
  ), [gig, route, showWorkerLocation, workerLocation]);
  const initialRegion = useMemo<Region>(() => {
    const points = visibleCoordinates.length
      ? visibleCoordinates
      : [{ latitude: 21.1458, longitude: 79.0882 }];
    const latitudes = points.map((point) => point.latitude);
    const longitudes = points.map((point) => point.longitude);
    const latitudeDelta = Math.max(0.015, Math.max(...latitudes) - Math.min(...latitudes) + 0.02);
    const longitudeDelta = Math.max(0.015, Math.max(...longitudes) - Math.min(...longitudes) + 0.02);
    return {
      latitude: (Math.max(...latitudes) + Math.min(...latitudes)) / 2,
      longitude: (Math.max(...longitudes) + Math.min(...longitudes)) / 2,
      latitudeDelta,
      longitudeDelta,
    };
  }, [visibleCoordinates]);

  useEffect(() => {
    if (!mapsAvailable || !mapReady || visibleCoordinates.length === 0) return;
    const key = `${gig?.id ?? 'nearby'}:${showWorkerLocation}`;
    const previousFit = lastFit.current;
    const workerMoved = showWorkerLocation
      && workerLocation
      && (!previousFit?.workerLocation || distanceInKm(previousFit.workerLocation, workerLocation) > 0.3);
    if (previousFit?.key === key && !workerMoved) return;

    if (visibleCoordinates.length > 1) {
      mapRef.current?.fitToCoordinates(visibleCoordinates, {
        edgePadding: { top: 76, right: 48, bottom: 56, left: 48 },
        animated: true,
      });
    } else if (visibleCoordinates.length > 0) {
      const point = visibleCoordinates[0];
      mapRef.current?.animateToRegion({
        ...point,
        latitudeDelta: 0.02,
        longitudeDelta: 0.02,
      }, 350);
    }
    lastFit.current = {
      key,
      workerLocation: showWorkerLocation ? workerLocation : null,
    };
  }, [gig?.id, mapReady, mapsAvailable, showWorkerLocation, visibleCoordinates, workerLocation]);

  const distanceToTask = !route && routeCoordinates.length >= 2
    ? distanceInKm(routeCoordinates[0], routeCoordinates[1]).toFixed(1)
    : null;

  useEffect(() => {
    if (showWorkerLocation) return;
    lastFit.current = null;
  }, [showWorkerLocation]);

  const fallbackView = (
    <View style={styles.mapPlaceholder}>
      <View style={styles.mapPlaceholderIcon}><MapPin size={24} color={colors.primary} /></View>
      <Text style={styles.mapPlaceholderText}>{gig ? `${gig.area} · ₹${gig.payout}` : t('gig.nagpur')}</Text>
      <Text style={styles.mapPlaceholderSub}>{t('gig.mapLoading')}</Text>
    </View>
  );

  const NativeMapView = mapsModule?.default;
  const NativeMarker = mapsModule?.Marker;
  const NativePolyline = mapsModule?.Polyline;

  return (
    <View style={styles.mapContainer}>
      {mapsAvailable && NativeMapView && NativeMarker && NativePolyline ? (
        <MapErrorBoundary fallback={fallbackView}>
          <NativeMapView
            ref={mapRef}
            initialRegion={initialRegion}
            style={styles.map}
            accessibilityLabel={t('gig.mapLabel')}
            onMapReady={() => setMapReady(true)}
            showsUserLocation={false}
            showsMyLocationButton={false}
            showsCompass
            toolbarEnabled={false}
            loadingEnabled
          >
            {markers.map((item) => (
              <NativeMarker
                key={item.id}
                coordinate={{ latitude: item.latitude, longitude: item.longitude }}
                title={item.title}
                description={`₹${item.payout} · ${item.area}`}
                tracksViewChanges={false}
              >
                <View style={styles.taskMarker}><House size={17} color="#FFFFFF" /></View>
              </NativeMarker>
            ))}
            {showWorkerLocation && workerLocation ? (
              <NativeMarker
                coordinate={workerLocation}
                title={t('gig.workerMarker')}
                description={t('gig.liveLocation')}
                tracksViewChanges={false}
              >
                <View style={styles.workerMarker}><UserRound size={17} color="#FFFFFF" /></View>
              </NativeMarker>
            ) : null}
            {routeCoordinates.length >= 2 ? (
              <NativePolyline coordinates={routeCoordinates} strokeColor={colors.primary} strokeWidth={5} />
            ) : null}
          </NativeMapView>
        </MapErrorBoundary>
      ) : fallbackView}
      {route || distanceToTask ? (
        <View pointerEvents="none" style={styles.distanceCard}>
          <View style={styles.distanceIcon}><MapPin size={17} color={colors.primary} /></View>
          <View style={{ gap: 2 }}>
            <Text style={styles.distanceTitle}>{route ? t('gig.estimatedArrival') : t('gig.locationLive')}</Text>
            <Text style={styles.distanceText}>{route
              ? t('gig.routeSummary', {
                minutes: Math.ceil(route.durationSeconds / 60),
                distance: (route.distanceMeters / 1000).toFixed(1),
              })
              : t('gig.distanceToTask', { distance: distanceToTask })}</Text>
          </View>
        </View>
      ) : null}
      {loading ? <View style={styles.loadingOverlay}><ActivityIndicator color={colors.primary} /></View> : null}
    </View>
  );
}

export function MapStatus({ live, error }: { live: boolean; error?: string }) {
  const { t } = useTranslation();
  return (
    <Card style={[styles.locationStatus, live ? styles.liveStatus : styles.pausedStatus]}>
      <View style={[styles.liveDot, !live && styles.pausedDot]} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={styles.statusTitle}>{live ? t('gig.locationLive') : t('gig.locationWaiting')}</Text>
        <BodyText style={styles.statusDescription}>{error ?? (live ? t('gig.locationOnDevice') : t('gig.locationPermissionHint'))}</BodyText>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  gigCard: { gap: 12 },
  gigHeading: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  gigTitleArea: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  gigIcon: { width: 42, height: 42, backgroundColor: colors.accent, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  gigTitle: { color: colors.ink, fontWeight: '700', fontSize: 14 },
  customerText: { color: colors.secondaryText, fontSize: 12 },
  saveLabel: { color: colors.primary, fontSize: 23, paddingHorizontal: 3 },
  gigMeta: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  metaText: { color: colors.secondaryText, fontSize: 12 },
  payRow: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  payout: { color: colors.ink, fontSize: 20, fontWeight: '800' },
  fixedText: { color: colors.secondaryText, fontSize: 12, fontWeight: '500' },
  timeText: { color: colors.secondaryText, fontSize: 12, marginTop: 3 },
  matchRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 },
  matchText: { color: colors.primaryDark, fontSize: 12, fontWeight: '600' },
  mapContainer: { height: 350, overflow: 'hidden', borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: '#eef3ef' },
  map: { flex: 1 },
  mapPlaceholder: { height: 350, padding: 20, gap: 8, overflow: 'hidden', borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: '#eef3ef', alignItems: 'center', justifyContent: 'center' },
  mapPlaceholderIcon: { width: 48, height: 48, borderRadius: 16, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  mapPlaceholderText: { color: colors.ink, fontSize: 15, fontWeight: '700', textAlign: 'center' },
  mapPlaceholderSub: { color: colors.secondaryText, fontSize: 12, textAlign: 'center' },
  taskMarker: { width: 36, height: 36, borderRadius: 18, borderWidth: 3, borderColor: '#FFFFFF', backgroundColor: colors.primaryDark, alignItems: 'center', justifyContent: 'center', elevation: 5 },
  workerMarker: { width: 40, height: 40, borderRadius: 20, borderWidth: 3, borderColor: '#FFFFFF', backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', elevation: 6 },
  distanceCard: { position: 'absolute', top: 12, left: 12, right: 12, minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 14, backgroundColor: '#FFFFFFF2', elevation: 4 },
  distanceIcon: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  distanceTitle: { color: colors.ink, fontSize: 12, fontWeight: '700' },
  distanceText: { color: colors.secondaryText, fontSize: 12 },
  loadingOverlay: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF99' },
  locationStatus: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  liveStatus: { backgroundColor: '#F3FBF7' },
  pausedStatus: { backgroundColor: '#FAFAF9' },
  liveDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.success },
  pausedDot: { backgroundColor: colors.warning },
  statusTitle: { color: colors.ink, fontSize: 12, fontWeight: '700' },
  statusDescription: { fontSize: 12, lineHeight: 16 },
});
