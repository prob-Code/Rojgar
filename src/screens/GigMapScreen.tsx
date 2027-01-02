import React, { useEffect, useRef, useState } from 'react';
import { Alert, Linking, Text, View, StyleSheet } from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as Location from 'expo-location';
import { useTranslation } from 'react-i18next';
import { RootStackParamList } from '../../App';
import { Badge, BodyText, Card, EmptyState, Heading, Page, PrimaryButton, StatusBanner } from '../components/ui';
import { LiveGigMap, MapStatus } from '../components/gigs';
import { GigRoute, getGigRoute } from '../services/gigRoutes';
import { distanceInKm } from '../services/recommendations';
import { useAppState } from '../state/AppContext';
import { LocationPoint } from '../locales/data/gigs';
import { fetchGigPaymentStatus, publishGigWorkerLocation, subscribeToGigWorkerLocation, type GigPaymentStatus } from '../services/gigPayments';
import { payForGigWithRazorpay } from '../services/razorpayCheckout';
import { warmUpApiServer } from '../services/api';
import { colors } from '../theme';

type Props = NativeStackScreenProps<RootStackParamList, 'GigMap'>;

export function GigMapScreen({ route, navigation }: Props) {
  const { t } = useTranslation();
  const {
    gigs,
    role,
    authUid,
    firebaseUid,
    workerLocation,
    locationSharingLive,
    setWorkerLocation,
    setLocationSharingLive,
    markArrived,
    startGig,
    completeGig,
    confirmGigCompletion,
    currentUser,
    refreshData,
  } = useAppState();

  const gigIdParam = route.params?.gigId;
  const gig = gigIdParam ? gigs.find((item) => item.id === gigIdParam) : undefined;
  const isAssignedWorker = Boolean(gig && ((authUid && gig.workerUserId === authUid) || (firebaseUid && gig.workerUid === firebaseUid)));
  const isCustomer = Boolean(gig && ((authUid && gig.employerUserId === authUid) || (firebaseUid && gig.customerUid === firebaseUid)));
  const shouldTrackWorker = role === 'worker' && gig?.status === 'in_progress' && isAssignedWorker;
  const shouldReceiveWorkerLocation = role === 'employer'
    && (gig?.status === 'in_progress' || gig?.status === 'accepted')
    && isCustomer && Boolean(gig?.workerUserId || gig?.workerUid);

  const [loading, setLoading] = useState(shouldTrackWorker);
  const [locationError, setLocationError] = useState('');
  const [customerWorkerLocation, setCustomerWorkerLocation] = useState<LocationPoint | null>(null);
  const [customerLocationUpdatedAt, setCustomerLocationUpdatedAt] = useState<number | null>(null);
  const [locationClock, setLocationClock] = useState(Date.now());
  const [locationRetry, setLocationRetry] = useState(0);
  const [routeResult, setRouteResult] = useState<GigRoute | null>(null);
  const [routeError, setRouteError] = useState('');
  const [arriving, setArriving] = useState(false);
  const [acting, setActing] = useState(false);
  const [paying, setPaying] = useState(false);
  const [actionMessage, setActionMessage] = useState<{ text: string; tone: 'info' | 'success' | 'error' } | null>(null);
  const [paymentStatus, setPaymentStatus] = useState<GigPaymentStatus | null>(null);

  const routeRequestInFlight = useRef(false);
  const lastRouteOrigin = useRef<LocationPoint | null>(null);
  const routeGigId = useRef<string | null>(null);
  const gigId = gig?.id;
  const gigStatus = gig?.status;
  const customerLocationIsFresh = Boolean(customerWorkerLocation && customerLocationUpdatedAt && locationClock - customerLocationUpdatedAt <= 120_000);

  useEffect(() => {
    if (!customerLocationUpdatedAt) return undefined;
    const timer = setInterval(() => setLocationClock(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [customerLocationUpdatedAt]);

  useEffect(() => {
    let active = true;
    let subscription: Location.LocationSubscription | undefined;

    if (!shouldTrackWorker || !gigId) {
      setLoading(false);
      return () => { active = false; };
    }
    setLoading(true);
    setLocationError('');

    const beginTracking = async () => {
      try {
        const servicesEnabled = await Location.hasServicesEnabledAsync();
        if (!servicesEnabled) {
          if (active) {
            setLocationError(t('gig.locationServicesDisabled'));
            setLoading(false);
          }
          return;
        }
        const permission = await Location.requestForegroundPermissionsAsync();
        if (!permission.granted) {
          if (active) {
            setLocationError(t('gig.locationDenied'));
            setLoading(false);
            setLocationSharingLive(false);
            if (!permission.canAskAgain) {
              Alert.alert(t('gig.locationDenied'), t('gig.locationPermissionSettings'), [
                { text: t('common.cancel'), style: 'cancel' },
                { text: t('gig.openSettings'), onPress: () => { void Linking.openSettings(); } },
              ]);
            }
          }
          return;
        }

        const initial = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        if (!active) return;
        const initialPoint: LocationPoint = { latitude: initial.coords.latitude, longitude: initial.coords.longitude, accuracy: initial.coords.accuracy };
        setWorkerLocation(initialPoint);
        await publishGigWorkerLocation(gigId, initialPoint.latitude, initialPoint.longitude, initialPoint.accuracy);
        setLocationSharingLive(true);
        setLocationError('');
        setLoading(false);

        const nextSubscription = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.Balanced, distanceInterval: 8, timeInterval: 5000 },
          (position) => {
            if (!active) return;
            const point: LocationPoint = {
              latitude: position.coords.latitude,
              longitude: position.coords.longitude,
              accuracy: position.coords.accuracy,
            };
            setWorkerLocation(point);
            void publishGigWorkerLocation(gigId, point.latitude, point.longitude, point.accuracy)
              .then(() => {
                if (active) {
                  setLocationSharingLive(true);
                  setLocationError('');
                }
              })
              .catch((error: unknown) => {
                console.warn('Unable to publish gig location', error);
                if (active) {
                  setLocationSharingLive(false);
                  setLocationError(error instanceof Error && /permission_denied/i.test(error.message)
                    ? t('gig.locationSyncDenied')
                    : t('gig.locationSyncFailed'));
                }
              });
          },
        );
        if (active) subscription = nextSubscription;
        else nextSubscription.remove();
      } catch (error) {
        console.warn('Unable to start gig location tracking', error);
        if (active) {
          setLocationError(error instanceof Error && /permission_denied/i.test(error.message)
            ? t('gig.locationSyncDenied')
            : t('gig.locationUnavailable'));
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
  }, [gigId, locationRetry, setLocationSharingLive, setWorkerLocation, shouldTrackWorker, t]);

  useEffect(() => {
    if (!shouldReceiveWorkerLocation || !gigId) {
      setCustomerWorkerLocation(null);
      setCustomerLocationUpdatedAt(null);
      return undefined;
    }
    setLocationError('');
    return subscribeToGigWorkerLocation(gigId, (location) => {
      if (!location || Date.now() - location.updatedAt > 120_000) {
        setCustomerWorkerLocation(null);
        setCustomerLocationUpdatedAt(location?.updatedAt ?? null);
        return;
      }
      setCustomerWorkerLocation({ latitude: location.latitude, longitude: location.longitude, accuracy: location.accuracy });
      setCustomerLocationUpdatedAt(location.updatedAt);
      setLocationError('');
    }, (error) => {
      console.warn('Unable to receive gig worker location', error);
      setCustomerWorkerLocation(null);
      setLocationError(/permission_denied/i.test(error.message) ? t('gig.locationSyncDenied') : t('gig.locationSyncFailed'));
    });
  }, [gigId, shouldReceiveWorkerLocation, t]);

  useEffect(() => {
    if (routeGigId.current !== gigId) {
      routeGigId.current = gigId ?? null;
      lastRouteOrigin.current = null;
      setRouteResult(null);
      setRouteError('');
    }
    if (gigStatus !== 'in_progress' || !locationSharingLive || !workerLocation || !gigId || role !== 'worker') {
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

  useEffect(() => { void warmUpApiServer(); }, []);

  useEffect(() => {
    if (!gigId || gigStatus !== 'completed') { setPaymentStatus(null); return undefined; }
    let active = true;
    void fetchGigPaymentStatus(gigId)
      .then((status) => { if (active) setPaymentStatus(status); })
      .catch(() => { if (active) setPaymentStatus(null); });
    return () => { active = false; };
  }, [gigId, gigStatus]);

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

  const runAction = async (action: () => Promise<void>, successText: string) => {
    if (acting) return;
    setActing(true);
    setActionMessage(null);
    try {
      await action();
      await refreshData();
      setActionMessage({ text: successText, tone: 'success' });
    } catch (error) {
      setActionMessage({ text: error instanceof Error ? error.message : t('common.error'), tone: 'error' });
    } finally {
      setActing(false);
    }
  };

  const handleStart = () => {
    if (!gig) return;
    void runAction(() => startGig(gig.id), t('gig.startedSuccess'));
  };

  const handleComplete = () => {
    if (!gig) return;
    Alert.alert(t('gig.markComplete'), t('gig.confirmCompleteBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('gig.markComplete'),
        onPress: () => { void runAction(() => completeGig(gig.id), t('gig.completeSuccessBody')); },
      },
    ]);
  };

  const handleConfirmCompletion = () => {
    if (!gig) return;
    Alert.alert(t('customer.confirmCompletion'), t('gig.confirmCompletionBody', { payout: gig.payout }), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('customer.confirmCompletion'),
        onPress: () => { void runAction(() => confirmGigCompletion(gig.id), t('gig.completionConfirmedPayNext', { payout: gig.payout })); },
      },
    ]);
  };

  const handlePay = async () => {
    if (!gig || paying) return;
    setPaying(true);
    setActionMessage(null);
    try {
      const result = await payForGigWithRazorpay(gig, currentUser, t);
      if (result.outcome === 'paid') {
        setPaymentStatus('paid');
        await refreshData();
      }
      setActionMessage({
        text: result.message,
        tone: result.outcome === 'paid' ? 'success' : result.outcome === 'cancelled' ? 'info' : 'error',
      });
    } finally {
      setPaying(false);
    }
  };

  const customerHasWorker = role === 'employer' && Boolean(gig?.workerUserId || gig?.workerId);
  const isPaid = paymentStatus === 'paid' || gig?.paymentStatus === 'paid';
  const nextStepText = !gig ? ''
    : role === 'worker' && isAssignedWorker
      ? gig.status === 'accepted' ? t('gig.nextStepWorkerAccepted')
        : gig.status === 'in_progress' ? t('gig.nextStepWorkerInProgress')
          : gig.status === 'completion_pending' ? t('gig.completionSubmitted')
            : gig.status === 'completed' ? (isPaid ? t('customer.paymentPaid') : t('gig.nextStepWorkerCompleted'))
              : t(`gig.status.${gig.status}` as never)
      : role === 'employer' && isCustomer
        ? gig.status === 'open' ? t('customer.waitingForWorker')
          : gig.status === 'accepted' ? t('gig.nextStepCustomerAccepted')
            : gig.status === 'in_progress' ? t('gig.nextStepCustomerInProgress')
              : gig.status === 'completion_pending' ? t('gig.nextStepCustomerConfirm')
                : gig.status === 'completed' ? (isPaid ? t('customer.paymentPaid') : t('gig.nextStepCustomerPay', { payout: gig.payout }))
                  : t(`gig.status.${gig.status}` as never)
        : t(`gig.status.${gig.status}` as never);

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
          <BodyText>{gig.status === 'accepted' ? t('gig.contractAccepted') : t(`gig.status.${gig.status}` as never)} · {gig.address || gig.area}</BodyText>
          {gig.status === 'open' && role === 'worker' ? <BodyText>{t('gig.status.open')}</BodyText> : null}
          {gig.workerName ? <Text style={styles.workerName}>{gig.workerName}</Text> : null}
          {gig.arrivedAt ? <Text style={styles.infoText}>Worker arrived at site</Text> : null}
        </Card>
      ) : <BodyText>{t('gig.mapNearbyDescription')}</BodyText>}
      <LiveGigMap
        gig={gig}
        gigs={gigs}
        workerLocation={role === 'worker' ? workerLocation : customerLocationIsFresh ? customerWorkerLocation : null}
        showWorkerLocation={role === 'worker' ? locationSharingLive : customerLocationIsFresh}
        loading={loading}
        route={routeResult}
      />
      {shouldTrackWorker ? (
        <MapStatus live={locationSharingLive} error={locationError || undefined} />
      ) : customerHasWorker ? (
        <Card style={styles.infoCard}><Text style={styles.infoText}>{gig?.arrivedAt ? 'Worker has arrived at your task location.' : gig?.status === 'in_progress' && customerLocationIsFresh ? `${t('gig.workerLocationLive')} · ${new Date(customerLocationUpdatedAt ?? Date.now()).toLocaleTimeString()}` : gig?.status === 'in_progress' ? t('gig.workerLocationWaiting') : t('gig.workerLocationStartsOnTaskStart')}</Text></Card>
      ) : (
        <Card style={styles.infoCard}><Text style={styles.infoText}>{t('gig.mapInfo')}</Text></Card>
      )}
      {gig ? (
        <Card style={styles.actionCard}>
          <Text style={styles.actionTitle}>{t('gig.nextStepTitle')}</Text>
          <BodyText>{nextStepText}</BodyText>
          {actionMessage ? <StatusBanner message={actionMessage.text} tone={actionMessage.tone} /> : null}
          {role === 'worker' && gig.status === 'open' && !isCustomer ? (
            <PrimaryButton title={t('gig.viewAcceptTask')} onPress={() => navigation.navigate('GigDetails', { gigId: gig.id })} />
          ) : null}
          {role === 'worker' && isAssignedWorker && gig.status === 'accepted' ? (
            <PrimaryButton title={acting ? t('common.loading') : t('gig.startTask')} busy={acting} disabled={acting} onPress={handleStart} />
          ) : null}
          {role === 'worker' && isAssignedWorker && gig.status === 'in_progress' ? (
            <>
              {!gig.arrivedAt && workerLocation ? (
                <PrimaryButton title={arriving ? t('common.loading') : t('gig.markArrived')} busy={arriving} disabled={arriving || acting} onPress={() => { void handleArrive(); }} />
              ) : null}
              <PrimaryButton title={acting ? t('common.loading') : t('gig.markComplete')} busy={acting} disabled={acting} onPress={handleComplete} />
            </>
          ) : null}
          {role === 'employer' && isCustomer && gig.status === 'completion_pending' ? (
            <PrimaryButton title={acting ? t('common.loading') : t('customer.confirmCompletion')} busy={acting} disabled={acting} onPress={handleConfirmCompletion} />
          ) : null}
          {role === 'employer' && isCustomer && gig.status === 'completed' && !isPaid ? (
            <PrimaryButton
              title={paying ? t('customer.paymentProgress') : t('customer.payNow', { payout: gig.payout })}
              busy={paying}
              disabled={paying}
              onPress={() => { void handlePay(); }}
            />
          ) : null}
          {gig.status === 'completed' && isPaid ? <Badge label={t('customer.paymentPaid')} /> : null}
        </Card>
      ) : null}
      {shouldTrackWorker && locationError ? (
        <PrimaryButton
          title={loading ? t('common.loading') : t('gig.retryLocation')}
          disabled={loading}
          onPress={() => {
            setLocationError('');
            setLoading(true);
            setLocationRetry((attempt) => attempt + 1);
          }}
        />
      ) : null}
      {routeError ? <Card style={styles.infoCard}><Text style={styles.infoText}>{routeError}</Text></Card> : null}
      {!workerLocation && shouldTrackWorker && !loading && !locationError ? <EmptyState title={t('gig.locationWaiting')} detail={t('gig.locationPermissionHint')} /> : null}
      {role === 'employer' && !(gig?.workerUserId || gig?.workerId) ? <PrimaryButton title={t('customer.requestsTitle')} onPress={() => navigation.goBack()} /> : null}
      {locationError ? <Card style={styles.infoCard}><Text style={styles.infoText}>{locationError}</Text></Card> : null}
      <View style={styles.disclaimerCard}><Text style={styles.disclaimerText}>{t('gig.mapDisclaimer')}</Text></View>
    </Page>
  );
}

const styles = StyleSheet.create({
  page: { gap: 16 },
  headingRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  eyebrow: { color: colors.secondaryText, fontSize: 12 },
  payout: { color: colors.primaryDark, fontSize: 23, fontWeight: '800' },
  taskCard: { gap: 4 },
  actionCard: { gap: 12, borderColor: '#D5EDE1' },
  actionTitle: { color: colors.ink, fontWeight: '800', fontSize: 16, letterSpacing: -0.2 },
  taskTitle: { color: colors.ink, fontWeight: '700', fontSize: 14 },
  workerName: { color: colors.primaryDark, fontSize: 12, fontWeight: '600', marginTop: 3 },
  infoCard: { backgroundColor: colors.accent, borderColor: '#D5EDE1' },
  infoText: { color: colors.primaryDark, fontSize: 12, lineHeight: 17 },
  disclaimerCard: { paddingVertical: 5 },
  disclaimerText: { color: colors.secondaryText, textAlign: 'center', fontSize: 12, lineHeight: 15 },
});
