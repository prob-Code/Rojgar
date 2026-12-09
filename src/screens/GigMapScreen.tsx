import React, { useEffect, useState } from 'react';
import { Text, View, StyleSheet } from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as Location from 'expo-location';
import { useTranslation } from 'react-i18next';
import { RootStackParamList } from '../../App';
import { LiveGigMap, MapStatus } from '../components/gigs';
import { BodyText, Card, EmptyState, Heading, Page, PrimaryButton } from '../components/ui';
import { useAppState } from '../state/AppContext';
import { colors } from '../theme';

type Props = NativeStackScreenProps<RootStackParamList, 'GigMap'>;

export function GigMapScreen({ route, navigation }: Props) {
  const { t } = useTranslation();
  const { gigs, role, workerLocation, locationSharingLive, setWorkerLocation, setLocationSharingLive } = useAppState();
  const gig = route.params.gigId ? gigs.find((item) => item.id === route.params.gigId) : undefined;
  const shouldTrackWorker = role === 'worker' && gig?.status === 'accepted';
  const [loading, setLoading] = useState(shouldTrackWorker);
  const [locationError, setLocationError] = useState('');

  useEffect(() => {
    let active = true;
    let subscription: Location.LocationSubscription | undefined;

    if (!shouldTrackWorker) {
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
        setWorkerLocation({ latitude: initial.coords.latitude, longitude: initial.coords.longitude });
        setLocationSharingLive(true);
        setLocationError('');
        setLoading(false);

        const nextSubscription = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.Balanced, distanceInterval: 8, timeInterval: 5000 },
          (position) => {
            if (!active) return;
            setWorkerLocation({ latitude: position.coords.latitude, longitude: position.coords.longitude });
            setLocationSharingLive(true);
            setLocationError('');
          },
        );
        if (active) subscription = nextSubscription;
        else nextSubscription.remove();
      } catch (error) {
        console.error('Unable to start gig location tracking', error);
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
      if (shouldTrackWorker) setLocationSharingLive(false);
    };
  }, [setLocationSharingLive, setWorkerLocation, shouldTrackWorker, t]);

  const sharedTracking = role === 'worker' ? locationSharingLive && !!workerLocation : false;
  const customerHasWorker = role === 'employer' && !!gig?.workerId;
  const locationDescription = customerHasWorker && !locationSharingLive
    ? t('gig.locationNeedsConnection')
    : undefined;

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
          <BodyText>{gig.status === 'accepted' ? t('gig.contractAccepted') : t(`gig.status.${gig.status}`)} · {gig.area}</BodyText>
          {gig.workerId ? <Text style={styles.workerName}>{gig.workerId}</Text> : null}
        </Card>
      ) : <BodyText>{t('gig.mapNearbyDescription')}</BodyText>}
      <LiveGigMap gig={gig} gigs={gigs} workerLocation={workerLocation} showWorkerLocation={locationSharingLive} loading={loading} />
      {shouldTrackWorker ? (
        <MapStatus live={sharedTracking} error={locationError || undefined} />
      ) : customerHasWorker ? (
        <MapStatus live={locationSharingLive} error={locationDescription} />
      ) : (
        <Card style={styles.infoCard}><Text style={styles.infoText}>{t('gig.mapInfo')}</Text></Card>
      )}
      {!workerLocation && shouldTrackWorker && !loading && !locationError ? <EmptyState title={t('gig.locationWaiting')} detail={t('gig.locationPermissionHint')} /> : null}
      {role === 'employer' && !gig?.workerId ? <PrimaryButton title={t('customer.requestsTitle')} onPress={() => navigation.goBack()} /> : null}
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
