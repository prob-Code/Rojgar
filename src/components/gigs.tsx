import React, { useEffect, useMemo, useRef } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Clock3, MapPin, Sparkles } from 'lucide-react-native';
import { WebView } from 'react-native-webview';
import { useTranslation } from 'react-i18next';
import { Gig, LocationPoint } from '../data/gigs';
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

export function GigCard({
  gig,
  distanceKm,
  matchScore,
  recommendationReason,
  saved,
  onSave,
  onAccept,
  onOpen,
}: {
  gig: Gig;
  distanceKm?: number;
  matchScore?: number;
  recommendationReason?: string;
  saved?: boolean;
  onSave?: () => void;
  onAccept: () => void;
  onOpen?: () => void;
}) {
  const { t } = useTranslation();
  const distance = distanceKm ?? gig.distanceKm;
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
        <View style={styles.metaItem}><MapPin size={13} color={colors.secondary} /><Text style={styles.metaText}>{gig.area} · {distance.toFixed(1)} km</Text></View>
        <View style={styles.metaItem}><Clock3 size={13} color={colors.secondary} /><Text style={styles.metaText}>{t('gig.timeEstimate', { minutes: gig.etaMinutes })}</Text></View>
      </View>
      <View style={styles.payRow}>
        <View>
          <Text style={styles.payout}>₹{gig.payout}<Text style={styles.fixedText}> {t('gig.fixedPrice')}</Text></Text>
          {typeof matchScore === 'number' ? (
            <View style={styles.matchRow}><Sparkles size={12} color={colors.primary} /><Text style={styles.matchText}>{t('gig.matchScore', { score: matchScore })} · {recommendationReason ? t(`gig.reason.${recommendationReason}`) : ''}</Text></View>
          ) : <Text style={styles.timeText}>{t('gig.posted', { time: gig.createdAt })}</Text>}
        </View>
        <PrimaryButton title={gig.status === 'accepted' ? t('gig.trackGig') : gig.status === 'completed' ? t('gig.completed') : t('gig.acceptGig')} onPress={onAccept} compact disabled={gig.status !== 'open'} />
      </View>
    </Card>
  );
}

type MapMarker = { latitude: number; longitude: number; title: string; subtitle: string; kind: 'worker' | 'gig' };

function mapDocument(markers: MapMarker[], route: LocationPoint[] = []): string {
  const markerData = JSON.stringify(markers).replace(/</g, '\\u003c');
  const routeData = JSON.stringify(route).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html><head><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<style>html,body,#map{height:100%;margin:0;background:#eef3ef;font-family:Arial,sans-serif}.leaflet-popup-content-wrapper{border-radius:12px}.pin{width:34px;height:34px;border-radius:17px;border:3px solid white;box-shadow:0 2px 8px #0003;color:white;display:flex;align-items:center;justify-content:center;font-size:15px}.worker{background:#159B75}.gig{background:#172B28}.label{font-weight:700;font-size:13px}.sub{color:#71807B;font-size:11px;margin-top:3px}</style>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script></head>
<body><div id="map"></div><script>
const markers=${markerData}; const path=${routeData}; const center=markers.length?markers[0]:{latitude:21.1458,longitude:79.0882};
const map=L.map('map',{zoomControl:false,scrollWheelZoom:false}).setView([center.latitude,center.longitude],14);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap'}).addTo(map);
function popupContent(title,subtitle){const box=document.createElement('div');const heading=document.createElement('div');heading.className='label';heading.textContent=title;const detail=document.createElement('div');detail.className='sub';detail.textContent=subtitle;box.appendChild(heading);box.appendChild(detail);return box}
markers.forEach(m=>{const icon=L.divIcon({className:'',html:'<div class="pin '+m.kind+'">'+(m.kind==='worker'?'●':'₹')+'</div>',iconSize:[34,34],iconAnchor:[17,17]});L.marker([m.latitude,m.longitude],{icon}).addTo(map).bindPopup(popupContent(m.title,m.subtitle))});
if(path.length>1)L.polyline(path.map(p=>[p.latitude,p.longitude]),{color:'#159B75',weight:4,dashArray:'8 8'}).addTo(map);
if(markers.length>1)map.fitBounds(markers.map(m=>[m.latitude,m.longitude]),{padding:[40,40],maxZoom:15});
const destination=path.length?path[0]:null;let workerMarker=null;let routeLine=null;
window.updateWorkerPosition=function(lat,lng){const icon=L.divIcon({className:'',html:'<div class="pin worker">●</div>',iconSize:[34,34],iconAnchor:[17,17]});if(workerMarker)workerMarker.setLatLng([lat,lng]);else workerMarker=L.marker([lat,lng],{icon}).addTo(map).bindPopup(popupContent('Gig worker','Live location'));if(destination){if(routeLine)routeLine.setLatLngs([[lat,lng],[destination.latitude,destination.longitude]]);else routeLine=L.polyline([[lat,lng],[destination.latitude,destination.longitude]],{color:'#159B75',weight:4,dashArray:'8 8'}).addTo(map);map.fitBounds([[lat,lng],[destination.latitude,destination.longitude]],{padding:[40,40],maxZoom:15});}};
</script></body></html>`;
}

export function LiveGigMap({
  gig,
  gigs = [],
  workerLocation,
  showWorkerLocation = false,
  loading = false,
}: {
  gig?: Gig;
  gigs?: Gig[];
  workerLocation: LocationPoint | null;
  showWorkerLocation?: boolean;
  loading?: boolean;
}) {
  const { t } = useTranslation();
  const mapRef = useRef<WebView<{}> | null>(null);
  const mapLoaded = useRef(false);
  const markers = useMemo<MapMarker[]>(() => {
    const points: MapMarker[] = [];
    const selected = gig ? [gig] : gigs.filter((item) => item.status === 'open').slice(0, 6);
    selected.forEach((item) => points.push({ latitude: item.latitude, longitude: item.longitude, title: item.title, subtitle: `₹${item.payout} · ${item.area}`, kind: 'gig' }));
    if (points.length === 0) points.push({ latitude: 21.1458, longitude: 79.0882, title: t('home.location'), subtitle: t('gig.nagpur'), kind: 'gig' });
    return points;
  }, [gig, gigs, t]);
  const path = gig ? [{ latitude: gig.latitude, longitude: gig.longitude }] : [];
  const html = useMemo(() => mapDocument(markers, path), [markers, path]);

  useEffect(() => {
    if (!mapLoaded.current || !showWorkerLocation || !workerLocation) return;
    mapRef.current?.injectJavaScript(`window.updateWorkerPosition(${workerLocation.latitude},${workerLocation.longitude}); true;`);
  }, [showWorkerLocation, workerLocation]);

  return (
    <View style={styles.mapContainer}>
      <WebView<{}>
        ref={mapRef}
        source={{ html, baseUrl: 'https://localhost' }}
        originWhitelist={['*']}
        javaScriptEnabled
        domStorageEnabled
        mixedContentMode="always"
        scrollEnabled={false}
        style={styles.map}
        accessibilityLabel={t('gig.mapLabel')}
        onLoadEnd={() => {
          mapLoaded.current = true;
          if (showWorkerLocation && workerLocation) {
            mapRef.current?.injectJavaScript(`window.updateWorkerPosition(${workerLocation.latitude},${workerLocation.longitude}); true;`);
          }
        }}
      />
      {loading ? <View style={styles.loadingOverlay}><ActivityIndicator color={colors.primary} /></View> : null}
      <View style={styles.attribution}><Text style={styles.attributionText}>© OpenStreetMap</Text></View>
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
  customerText: { color: colors.secondary, fontSize: 11 },
  saveLabel: { color: colors.primary, fontSize: 23, paddingHorizontal: 3 },
  gigMeta: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  metaText: { color: colors.secondary, fontSize: 11 },
  payRow: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  payout: { color: colors.ink, fontSize: 20, fontWeight: '800' },
  fixedText: { color: colors.secondary, fontSize: 11, fontWeight: '500' },
  timeText: { color: colors.secondary, fontSize: 10, marginTop: 3 },
  matchRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 },
  matchText: { color: colors.primaryDark, fontSize: 10, fontWeight: '600' },
  mapContainer: { height: 310, overflow: 'hidden', borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: '#eef3ef' },
  map: { flex: 1, backgroundColor: '#eef3ef' },
  loadingOverlay: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF99' },
  attribution: { position: 'absolute', right: 6, bottom: 4, paddingHorizontal: 4, backgroundColor: '#FFFFFFCC', borderRadius: 4 },
  attributionText: { color: colors.secondary, fontSize: 8 },
  locationStatus: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  liveStatus: { backgroundColor: '#F3FBF7' },
  pausedStatus: { backgroundColor: '#FAFAF9' },
  liveDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.success },
  pausedDot: { backgroundColor: colors.warning },
  statusTitle: { color: colors.ink, fontSize: 12, fontWeight: '700' },
  statusDescription: { fontSize: 11, lineHeight: 16 },
});
