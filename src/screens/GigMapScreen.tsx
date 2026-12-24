import React, { useEffect, useRef, useState } from 'react';
import { Alert, Text, View, StyleSheet } from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as Location from 'expo-location';
import { useTranslation } from 'react-i18next';
import { RootStackParamList } from '../../App';
import { BodyText, Card, EmptyState, Heading, Page, PrimaryButton } from '../components/ui';
import { LiveGigMap, MapStatus } from '../components/gigs';
import { GigRoute, getGigRoute } from '../services/gigRoutes';
import { distanceInKm } from '../services/recommendations';
import { useAppState } from '../state/AppContext';
import { LocationPoint } from '../locales/data/gigs';
import { colors } from '../theme';

type Props = NativeStackScreenProps<RootStackParamList, 'GigMap'>;

export function GigMapScreen({ route, navigation }: Props) {
  const { t } = useTranslation();
  const {
    gigs,
    role,
    authUid,
    workerLocation,
    locationSharingLive,
    setWorkerLocation,
    setLocationSharingLive,
    markArrived,
    completeGig,
  } = useAppState();

  const gigIdParam = route.params?.gigId;
  const gig = gigIdParam ? gigs.find((item) => item.id === gigIdParam) : undefined;
  const shouldTrackWorker = role === 'worker'
    && gig?.status === 'accepted'
    && (!gig.workerUserId || gig.workerUserId === authUid);

  const [loading, setLoading] = useState(shouldTrackWorker);
  const [locationError, setLocationError] = useState('');
  const [routeResult, setRouteResult] = useState<GigRoute | null>(null);
  const [routeError, setRouteError] = useState('');
  const [arriving, setArriving] = useState(false);
  const [completing, setCompleting] = useState(false);

  const routeRequestInFlight = useRef(false);
  const lastRouteOrigin = useRef<LocationPoint | null>(null);
  const routeGigId = useRef<string | null>(null);
  const gigId = gig?.id;
  const gigStatus = gig?.status;

  useEffect(() => {
    let active = true;
    let subscription: Location.LocationSubscription | undefined;

    if (!shouldTrackWorker || !gigId) {
      setLoading(false);
      return () => { active = false; };
    }

    const beginTracking = async () => {
      try {
        const permission = await Location.requestForegroundPermissionsAsync();
        if (!permission.granted) {
          if (active) {
            setLocationError(t('gig.locationDenied'));
            setLoading(false);
            setLocationSharingLive(false);
          }
          return;
        }

        const initial = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        if (!active) return;
        const initialPoint: LocationPoint = { latitude: initial.coords.latitude, longitude: initial.coords.longitude };
        setWorkerLocation(initialPoint);
        setLocationSharingLive(true);
        setLocationError('');
        setLoading(false);

        const nextSubscription = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.Balanced, distanceInterval: 8, timeInterval: 5000 },
          (position) => {
            if (!active) return;
            const point = { latitude: position.coords.latitude, longitude: position.coords.longitude };
            setWorkerLocation(point);
            setLocationSharingLive(true);
            setLocationError('');
          },
        );
        if (active) subscription = nextSubscription;
        else nextSubscription.remove();
      } catch (error) {
        console.warn('Unable to start gig location tracking', error);
        if (active) {
          setLocationError(t('gig.locationUnavailable'));
          setLoading(false);
          setLocationSharingLive(false);
        }
      }
    };

    void beginTracking();
    return () => {
      active = false;
      subscription?.remove();
      if (shouldTrackWorker) {
        setLocationSharingLive(false);
      }
    };
  }, [gigId, setLocationSharingLive, setWorkerLocation, shouldTrackWorker, t]);

  useEffect(() => {
    if (routeGigId.current !== gigId) {
      routeGigId.current = gigId ?? null;
      lastRouteOrigin.current = null;
      setRouteResult(null);
      setRouteError('');
    }
    if (gigStatus !== 'accepted' || !locationSharingLive || !workerLocation || !gigId || role !== 'worker') {
      setRouteResult(null);
      setRouteError('');
      lastRouteOrigin.current = null;
      return;
    }
    if (routeRequestInFlight.current) return;
    const previousOrigin = lastRouteOrigin.current;
    if (previousOrigin && distanceInKm(previousOrigin, workerLocation) < 0.25) return;

    let active = true;
    const origin: LocationPoint = workerLocation;
    lastRouteOrigin.current = origin;
    routeRequestInFlight.current = true;
    setRouteError('');
    void getGigRoute(gigId, origin).then((result) => {
      if (active) {
        setRouteResult(result);
        if (!result) setRouteError(t('gig.routeUnavailable'));
      }
    }).catch(() => {
      if (active) {
        setRouteResult(null);
        setRouteError(t('gig.routeUnavailable'));
      }
    }).finally(() => {
      routeRequestInFlight.current = false;
    });
    return () => { active = false; };
  }, [gigId, gigStatus, locationSharingLive, role, t, workerLocation]);

  const handleArrive = async () => {
    if (!gig || !workerLocation) return;
    setArriving(true);
    try {
      await markArrived(gig.id, workerLocation);
      Alert.alert('Arrival recorded', 'Your arrival at the gig location is now saved in Firestore.');
    } catch (error) {
      Alert.alert('Arrival check', error instanceof Error ? error.message : t('common.error'));
    } finally {
      setArriving(false);
    }
  };

  const handleComplete = async () => {
    if (!gig) return;
    setCompleting(true);
    try {
      await completeGig(gig.id);
      Alert.alert(t('gig.completeSuccessTitle'), t('gig.completeSuccessBody'));
      navigation.goBack();
    } catch (error) {
      Alert.alert(t('common.error'), error instanceof Error ? error.message : t('common.error'));
    } finally {
      setCompleting(false);
    }
  };

  const customerHasWorker = role === 'employer' && Boolean(gig?.workerUserId || gig?.workerId);

  return (
    <Page contentStyle={styles.page}>
      <View style={styles.headingRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.eyebrow}>{gig?.area ?? t('gig.nagpur')}</Text>
          <Heading>{t('gig.liveMap')}</Heading>
        </View>
        {gig ? <Text style={styles.payout}>₹{gig.payout}</Text> : null}
      </View>
      {gig ? (
        <Card style={styles.taskCard}>
          <Text style={styles.taskTitle}>{gig.title}</Text>
          <BodyText>{gig.status === 'accepted' ? t('gig.contractAccepted') : t(`gig.status.${gig.status}`)} · {gig.address || gig.area}</BodyText>
          {gig.workerId ? <Text style={styles.workerName}>{gig.workerId}</Text> : null}
          {gig.arrivedAt ? <Text style={styles.infoText}>Worker arrived at site</Text> : null}
        </Card>
      ) : <BodyText>{t('gig.mapNearbyDescription')}</BodyText>}
      <LiveGigMap
        gig={gig}
        gigs={gigs}
        workerLocation={role === 'worker' ? workerLocation : null}
        showWorkerLocation={role === 'worker' && locationSharingLive}
        loading={loading}
        route={routeResult}
      />
      {shouldTrackWorker ? (
        <MapStatus live={locationSharingLive} error={locationError || undefined} />
      ) : customerHasWorker ? (
        <Card style={styles.infoCard}><Text style={styles.infoText}>{gig?.arrivedAt ? 'Worker has arrived at your task location.' : 'Worker is assigned. Destination is fixed on the map.'}</Text></Card>
      ) : (
        <Card style={styles.infoCard}><Text style={styles.infoText}>{t('gig.mapInfo')}</Text></Card>
      )}
      {shouldTrackWorker && gig && !gig.arrivedAt && workerLocation ? (
        <PrimaryButton
          title={arriving ? t('common.loading') : 'Mark arrived at location'}
          disabled={arriving}
          onPress={() => { void handleArrive(); }}
        />
      ) : null}
      {shouldTrackWorker && gig?.status === 'accepted' ? (
        <PrimaryButton
          title={completing ? t('common.loading') : t('gig.markComplete')}
          disabled={completing}
          onPress={() => { void handleComplete(); }}
        />
      ) : null}
      {routeError ? <Card style={styles.infoCard}><Text style={styles.infoText}>{routeError}</Text></Card> : null}
      {!workerLocation && shouldTrackWorker && !loading && !locationError ? <EmptyState title={t('gig.locationWaiting')} detail={t('gig.locationPermissionHint')} /> : null}
      {role === 'employer' && !(gig?.workerUserId || gig?.workerId) ? <PrimaryButton title={t('customer.requestsTitle')} onPress={() => navigation.goBack()} /> : null}
      <View style={styles.disclaimerCard}><Text style={styles.disclaimerText}>{t('gig.mapDisclaimer')}</Text></View>
    </Page>
  );
}

const styles = StyleSheet.create({
  page: { gap: 14 },
  headingRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  eyebrow: { color: colors.secondary, fontSize: 11 },
  payout: { color: colors.primaryDark, fontSize: 23, fontWeight: '800' },
  taskCard: { gap: 4 },
  taskTitle: { color: colors.ink, fontWeight: '700', fontSize: 14 },
  workerName: { color: colors.primaryDark, fontSize: 11, fontWeight: '600', marginTop: 3 },
  infoCard: { backgroundColor: colors.accent },
  infoText: { color: colors.primaryDark, fontSize: 11, lineHeight: 17 },
  disclaimerCard: { paddingVertical: 5 },
  disclaimerText: { color: colors.secondary, textAlign: 'center', fontSize: 10, lineHeight: 15 },
});
