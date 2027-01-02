import React, { useEffect, useMemo, useRef, useState } from 'react';
import Constants from 'expo-constants';
import { ActivityIndicator, Image, Linking, Platform, Pressable, StyleSheet, Text, UIManager, View } from 'react-native';
import Svg, { Polyline as SvgPolyline } from 'react-native-svg';
import { Clock3, Heart, House, MapPin, Sparkles, UserRound } from 'lucide-react-native';
import type { Region } from 'react-native-maps';
import { useTranslation } from 'react-i18next';
import { Gig, LocationPoint } from '../locales/data/gigs';
import { GigRoute } from '../services/gigRoutes';
import { distanceInKm } from '../services/recommendations';
import { colors } from '../theme';
import { Avatar, Badge, BodyText, Card, PrimaryButton } from './ui';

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
        <Pressable onPress={onOpen} disabled={!onOpen} style={({ pressed }) => [styles.gigTitleArea, pressed && onOpen ? styles.pressedTitle : null]}>
          <Avatar name={gig.customer} size={46} />
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={styles.gigTitle} numberOfLines={2}>{gig.title}</Text>
            <Text style={styles.customerText} numberOfLines={1}>{gig.customer}</Text>
          </View>
        </Pressable>
        {onSave ? (
          <Pressable onPress={onSave} hitSlop={6} accessibilityRole="button" accessibilityLabel={saved ? 'Saved' : 'Save'} style={({ pressed }) => [styles.saveButton, pressed && styles.pressedTitle]}>
            <Heart size={19} color={saved ? colors.error : colors.secondaryText} fill={saved ? colors.error : 'transparent'} />
          </Pressable>
        ) : null}
      </View>
      <View style={styles.chipRow}>
        <Badge label={t(categoryTranslation[gig.category])} tone="neutral" />
        {gig.status !== 'open' ? <Badge label={t(gig.status === 'completed' ? 'gig.completed' : gig.status === 'completion_pending' ? 'gig.completionSubmitted' : 'gig.trackGig')} tone={gig.status === 'completed' ? 'green' : 'amber'} /> : null}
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

// --- CARTO basemap tile fallback ------------------------------------------
// Android native maps need a Google Maps API key; without one (Expo Go,
// current builds) react-native-maps cannot render. tile.openstreetmap.org
// blocks app tile traffic (HTTP 403, OSM tile usage policy), so tiles come
// from CARTO's free light basemaps, which permit app use with attribution:
//   https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png  (s = a-d)
// Attribution "© OpenStreetMap contributors © CARTO" is required and shown.
const TILE_SUBDOMAINS = ['a', 'b', 'c', 'd'];
function tileUri(zoom: number, x: number, y: number, attempt: number) {
  const subdomain = TILE_SUBDOMAINS[(x + y + attempt) % TILE_SUBDOMAINS.length];
  return `https://${subdomain}.basemaps.cartocdn.com/light_all/${zoom}/${x}/${y}.png`;
}

function MapTile({ zoom, x, y, left, top }: { zoom: number; x: number; y: number; left: number; top: number }) {
  const [attempt, setAttempt] = useState(0);
  if (attempt > 2) return null; // placeholder background + pins remain
  return (
    <Image
      source={{ uri: tileUri(zoom, x, y, attempt) }}
      style={[styles.mapTile, { left, top }]}
      onError={() => setAttempt((value) => value + 1)}
      fadeDuration={150}
    />
  );
}
const TILE_SIZE = 256;
function project(point: LocationPoint, zoom: number) {
  const scale = TILE_SIZE * 2 ** zoom;
  const latRad = (Math.max(-85, Math.min(85, point.latitude)) * Math.PI) / 180;
  return {
    x: ((point.longitude + 180) / 360) * scale,
    y: ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * scale,
  };
}

function CartoTileMap({ markers, workerLocation, showWorkerLocation, routeCoordinates }: {
  markers: Gig[];
  workerLocation: LocationPoint | null;
  showWorkerLocation: boolean;
  routeCoordinates: LocationPoint[];
}) {
  const { t } = useTranslation();
  const [size, setSize] = useState({ width: 0, height: 350 });
  const points: LocationPoint[] = [
    ...markers.map(({ latitude, longitude }) => ({ latitude, longitude })),
    ...(showWorkerLocation && workerLocation ? [workerLocation] : []),
  ];
  const safePoints = points.length ? points : [{ latitude: 21.1458, longitude: 79.0882 }];
  const zoom = useMemo(() => {
    if (safePoints.length < 2 || !size.width) return 15;
    for (let z = 17; z >= 11; z -= 1) {
      const projected = safePoints.map((point) => project(point, z));
      const spanX = Math.max(...projected.map((p) => p.x)) - Math.min(...projected.map((p) => p.x));
      const spanY = Math.max(...projected.map((p) => p.y)) - Math.min(...projected.map((p) => p.y));
      if (spanX <= size.width - 90 && spanY <= size.height - 110) return z;
    }
    return 11;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(safePoints), size.width, size.height]);
  const projected = safePoints.map((point) => project(point, zoom));
  const center = {
    x: (Math.max(...projected.map((p) => p.x)) + Math.min(...projected.map((p) => p.x))) / 2,
    y: (Math.max(...projected.map((p) => p.y)) + Math.min(...projected.map((p) => p.y))) / 2,
  };
  const origin = { x: center.x - size.width / 2, y: center.y - size.height / 2 };
  const toScreen = (point: LocationPoint) => {
    const p = project(point, zoom);
    return { left: p.x - origin.x, top: p.y - origin.y };
  };
  const tiles: { key: string; zoom: number; x: number; y: number; left: number; top: number }[] = [];
  if (size.width > 0) {
    const maxTile = 2 ** zoom;
    for (let tx = Math.floor(origin.x / TILE_SIZE); tx * TILE_SIZE < origin.x + size.width; tx += 1) {
      for (let ty = Math.floor(origin.y / TILE_SIZE); ty * TILE_SIZE < origin.y + size.height; ty += 1) {
        if (ty < 0 || ty >= maxTile) continue;
        const wrappedX = ((tx % maxTile) + maxTile) % maxTile;
        tiles.push({
          key: `${zoom}/${tx}/${ty}`,
          zoom,
          x: wrappedX,
          y: ty,
          left: tx * TILE_SIZE - origin.x,
          top: ty * TILE_SIZE - origin.y,
        });
      }
    }
  }
  const openTarget = showWorkerLocation && workerLocation ? workerLocation : safePoints[0];
  return (
    <View
      style={styles.map}
      accessibilityLabel={t('gig.mapLabel')}
      onLayout={(event) => setSize({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height || 350 })}
    >
      {tiles.map((tile) => (
        <MapTile key={tile.key} zoom={tile.zoom} x={tile.x} y={tile.y} left={tile.left} top={tile.top} />
      ))}
      {routeCoordinates.length >= 2 && size.width > 0 ? (
        <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
          <SvgPolyline
            points={routeCoordinates.map((point) => { const s = toScreen(point); return `${s.left},${s.top}`; }).join(' ')}
            fill="none"
            stroke="#FFFFFF"
            strokeWidth={9}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <SvgPolyline
            points={routeCoordinates.map((point) => { const s = toScreen(point); return `${s.left},${s.top}`; }).join(' ')}
            fill="none"
            stroke={colors.primary}
            strokeWidth={5}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </Svg>
      ) : null}
      {markers.map((item) => {
        const pos = toScreen(item);
        return (
          <View key={item.id} style={[styles.osmMarker, { left: pos.left - 18, top: pos.top - 18 }]}>
            <View style={styles.taskMarker}><House size={17} color="#FFFFFF" /></View>
          </View>
        );
      })}
      {showWorkerLocation && workerLocation ? (() => {
        const pos = toScreen(workerLocation);
        return (
          <View style={[styles.osmMarker, { left: pos.left - 20, top: pos.top - 20 }]}>
            <View style={styles.workerMarker}><UserRound size={17} color="#FFFFFF" /></View>
          </View>
        );
      })() : null}
      <Pressable
        style={styles.openMapsButton}
        onPress={() => { void Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${openTarget.latitude},${openTarget.longitude}`); }}
      >
        <Text style={styles.openMapsText}>{t('gig.openInGoogleMaps')}</Text>
      </Pressable>
      <Text style={styles.mapAttribution}>© OpenStreetMap contributors © CARTO</Text>
    </View>
  );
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
    <CartoTileMap
      markers={markers}
      workerLocation={workerLocation}
      showWorkerLocation={showWorkerLocation}
      routeCoordinates={routeCoordinates}
    />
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
  gigCard: { gap: 13 },
  gigHeading: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  gigTitleArea: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  gigIcon: { width: 44, height: 44, backgroundColor: colors.accent, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  gigTitle: { color: colors.ink, fontWeight: '800', fontSize: 16, letterSpacing: -0.2 },
  customerText: { color: colors.secondaryText, fontSize: 12 },
  saveButton: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.muted },
  pressedTitle: { opacity: 0.65 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  gigMeta: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  metaText: { color: colors.secondaryText, fontSize: 12 },
  payRow: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  payout: { color: colors.primaryDark, fontSize: 22, fontWeight: '800', letterSpacing: -0.4 },
  fixedText: { color: colors.secondaryText, fontSize: 12, fontWeight: '500' },
  timeText: { color: colors.secondaryText, fontSize: 12, marginTop: 3 },
  matchRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 },
  matchText: { color: colors.primaryDark, fontSize: 12, fontWeight: '600' },
  mapContainer: { height: 350, overflow: 'hidden', borderRadius: 24, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.mapBackground, shadowColor: '#14181D', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.05, shadowRadius: 10, elevation: 1 },
  map: { flex: 1 },
  mapTile: { position: 'absolute', width: 256, height: 256 },
  osmMarker: { position: 'absolute' },
  openMapsButton: { position: 'absolute', right: 10, bottom: 28, minHeight: 44, justifyContent: 'center', backgroundColor: '#FFFFFFF5', borderWidth: 1, borderColor: colors.border, borderRadius: 999, paddingHorizontal: 15, elevation: 3 },
  openMapsText: { color: colors.primaryDark, fontSize: 12, fontWeight: '700' },
  mapAttribution: { position: 'absolute', left: 8, bottom: 6, fontSize: 10, color: colors.secondaryText, backgroundColor: '#FFFFFFB3', paddingHorizontal: 4, borderRadius: 4 },
  mapPlaceholder: { height: 350, padding: 20, gap: 8, overflow: 'hidden', borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: '#eef3ef', alignItems: 'center', justifyContent: 'center' },
  mapPlaceholderIcon: { width: 48, height: 48, borderRadius: 16, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  mapPlaceholderText: { color: colors.ink, fontSize: 15, fontWeight: '700', textAlign: 'center' },
  mapPlaceholderSub: { color: colors.secondaryText, fontSize: 12, textAlign: 'center' },
  taskMarker: { width: 36, height: 36, borderRadius: 18, borderWidth: 3, borderColor: '#FFFFFF', backgroundColor: colors.primaryDark, alignItems: 'center', justifyContent: 'center', elevation: 5 },
  workerMarker: { width: 40, height: 40, borderRadius: 20, borderWidth: 3, borderColor: '#FFFFFF', backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', elevation: 6 },
  distanceCard: { position: 'absolute', top: 12, left: 12, right: 12, minHeight: 62, flexDirection: 'row', alignItems: 'center', gap: 11, paddingHorizontal: 13, paddingVertical: 10, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: '#FFFFFFF5', elevation: 4 },
  distanceIcon: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  distanceTitle: { color: colors.ink, fontSize: 12, fontWeight: '700' },
  distanceText: { color: colors.secondaryText, fontSize: 12 },
  loadingOverlay: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF99' },
  locationStatus: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  liveStatus: { backgroundColor: colors.successLight, borderColor: '#CDEBDC' },
  pausedStatus: { backgroundColor: colors.warningLight, borderColor: '#F3E2BC' },
  liveDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.success },
  pausedDot: { backgroundColor: colors.warning },
  statusTitle: { color: colors.ink, fontSize: 13, fontWeight: '800' },
  statusDescription: { fontSize: 12, lineHeight: 16 },
});
