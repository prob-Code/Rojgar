import React, { useEffect, useMemo, useState } from 'react';
import Constants from 'expo-constants';
import { NativeModules, Platform, TurboModuleRegistry } from 'react-native';
import { Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { ClipboardList, House, MapPin, RefreshCw, UserRound } from 'lucide-react-native';
import { NativeStackScreenProps, NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { RootStackParamList } from '../../App';
import { Badge, BodyText, Card, EmptyState, Heading, Input, Page, PrimaryButton, SkeletonCards, StatusBanner } from '../components/ui';
import { warmUpApiServer } from '../services/api';
import { GigCard, LiveGigMap } from '../components/gigs';
import { useAppState } from '../state/AppContext';
import { colors } from '../theme';
import { coordinatesForArea, Gig } from '../locales/data/gigs';
import { createGigPaymentOrder, fetchGigPaymentStatus, verifyGigPayment, type GigPaymentStatus } from '../services/gigPayments';

type CustomerTabsParamList = {
  Home: undefined;
  Requests: undefined;
  Map: undefined;
  Profile: undefined;
};

const Tab = createBottomTabNavigator<CustomerTabsParamList>();
type PostGigProps = NativeStackScreenProps<RootStackParamList, 'PostGig'>;
type RootNavigation = NativeStackNavigationProp<RootStackParamList>;

const categoryOptions: Gig['category'][] = ['plumbing', 'electrical', 'carpentry', 'cleaning', 'delivery', 'other'];

export function EmployerTabs() {
  const { t } = useTranslation();
  const icons = { Home: House, Requests: ClipboardList, Map: MapPin, Profile: UserRound };
  const tabKeys = { Home: 'customer.tabs.home', Requests: 'customer.tabs.requests', Map: 'customer.tabs.map', Profile: 'customer.tabs.profile' };
  return (
    <Tab.Navigator screenOptions={({ route }) => {
      const Icon = icons[route.name];
      return {
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.secondary,
        tabBarStyle: styles.tabBar,
        tabBarLabelStyle: styles.tabLabel,
        tabBarIcon: ({ color, size }) => <Icon size={size} color={color} />,
        tabBarLabel: t(tabKeys[route.name]),
      };
    }}>
      <Tab.Screen name="Home" component={CustomerHomeScreen} />
      <Tab.Screen name="Requests" component={CustomerRequestsScreen} />
      <Tab.Screen name="Map" component={CustomerMapTab} />
      <Tab.Screen name="Profile" component={CustomerProfileScreen} />
    </Tab.Navigator>
  );
}

function isOwnEmployerGig(gig: Gig, authUid: string | null, employerProfileId?: string, firebaseUid?: string | null) {
  if (firebaseUid && gig.customerUid === firebaseUid) return true;
  if (authUid && gig.employerUserId) return gig.employerUserId === authUid;
  if (employerProfileId && gig.employerId) return gig.employerId === employerProfileId;
  return false;
}

function CustomerHomeScreen() {
  const { t } = useTranslation();
  const { gigs, authUid, firebaseUid, employerProfile, isSyncing, refreshData } = useAppState();
  const rootNavigation = useNavigation<RootNavigation>();
  const ownGigs = gigs.filter((gig) => isOwnEmployerGig(gig, authUid, employerProfile?._id, firebaseUid));
  const activeGigs = ownGigs.filter((gig) => gig.status === 'accepted');
  return (
    <Page>
      <View style={styles.header}>
        <View style={styles.customerAvatar}><House size={21} color={colors.primary} /></View>
        <View style={{ flex: 1 }}>
          <Text style={styles.eyebrow}>{employerProfile?.companyName || t('customer.welcome')}</Text>
          <Heading style={styles.customerName}>{t('customer.homeTitle')}</Heading>
        </View>
        <Pressable onPress={() => { void refreshData(); }} style={styles.areaBadge}>
          <RefreshCw size={12} color={isSyncing ? colors.primaryDark : colors.primary} />
          <Text style={styles.areaBadgeText}>{t('gig.nagpur')}</Text>
        </Pressable>
      </View>
      <Card style={styles.heroCard}>
        <Text style={styles.heroEyebrow}>{t('customer.heroLabel')}</Text>
        <Text style={styles.heroTitle}>{t('customer.heroTitle')}</Text>
        <BodyText>{t('customer.heroDescription')}</BodyText>
        <PrimaryButton title={t('customer.postTask')} onPress={() => rootNavigation.navigate('PostGig')} />
      </Card>
      <View style={styles.metricRow}>
        <Metric label={t('customer.openRequests')} value={String(ownGigs.filter((gig) => gig.status === 'open').length)} />
        <Metric label={t('customer.inProgress')} value={String(activeGigs.length)} />
        <Metric label={t('customer.completed')} value={String(ownGigs.filter((gig) => gig.status === 'completed').length)} />
      </View>
      {activeGigs.length ? (
        <>
          <Text style={styles.sectionTitle}>{t('customer.liveContracts')}</Text>
          {activeGigs.map((gig) => (
            <Card key={gig.id} style={styles.trackingCard}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.taskTitle}>{gig.title}</Text>
                <Text style={styles.meta}>{gig.workerId || 'Assigned worker'} · ₹{gig.payout}</Text>
              </View>
              <PrimaryButton compact title={t('gig.trackWorker')} onPress={() => rootNavigation.navigate('GigMap', { gigId: gig.id })} />
            </Card>
          ))}
        </>
      ) : (
        <Card style={styles.tipCard}><MapPin size={17} color={colors.primary} /><Text style={styles.tipText}>{t('customer.liveTrackingTip')}</Text></Card>
      )}
      <Text style={styles.sectionTitle}>{t('customer.howItWorks')}</Text>
      <Card style={styles.stepsCard}>
        <Step number="1" title={t('customer.stepPost')} body={t('customer.stepPostBody')} />
        <Step number="2" title={t('customer.stepAgree')} body={t('customer.stepAgreeBody')} />
        <Step number="3" title={t('customer.stepTrack')} body={t('customer.stepTrackBody')} />
      </Card>
    </Page>
  );
}

function CustomerRequestsScreen() {
  const { t } = useTranslation();
  const { gigs, jobs, authUid, firebaseUid, currentUser, employerProfile, confirmGigCompletion, isSyncing, refreshData } = useAppState();
  const rootNavigation = useNavigation<RootNavigation>();
  const ownGigs = useMemo(
    () => gigs.filter((gig) => isOwnEmployerGig(gig, authUid, employerProfile?._id, firebaseUid)),
    [gigs, authUid, firebaseUid, employerProfile?._id],
  );
  const ownJobs = jobs.filter((job) => (authUid && job.employerUserId === authUid) || (employerProfile?._id && job.employerId === employerProfile._id));
  const [paymentStatuses, setPaymentStatuses] = useState<Record<string, GigPaymentStatus>>({});
  const [payingGigId, setPayingGigId] = useState<string | null>(null);
  const [confirmingGigId, setConfirmingGigId] = useState<string | null>(null);
  const [paymentMessage, setPaymentMessage] = useState<{ text: string; tone: 'info' | 'success' | 'error' } | null>(null);

  useEffect(() => {
    // Wake a sleeping payment server before Pay is tapped.
    void warmUpApiServer();
  }, []);

  useEffect(() => {
    let active = true;
    const payable = ownGigs.filter((gig) => gig.status === 'completed');
    void Promise.all(payable.map(async (gig) => {
      try {
        return [gig.id, await fetchGigPaymentStatus(gig.id)] as const;
      } catch (error) {
        console.warn('Unable to load gig payment status', gig.id, error);
        return [gig.id, null] as const;
      }
    })).then((results) => {
      if (active) {
        setPaymentStatuses(Object.fromEntries(results.filter((entry) => entry[1] !== null)) as Record<string, GigPaymentStatus>);
      }
    });
    return () => { active = false; };
  }, [ownGigs]);

  const payForGig = async (gig: Gig) => {
    if (payingGigId) return;
    if (Platform.OS === 'web' || Constants.appOwnership === 'expo') {
      Alert.alert(t('customer.paymentFailed'), t('customer.paymentMobileOnly'));
      return;
    }
    const checkoutModule = NativeModules.RNRazorpayCheckout || TurboModuleRegistry.get('RNRazorpayCheckout');
    const eventModule = Platform.OS === 'ios'
      ? (NativeModules.RazorpayEventEmitter || TurboModuleRegistry.get('RazorpayEventEmitter'))
      : true;
    if (!checkoutModule || !eventModule) {
      Alert.alert(t('customer.paymentFailed'), t('customer.paymentBuildRequired'));
      return;
    }
    setPayingGigId(gig.id);
    try {
      const order = await createGigPaymentOrder(gig.id);
      const checkout = require('react-native-razorpay').default as {
        open: (options: Record<string, unknown>) => Promise<{
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }>;
      };
      const result = await checkout.open({
        key: order.keyId,
        order_id: order.orderId,
        amount: String(order.amount),
        currency: order.currency,
        name: t('customer.appTitle'),
        description: gig.title,
        prefill: {
          name: currentUser?.fullName ?? '',
          email: currentUser?.email ?? '',
          contact: currentUser?.phone ?? '',
        },
        theme: { color: '#159B75' },
      });
      const verification = await verifyGigPayment({ gigId: gig.id, ...result });
      if (!verification.paid) throw new Error(t('customer.paymentFailed'));
      setPaymentStatuses((current) => ({ ...current, [gig.id]: 'paid' }));
      setPaymentMessage({ text: t('customer.paymentSucceeded'), tone: 'success' });
    } catch (error) {
      const paymentError = error as { code?: unknown; description?: unknown; message?: unknown };
      const errorCode = String(paymentError.code ?? '');
      const details = errorCode === 'functions/not-found' || errorCode === 'not-found'
        ? t('customer.paymentBackendUnavailable')
        : errorCode === 'payment-api-unreachable'
          ? t('customer.paymentServerUnreachable')
        : errorCode === 'payment-api-timeout'
          ? t('customer.paymentServerTimeout')
        : errorCode === 'order-in-progress'
          ? t('customer.paymentOrderProcessing')
        : /RNRazorpayCheckout|RazorpayEventEmitter|native module/i.test(String(paymentError.message ?? ''))
          ? t('customer.paymentBuildRequired')
        : errorCode === 'functions/failed-precondition' || errorCode === 'razorpay-not-configured'
          ? t('customer.paymentSetupRequired')
          : errorCode === 'functions/unauthenticated'
            ? t('customer.paymentSignInRequired')
            : String(paymentError.description ?? paymentError.message ?? '');
      const connectionDiagnostic = errorCode === 'payment-api-unreachable' || errorCode === 'payment-api-timeout'
        ? String(paymentError.message ?? '')
        : '';
      const cancelled = String(paymentError.code) === '0' || /cancel/i.test(details);
      console.error('Unable to complete gig payment', error);
      // Full technical detail stays in logs; the user sees a human message.
      void connectionDiagnostic;
      setPaymentMessage({
        text: cancelled ? t('customer.paymentCancelled') : details || t('customer.paymentFailed'),
        tone: cancelled ? 'info' : 'error',
      });
    } finally {
      setPayingGigId(null);
    }
  };

  const confirmCompletion = async (gig: Gig) => {
    if (confirmingGigId) return;
    setConfirmingGigId(gig.id);
    try {
      await confirmGigCompletion(gig.id);
      await payForGig(gig);
    } catch (error) {
      Alert.alert(t('common.error'), error instanceof Error ? error.message : t('common.error'));
    } finally {
      setConfirmingGigId(null);
    }
  };

  return (
    <FlatList
      data={ownGigs}
      keyExtractor={(gig) => gig.id}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.feedContent}
      refreshControl={<RefreshControl refreshing={isSyncing} onRefresh={() => { void refreshData(); void warmUpApiServer({ force: true }); }} tintColor={colors.primary} colors={[colors.primary]} />}
      initialNumToRender={6}
      maxToRenderPerBatch={6}
      windowSize={7}
      removeClippedSubviews
      ListHeaderComponent={(
        <>
          <Heading>{t('customer.requestsTitle')}</Heading>
          <BodyText>{t('customer.requestsSubtitle')}</BodyText>
          {paymentMessage ? <StatusBanner message={paymentMessage.text} tone={paymentMessage.tone} /> : null}
          {isSyncing && !ownGigs.length ? <SkeletonCards /> : null}
        </>
      )}
      renderItem={({ item: gig }) => (
        <View style={styles.requestCard}>
          <GigCard gig={gig} onAccept={() => {}} onOpen={() => rootNavigation.navigate('GigDetails', { gigId: gig.id })} />
          <View style={styles.requestFooter}>
            {gig.status === 'open' ? <Badge label={t('customer.waitingForWorker')} tone="amber" /> : gig.status === 'accepted' || gig.status === 'in_progress' ? <>
              <Badge label={t('customer.workerAccepted')} />
              <PrimaryButton compact title={t('gig.trackWorker')} onPress={() => rootNavigation.navigate('GigMap', { gigId: gig.id })} />
            </> : gig.status === 'completion_pending' ? (
              <PrimaryButton compact title={confirmingGigId === gig.id ? t('common.loading') : t('customer.confirmCompletion')} busy={confirmingGigId === gig.id} disabled={confirmingGigId !== null} onPress={() => { void confirmCompletion(gig); }} />
            ) : paymentStatuses[gig.id] !== 'paid' ? (
              <View style={styles.requestFooter}>
                <BodyText>{t('customer.paymentTerms')}</BodyText>
                <PrimaryButton
                  compact
                  title={payingGigId === gig.id ? t('customer.paymentProgress') : t('customer.payNow', { payout: gig.payout })}
                  onPress={() => { void payForGig(gig); }}
                  busy={payingGigId === gig.id}
                  disabled={payingGigId !== null}
                />
              </View>
            ) : <View style={styles.requestFooter}><Badge label={t('customer.paymentPaid')} />{gig.paymentReference ? <BodyText>Razorpay payment · {gig.paymentReference}</BodyText> : null}<Badge label={t('gig.pendingEarnings')} /></View>}
          </View>
        </View>
      )}
      ListEmptyComponent={!isSyncing ? <EmptyState title={t('customer.noRequests')} detail={t('customer.postFirstTask')} /> : undefined}
      ListFooterComponent={(
        <>
      {ownJobs.length ? (
        <>
          <Text style={styles.sectionTitle}>Job openings posted</Text>
          {ownJobs.map((job) => (
            <Card key={job.id} style={{ gap: 6 }}>
              <Text style={styles.taskTitle}>{job.title}</Text>
              <Text style={styles.meta}>{job.salaryText} · {job.jobType} · {job.workMode}</Text>
              <Badge label={`Status: ${job.status}`} tone={job.status === 'active' ? undefined : 'amber'} />
            </Card>
          ))}
        </>
      ) : null}
      <PrimaryButton title={t('customer.postTask')} onPress={() => rootNavigation.navigate('PostGig')} />
        </>
      )}
    />
  );
}
function CustomerMapTab() {
  const { t } = useTranslation();
  const { gigs, authUid, firebaseUid, employerProfile, workerLocation, locationSharingLive } = useAppState();
  const rootNavigation = useNavigation<RootNavigation>();
  const activeGig = gigs.find((gig) => isOwnEmployerGig(gig, authUid, employerProfile?._id, firebaseUid) && (gig.status === 'accepted' || gig.status === 'in_progress'));
  return (
    <Page>
      <Heading>{t('gig.liveMap')}</Heading>
      <BodyText>{t('customer.mapDescription')}</BodyText>
      <LiveGigMap gig={activeGig} gigs={gigs} workerLocation={workerLocation} showWorkerLocation={locationSharingLive} />
      <PrimaryButton title={activeGig ? t('gig.trackWorker') : t('gig.openMap')} onPress={() => rootNavigation.navigate('GigMap', activeGig ? { gigId: activeGig.id } : {})} />
    </Page>
  );
}

function CustomerProfileScreen() {
  const { t } = useTranslation();
  const { currentUser, employerProfile, language, setLanguage, setRole, logout } = useAppState();
  const languages = [{ code: 'en' as const, label: 'English' }, { code: 'hi' as const, label: 'हिंदी' }, { code: 'mr' as const, label: 'मराठी' }];
  const displayName = employerProfile?.companyName || currentUser?.fullName || t('customer.you');
  const initial = displayName.charAt(0).toUpperCase();

  const handleSwitchRole = async () => {
    try {
      await setRole('worker');
    } catch (error) {
      Alert.alert(t('common.error'), error instanceof Error ? error.message : undefined);
    }
  };

  const handleLogout = async () => {
    try {
      await logout();
    } catch (error) {
      console.error('Unable to sign out', error);
      Alert.alert(t('common.error'));
    }
  };
  return (
    <Page>
      <Heading>{t('customer.profile')}</Heading>
      <Card style={styles.profileCard}>
        <View style={styles.profileAvatar}><Text style={styles.profileInitial}>{initial}</Text></View>
        <View style={{ flex: 1 }}>
          <Text style={styles.customerName}>{displayName}</Text>
          <Text style={styles.meta}>{currentUser?.email || t('gig.nagpur')}</Text>
        </View>
        <Badge label={t('customer.customerBadge')} />
      </Card>
      <Card style={{ gap: 12 }}>
        <Text style={styles.sectionTitle}>{t('profile.language')}</Text>
        <View style={styles.languageRow}>{languages.map((item) => (
          <Pressable key={item.code} onPress={() => setLanguage(item.code)} style={[styles.languageChip, language === item.code && styles.languageChipActive]}>
            <Text style={[styles.languageChipText, language === item.code && styles.languageChipTextActive]}>{item.label}</Text>
          </Pressable>
        ))}</View>
      </Card>
      <PrimaryButton title={t('profile.switchWorker')} onPress={() => Alert.alert(t('profile.switchWorker'), t('gig.switchRolePrompt'), [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('common.continue'), onPress: () => { void handleSwitchRole(); } },
      ])} />
      <Pressable onPress={() => { void handleLogout(); }} style={styles.logoutButton}><Text style={styles.logoutText}>{t('profile.logout')}</Text></Pressable>
    </Page>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <Card style={styles.metricCard}><Text style={styles.metricValue}>{value}</Text><Text style={styles.metricLabel}>{label}</Text></Card>;
}

function Step({ number, title, body }: { number: string; title: string; body: string }) {
  return <View style={styles.stepRow}><View style={styles.stepNumber}><Text style={styles.stepNumberText}>{number}</Text></View><View style={{ flex: 1, gap: 3 }}><Text style={styles.stepTitle}>{title}</Text><Text style={styles.meta}>{body}</Text></View></View>;
}

export function PostGigScreen({ navigation }: PostGigProps) {
  const { t } = useTranslation();
  const { publishGig, publishJobListing } = useAppState();
  const [postMode, setPostMode] = useState<'gig' | 'job'>('gig');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [payout, setPayout] = useState('');
  const [area, setArea] = useState('Dharampeth');
  const [category, setCategory] = useState<Gig['category']>('plumbing');
  const [error, setError] = useState('');
  const [publishing, setPublishing] = useState(false);

  const handlePublish = async () => {
    const fixedPayout = Number(payout);
    if (!title.trim() || !description.trim() || !area.trim() || !Number.isSafeInteger(fixedPayout) || fixedPayout < 1) {
      setError(t('customer.taskValidation'));
      return;
    }
    setPublishing(true);
    setError('');
    try {
      if (postMode === 'gig') {
        const point = coordinatesForArea(area);
        await publishGig({
          title: title.trim(),
          description: description.trim(),
          area: area.trim(),
          payout: fixedPayout,
          category,
          latitude: point.latitude,
          longitude: point.longitude,
        });
        Alert.alert(t('customer.requestPosted'), t('customer.fixedPayoutNotice', { payout: fixedPayout }), [
          { text: t('common.continue'), onPress: () => navigation.goBack() },
        ]);
      } else {
        const created = await publishJobListing({
          title: title.trim(),
          description: description.trim(),
          salaryMin: fixedPayout,
          salaryMax: fixedPayout,
          workMode: 'onsite',
          jobType: 'full-time',
        });
        const message = created.status === 'active'
          ? 'Your job opening is live in Available jobs.'
          : 'Saved as draft (active job publishing requires verified employer status).';
        Alert.alert('Job saved', message, [{ text: t('common.continue'), onPress: () => navigation.goBack() }]);
      }
    } catch (publishError) {
      console.error('Unable to publish', publishError);
      setError(publishError instanceof Error ? publishError.message : t('customer.taskPublishFailed'));
    } finally {
      setPublishing(false);
    }
  };
  return (
    <Page>
      <Text style={styles.postEyebrow}>{t('customer.postEyebrow')}</Text>
      <Heading>{postMode === 'gig' ? t('customer.postTitle') : 'Post a job opening'}</Heading>
      <View style={styles.categoryGrid}>
        <Pressable onPress={() => setPostMode('gig')} style={[styles.categoryChip, postMode === 'gig' && styles.categoryChipActive]}>
          <Text style={[styles.categoryText, postMode === 'gig' && styles.categoryTextActive]}>One-time Gig</Text>
        </Pressable>
        <Pressable onPress={() => setPostMode('job')} style={[styles.categoryChip, postMode === 'job' && styles.categoryChipActive]}>
          <Text style={[styles.categoryText, postMode === 'job' && styles.categoryTextActive]}>Job Opening</Text>
        </Pressable>
      </View>
      <BodyText>{t('customer.postDescription')}</BodyText>
      <Input label={t('customer.taskTitle')} placeholder={postMode === 'gig' ? t('customer.taskExample') : 'e.g. Site Electrician'} value={title} onChangeText={setTitle} />
      <Input label={t('customer.taskDetails')} placeholder={t('customer.taskDetailsHint')} value={description} onChangeText={setDescription} multiline textAlignVertical="top" style={{ minHeight: 100, paddingTop: 12 }} />
      <Card style={styles.fixedPriceCard}>
        <Text style={styles.priceLabel}>{postMode === 'gig' ? t('customer.fixedPayout') : 'Monthly salary (₹)'}</Text>
        <View style={styles.priceInputRow}><Text style={styles.rupee}>₹</Text><TextInput value={payout} onChangeText={(value) => setPayout(value.replace(/\D/g, '').slice(0, 7))} keyboardType="number-pad" placeholder={postMode === 'gig' ? '500' : '20000'} placeholderTextColor={colors.secondary} style={styles.priceInput} /></View>
        <Text style={styles.fixedHint}>{t('customer.fixedPayoutHint')}</Text>
      </Card>
      <Input label={t('customer.area')} placeholder={t('customer.areaHint')} value={area} onChangeText={setArea} />
      {error ? <Text style={styles.errorText}>{error}</Text> : null}
      <Card style={styles.trustCard}><Text style={styles.trustTitle}>{t('customer.noHiddenFees')}</Text><Text style={styles.meta}>{t('customer.paymentTerms')}</Text></Card>
      <PrimaryButton title={publishing ? t('common.loading') : t('customer.publishTask')} onPress={handlePublish} disabled={publishing} />
    </Page>
  );
}

const styles = StyleSheet.create({
  feedContent: { padding: 20, paddingBottom: 30, gap: 16 },
  tabBar: { height: 64, paddingTop: 6, paddingBottom: 6, borderTopColor: colors.border, backgroundColor: colors.surface, elevation: 8 },
  tabLabel: { fontSize: 10, fontWeight: '600' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  customerAvatar: { width: 44, height: 44, borderRadius: 15, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  eyebrow: { color: colors.secondary, fontSize: 11 },
  customerName: { color: colors.ink, fontSize: 17, fontWeight: '700' },
  areaBadge: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: colors.accent, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 6 },
  areaBadgeText: { color: colors.primaryDark, fontSize: 10, fontWeight: '700' },
  heroCard: { backgroundColor: colors.primaryDark, borderColor: colors.primaryDark, gap: 10, padding: 18 },
  heroEyebrow: { color: '#D5F2E6', fontSize: 11, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 },
  heroTitle: { color: '#fff', fontSize: 21, lineHeight: 28, fontWeight: '800' },
  metricRow: { flexDirection: 'row', gap: 8 },
  metricCard: { flex: 1, padding: 11, alignItems: 'center', gap: 4 },
  metricValue: { color: colors.ink, fontWeight: '800', fontSize: 20 },
  metricLabel: { color: colors.secondary, fontSize: 9, textAlign: 'center' },
  sectionTitle: { color: colors.ink, fontWeight: '700', fontSize: 15 },
  trackingCard: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  taskTitle: { color: colors.ink, fontSize: 13, fontWeight: '700' },
  meta: { color: colors.secondary, fontSize: 11, lineHeight: 16 },
  completeText: { color: colors.primaryDark, fontWeight: '700', fontSize: 12 },
  tipCard: { flexDirection: 'row', gap: 9, alignItems: 'center', backgroundColor: colors.accent },
  tipText: { flex: 1, color: colors.primaryDark, fontSize: 11, lineHeight: 17 },
  stepsCard: { gap: 15 },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stepNumber: { width: 28, height: 28, borderRadius: 10, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  stepNumberText: { color: colors.primaryDark, fontSize: 12, fontWeight: '800' },
  stepTitle: { color: colors.ink, fontSize: 12, fontWeight: '700' },
  requestCard: { gap: 9 },
  requestFooter: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 9, justifyContent: 'space-between' },
  profileCard: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  profileAvatar: { width: 52, height: 52, borderRadius: 18, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  profileInitial: { color: colors.primaryDark, fontSize: 21, fontWeight: '800' },
  languageRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  languageChip: { paddingHorizontal: 11, paddingVertical: 8, borderRadius: 9, backgroundColor: colors.muted },
  languageChipActive: { backgroundColor: colors.accent, borderWidth: 1, borderColor: colors.primary },
  languageChipText: { color: colors.secondary, fontSize: 11, fontWeight: '600' },
  languageChipTextActive: { color: colors.primaryDark },
  logoutButton: { alignItems: 'center', padding: 12 },
  logoutText: { color: colors.error, fontSize: 13, fontWeight: '700' },
  postEyebrow: { color: colors.primary, fontSize: 11, fontWeight: '700', textTransform: 'uppercase' },
  categoryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  categoryChip: { paddingHorizontal: 11, paddingVertical: 9, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  categoryChipActive: { borderColor: colors.primary, backgroundColor: colors.accent },
  categoryText: { color: colors.secondary, fontSize: 11, fontWeight: '600' },
  categoryTextActive: { color: colors.primaryDark },
  fixedPriceCard: { backgroundColor: '#F6FBF8', borderColor: '#D9EFE5', gap: 5, paddingVertical: 16 },
  priceLabel: { color: colors.ink, fontSize: 13, fontWeight: '700' },
  priceInputRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  rupee: { color: colors.primaryDark, fontSize: 25, fontWeight: '700' },
  priceInput: { flex: 1, fontSize: 27, fontWeight: '800', color: colors.ink, paddingVertical: 4 },
  fixedHint: { color: colors.secondary, fontSize: 10, lineHeight: 15 },
  trustCard: { backgroundColor: '#FFF9EF', borderColor: '#F6E8D0', gap: 4 },
  trustTitle: { color: '#93631A', fontSize: 12, fontWeight: '700' },
  errorText: { color: colors.error, fontSize: 12 },
});
