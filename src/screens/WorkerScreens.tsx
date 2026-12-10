import React, { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { createBottomTabNavigator, BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { Bell, BriefcaseBusiness, Clock3, Heart, House, MapPin, Search, Sparkles, UserRound, Wrench } from 'lucide-react-native';
import { NativeStackScreenProps, NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import * as Location from 'expo-location';
import { Gig } from '../data/gigs';
import { GigCard, LiveGigMap } from '../components/gigs';
import { Badge, BodyText, Card, EmptyState, Heading, LanguagePicker, Page, PrimaryButton, SectionTitle } from '../components/ui';
import { RootStackParamList } from '../../App';
import { useAppState } from '../state/AppContext';
import { recommendGigs } from '../services/recommendations';
import { colors, spacing } from '../theme';

type WorkerTabsParamList = {
  Nearby: undefined;
  MyGigs: undefined;
  Map: undefined;
  Saved: undefined;
  Profile: undefined;
};

const Tab = createBottomTabNavigator<WorkerTabsParamList>();
type NearbyProps = BottomTabScreenProps<WorkerTabsParamList, 'Nearby'>;
type GigDetailsProps = NativeStackScreenProps<RootStackParamList, 'GigDetails'>;
type RootNavigation = NativeStackNavigationProp<RootStackParamList>;

const skills = [
  { id: 'plumbing' as const, label: 'gig.category.plumbing', icon: '🔧' },
  { id: 'electrical' as const, label: 'gig.category.electrical', icon: '⚡' },
  { id: 'carpentry' as const, label: 'gig.category.carpentry', icon: '🪚' },
  { id: 'cleaning' as const, label: 'gig.category.cleaning', icon: '🧹' },
  { id: 'delivery' as const, label: 'gig.category.delivery', icon: '🛵' },
];

export function WorkerTabs() {
  const { t } = useTranslation();
  const icons = {
    Nearby: House,
    MyGigs: BriefcaseBusiness,
    Map: MapPin,
    Saved: Heart,
    Profile: UserRound,
  };
  const tabKeys = { Nearby: 'tabs.nearby', MyGigs: 'tabs.myGigs', Map: 'tabs.map', Saved: 'tabs.saved', Profile: 'tabs.profile' };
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
      <Tab.Screen name="Nearby" component={NearbyGigsScreen} />
      <Tab.Screen name="MyGigs" component={MyGigsScreen} />
      <Tab.Screen name="Map" component={WorkerMapTab} />
      <Tab.Screen name="Saved" component={SavedGigsScreen} />
      <Tab.Screen name="Profile" component={WorkerProfileScreen} />
    </Tab.Navigator>
  );
}

function NearbyGigsScreen({ navigation }: NearbyProps) {
  const { t } = useTranslation();
  const { gigs, savedIds, workerSkill, workerLocation, toggleSaved, acceptGig, setWorkerSkill, setWorkerLocation } = useAppState();
  const rootNavigation = useNavigation<RootNavigation>();
  const [query, setQuery] = useState('');
  const recommendations = useMemo(() => recommendGigs(gigs, workerSkill, workerLocation), [gigs, workerSkill, workerLocation]);
  const filtered = recommendations.filter((gig) => `${gig.title} ${gig.area} ${gig.category} ${gig.description}`.toLowerCase().includes(query.toLowerCase()));
  const activeGig = gigs.find((gig) => gig.status === 'accepted');

  const acceptTask = async (gigId: string) => {
    try {
      if (await acceptGig(gigId)) rootNavigation.navigate('GigMap', { gigId });
      else Alert.alert(t('gig.unavailableTitle'), t('gig.unavailableBody'));
    } catch (error) {
      console.error('Unable to accept gig', error);
      Alert.alert(t('common.error'));
    }
  };

  const useCurrentLocation = async () => {
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(t('gig.locationDenied'));
        return;
      }
      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setWorkerLocation({ latitude: position.coords.latitude, longitude: position.coords.longitude });
    } catch (error) {
      console.error('Unable to use current location for gig recommendations', error);
      Alert.alert(t('gig.locationUnavailable'));
    }
  };

  const confirmGigAcceptance = (gig: Gig) => Alert.alert(t('gig.acceptTitle'), t('gig.acceptPrompt', { payout: gig.payout }), [
    { text: t('common.cancel'), style: 'cancel' },
    { text: t('gig.confirmAccept', { payout: gig.payout }), onPress: () => { void acceptTask(gig.id); } },
  ]);

  return (
    <Page contentStyle={styles.homePage}>
      <View style={styles.topHeader}>
        <View style={{ flex: 1 }}>
          <Text style={styles.eyebrow}>{t('gig.locationArea')}</Text>
          <Heading style={styles.homeGreeting}>{t('gig.goodMorning')}</Heading>
          <Pressable onPress={useCurrentLocation} style={styles.locationRow} accessibilityLabel={t('gig.locationUseDevice')}><MapPin size={13} color={colors.primary} /><Text style={styles.locationText}>{workerLocation ? t('gig.locationUpdated') : t('gig.nagpur')}</Text></Pressable>
        </View>
        <Pressable onPress={() => rootNavigation.navigate('Assistant')} style={styles.headerIcon}><Sparkles size={20} color={colors.primary} /></Pressable>
        <Pressable onPress={() => rootNavigation.navigate('GigMap', {})} style={styles.headerIcon}><MapPin size={20} color={colors.ink} /></Pressable>
      </View>
      <View style={styles.searchBar}>
        <Search size={18} color={colors.secondary} />
        <TextInput value={query} onChangeText={setQuery} placeholder={t('gig.searchPlaceholder')} placeholderTextColor={colors.secondary} style={styles.searchInput} returnKeyType="search" />
      </View>
      <Card style={styles.safetyBanner}><View style={styles.safetyIcon}><Text style={styles.safetyCheck}>✓</Text></View><Text style={styles.safetyText}>{t('gig.fixedPricePromise')}</Text></Card>
      {activeGig ? (
        <Pressable onPress={() => rootNavigation.navigate('GigMap', { gigId: activeGig.id })}>
          <Card style={styles.activeGigBanner}>
            <View style={styles.activeGigIcon}><MapPin size={18} color={colors.primary} /></View>
            <View style={{ flex: 1, gap: 3 }}><Text style={styles.activeGigTitle}>{activeGig.title}</Text><Text style={styles.locationText}>{t('gig.contractAccepted')} · ₹{activeGig.payout}</Text></View>
            <Text style={styles.chevron}>›</Text>
          </Card>
        </Pressable>
      ) : null}
      <SectionTitle title={t('gig.yourSkills')} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.skillRow}>
        {skills.map((skill) => (
          <Pressable key={skill.id} onPress={() => setWorkerSkill(skill.id)} style={[styles.skillChip, workerSkill === skill.id && styles.skillChipActive]}>
            <Text style={styles.skillEmoji}>{skill.icon}</Text><Text style={[styles.skillLabel, workerSkill === skill.id && styles.skillLabelActive]}>{t(skill.label)}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <View style={styles.recommendHeading}>
        <View style={{ flex: 1 }}><SectionTitle title={t('gig.recommendedNearby')} /><Text style={styles.recommendSub}>{t('gig.recommendationExplained')}</Text></View>
        <View style={styles.aiPill}><Sparkles size={12} color={colors.primary} /><Text style={styles.aiPillText}>AI</Text></View>
      </View>
      {filtered.length ? filtered.map((gig) => (
        <GigCard
          key={gig.id}
          gig={gig}
          distanceKm={gig.distanceFromWorkerKm}
          matchScore={gig.matchScore}
          recommendationReason={gig.recommendationReason}
          saved={savedIds.includes(gig.id)}
          onSave={() => toggleSaved(gig.id)}
          onAccept={() => confirmGigAcceptance(gig)}
          onOpen={() => rootNavigation.navigate('GigDetails', { gigId: gig.id })}
        />
      )) : <EmptyState title={t('gig.noNearby')} detail={t('gig.tryAnotherSkill')} />}
      <PrimaryButton title={t('gig.openMap')} onPress={() => navigation.navigate('Map')} />
    </Page>
  );
}

function MyGigsScreen() {
  const { t } = useTranslation();
  const { gigs, completeGig } = useAppState();
  const rootNavigation = useNavigation<RootNavigation>();
  const markComplete = async (gigId: string) => {
    try {
      await completeGig(gigId);
    } catch (error) {
      console.error('Unable to complete gig', error);
      Alert.alert(t('common.error'));
    }
  };
  const mine = gigs.filter((gig) => gig.status !== 'open');
  return (
    <Page>
      <Heading>{t('tabs.myGigs')}</Heading>
      <BodyText>{t('gig.myGigsSubtitle')}</BodyText>
      {mine.length ? mine.map((gig) => (
        <Card key={gig.id} style={styles.myGigCard}>
          <GigCard gig={gig} onAccept={() => {}} onOpen={() => rootNavigation.navigate('GigDetails', { gigId: gig.id })} />
          {gig.status === 'accepted' ? (
            <View style={styles.myGigActions}>
              <PrimaryButton compact title={t('gig.trackWorker')} onPress={() => rootNavigation.navigate('GigMap', { gigId: gig.id })} />
              <Pressable onPress={() => { void markComplete(gig.id); }} style={styles.completeButton}><Text style={styles.completeText}>{t('gig.markComplete')}</Text></Pressable>
            </View>
          ) : <Badge label={t('gig.completed')} />}
        </Card>
      )) : <EmptyState title={t('gig.noAcceptedGigs')} detail={t('gig.discoverGigsHint')} />}
    </Page>
  );
}

function WorkerMapTab() {
  const { t } = useTranslation();
  const { gigs, workerLocation, locationSharingLive } = useAppState();
  const rootNavigation = useNavigation<RootNavigation>();
  const activeGig = gigs.find((gig) => gig.status === 'accepted');
  return (
    <Page>
      <Heading>{t('gig.liveMap')}</Heading>
      <BodyText>{t('gig.mapNearbyDescription')}</BodyText>
      <LiveGigMap gig={activeGig} gigs={gigs} workerLocation={workerLocation} showWorkerLocation={locationSharingLive} />
      <PrimaryButton title={activeGig ? t('gig.trackGig') : t('gig.openMap')} onPress={() => rootNavigation.navigate('GigMap', activeGig ? { gigId: activeGig.id } : {})} />
    </Page>
  );
}

function SavedGigsScreen() {
  const { t } = useTranslation();
  const { gigs, savedIds, toggleSaved, acceptGig } = useAppState();
  const rootNavigation = useNavigation<RootNavigation>();
  const acceptTask = async (gigId: string) => {
    try {
      if (await acceptGig(gigId)) rootNavigation.navigate('GigMap', { gigId });
      else Alert.alert(t('gig.unavailableTitle'), t('gig.unavailableBody'));
    } catch (error) {
      console.error('Unable to accept gig', error);
      Alert.alert(t('common.error'));
    }
  };
  const saved = gigs.filter((gig) => savedIds.includes(gig.id));
  return (
    <Page>
      <Heading>{t('gig.savedGigs')}</Heading>
      {saved.length ? saved.map((gig) => (
        <GigCard key={gig.id} gig={gig} saved onSave={() => toggleSaved(gig.id)} onAccept={() => Alert.alert(t('gig.acceptTitle'), t('gig.acceptPrompt', { payout: gig.payout }), [
          { text: t('common.cancel'), style: 'cancel' },
          { text: t('gig.confirmAccept', { payout: gig.payout }), onPress: () => { void acceptTask(gig.id); } },
        ])} onOpen={() => rootNavigation.navigate('GigDetails', { gigId: gig.id })} />
      )) : <EmptyState title={t('gig.noSavedGigs')} detail={t('gig.saveForLater')} />}
    </Page>
  );
}

function WorkerProfileScreen() {
  const { t } = useTranslation();
  const { language, setLanguage, workerSkill, setWorkerSkill, setRole, logout } = useAppState();
  const languages = [{ code: 'en' as const, label: 'English' }, { code: 'hi' as const, label: 'हिंदी' }, { code: 'mr' as const, label: 'मराठी' }];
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
      <Heading>{t('tabs.profile')}</Heading>
      <Card style={styles.profileCard}>
        <View style={styles.profileAvatar}><Text style={styles.profileInitial}>O</Text></View>
        <View style={{ flex: 1, gap: 4 }}><Text style={styles.profileName}>Ojas</Text><Text style={styles.metaText}>{t('gig.workerProfile')}</Text><Badge label={t('gig.skillBadge', { skill: t(`gig.category.${workerSkill}`) })} /></View>
      </Card>
      <SectionTitle title={t('gig.skillPreference')} />
      <Card style={styles.skillGrid}>{skills.map((skill) => (
        <Pressable key={skill.id} onPress={() => setWorkerSkill(skill.id)} style={[styles.skillOption, workerSkill === skill.id && styles.skillChipActive]}>
          <Text style={styles.skillEmoji}>{skill.icon}</Text><Text style={[styles.skillLabel, workerSkill === skill.id && styles.skillLabelActive]}>{t(skill.label)}</Text>
        </Pressable>
      ))}</Card>
      <Card style={{ gap: 12 }}>
        <Text style={styles.settingTitle}>{t('profile.language')}</Text>
        <View style={styles.languageButtons}>{languages.map((item) => (
          <Pressable key={item.code} onPress={() => setLanguage(item.code)} style={[styles.languageChip, language === item.code && styles.languageChipActive]}>
            <Text style={[styles.languageChipText, language === item.code && styles.languageChipTextActive]}>{item.label}</Text>
          </Pressable>
        ))}</View>
      </Card>
      <PrimaryButton title={t('profile.switchCustomer')} onPress={() => Alert.alert(t('profile.switchCustomer'), t('gig.switchRolePrompt'), [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('common.continue'), onPress: () => setRole('employer') },
      ])} />
      <Pressable onPress={() => { void handleLogout(); }} style={styles.logoutButton}><Text style={styles.logoutText}>{t('profile.logout')}</Text></Pressable>
    </Page>
  );
}

export function GigDetailsScreen({ route, navigation }: GigDetailsProps) {
  const { t } = useTranslation();
  const { gigs, acceptGig, completeGig } = useAppState();
  const acceptTask = async (gigId: string) => {
    try {
      if (await acceptGig(gigId)) navigation.navigate('GigMap', { gigId });
      else Alert.alert(t('gig.unavailableTitle'), t('gig.unavailableBody'));
    } catch (error) {
      console.error('Unable to accept gig', error);
      Alert.alert(t('common.error'));
    }
  };
  const markComplete = async (gigId: string) => {
    try {
      await completeGig(gigId);
    } catch (error) {
      console.error('Unable to complete gig', error);
      Alert.alert(t('common.error'));
    }
  };
  const gig = gigs.find((item) => item.id === route.params.gigId);
  if (!gig) return <Page><EmptyState title={t('gig.unavailableTitle')} detail={t('gig.unavailableBody')} /></Page>;
  return (
    <Page>
      <View style={styles.detailTop}><View style={styles.detailIcon}><Wrench size={24} color={colors.primary} /></View><View style={{ flex: 1, gap: 4 }}><Heading style={styles.detailTitle}>{gig.title}</Heading><Text style={styles.metaText}>{gig.customer} · {gig.area}</Text></View></View>
      <Card style={styles.payoutCard}><Text style={styles.payoutLabel}>{t('gig.fixedPayout')}</Text><Text style={styles.payoutAmount}>₹{gig.payout}</Text><Text style={styles.metaText}>{t('gig.noHourlyRate')}</Text></Card>
      <SectionTitle title={t('gig.taskDetails')} />
      <Card style={{ gap: 12 }}><BodyText>{gig.description}</BodyText><View style={styles.metaRow}><View style={styles.locationRow}><MapPin size={15} color={colors.primary} /><Text style={styles.metaText}>{gig.area}, Nagpur</Text></View><View style={styles.locationRow}><Clock3 size={15} color={colors.primary} /><Text style={styles.metaText}>{t('gig.timeEstimate', { minutes: gig.etaMinutes })}</Text></View></View></Card>
      <SectionTitle title={t('gig.customerLocation')} />
      <Pressable onPress={() => navigation.navigate('GigMap', { gigId: gig.id })} style={styles.mapPreview}><Text style={styles.mapPreviewLabel}>{t('gig.openMapToNavigate')}</Text></Pressable>
      <View style={styles.detailBottom}>
        {gig.status === 'open' ? <PrimaryButton title={t('gig.acceptFor', { payout: gig.payout })} onPress={() => Alert.alert(t('gig.acceptTitle'), t('gig.acceptPrompt', { payout: gig.payout }), [
          { text: t('common.cancel'), style: 'cancel' },
          { text: t('gig.confirmAccept', { payout: gig.payout }), onPress: () => { void acceptTask(gig.id); } },
        ])} /> : gig.status === 'accepted' ? <PrimaryButton title={t('gig.trackWorker')} onPress={() => navigation.navigate('GigMap', { gigId: gig.id })} /> : <Badge label={t('gig.completed')} />}
        {gig.status === 'accepted' ? <Pressable onPress={() => { void markComplete(gig.id); }} style={styles.completeButton}><Text style={styles.completeText}>{t('gig.markComplete')}</Text></Pressable> : null}
      </View>
    </Page>
  );
}

const styles = StyleSheet.create({
  tabBar: { height: 64, paddingTop: 6, paddingBottom: 6, borderTopColor: colors.border, backgroundColor: colors.surface, elevation: 8 },
  tabLabel: { fontSize: 10, fontWeight: '600' },
  homePage: { gap: 14 },
  topHeader: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  eyebrow: { color: colors.secondary, fontSize: 11 },
  homeGreeting: { fontSize: 22, marginTop: 2 },
  locationRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  locationText: { color: colors.secondary, fontSize: 11 },
  metaText: { color: colors.secondary, fontSize: 11, lineHeight: 16 },
  headerIcon: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 13, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  searchBar: { minHeight: 48, borderRadius: 13, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center', gap: 9 },
  searchInput: { flex: 1, minHeight: 44, color: colors.ink, fontSize: 13, paddingVertical: 0 },
  safetyBanner: { backgroundColor: colors.accent, padding: 10, flexDirection: 'row', alignItems: 'center', gap: 8 },
  safetyIcon: { width: 18, height: 18, backgroundColor: colors.primary, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  safetyCheck: { color: '#fff', fontSize: 11, fontWeight: '800' },
  safetyText: { color: colors.primaryDark, fontSize: 11, flex: 1, fontWeight: '600' },
  skillRow: { flexDirection: 'row', gap: 8 },
  skillChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 18, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  skillChipActive: { backgroundColor: colors.accent, borderColor: colors.primary },
  skillEmoji: { fontSize: 13 },
  skillLabel: { color: colors.secondary, fontSize: 11, fontWeight: '600' },
  skillLabelActive: { color: colors.primaryDark },
  recommendHeading: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  recommendSub: { color: colors.secondary, fontSize: 10, marginTop: 3 },
  aiPill: { flexDirection: 'row', gap: 4, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 10, backgroundColor: colors.accent },
  aiPillText: { color: colors.primaryDark, fontSize: 10, fontWeight: '800' },
  activeGigBanner: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  activeGigIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  activeGigTitle: { color: colors.ink, fontSize: 13, fontWeight: '700' },
  chevron: { color: colors.secondary, fontSize: 23 },
  myGigCard: { gap: 10 },
  myGigActions: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  completeButton: { paddingVertical: 10, paddingHorizontal: 12 },
  completeText: { color: colors.primaryDark, fontWeight: '700', fontSize: 12 },
  profileCard: { flexDirection: 'row', alignItems: 'center', gap: 13 },
  profileAvatar: { width: 58, height: 58, borderRadius: 20, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  profileInitial: { color: colors.primaryDark, fontSize: 24, fontWeight: '800' },
  profileName: { color: colors.ink, fontSize: 17, fontWeight: '700' },
  skillGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  skillOption: { flexDirection: 'row', gap: 5, alignItems: 'center', paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: colors.border },
  settingTitle: { color: colors.ink, fontSize: 13, fontWeight: '700' },
  languageButtons: { flexDirection: 'row', gap: 8 },
  languageChip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 9, backgroundColor: colors.muted },
  languageChipActive: { backgroundColor: colors.accent, borderWidth: 1, borderColor: colors.primary },
  languageChipText: { color: colors.secondary, fontSize: 12, fontWeight: '600' },
  languageChipTextActive: { color: colors.primaryDark },
  logoutButton: { alignItems: 'center', padding: 12 },
  logoutText: { color: colors.error, fontSize: 13, fontWeight: '700' },
  detailTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  detailIcon: { width: 50, height: 50, borderRadius: 16, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  detailTitle: { fontSize: 19 },
  payoutCard: { backgroundColor: colors.accent, borderColor: '#D5EDE1', gap: 4, alignItems: 'center', paddingVertical: 20 },
  payoutLabel: { color: colors.primaryDark, fontSize: 12, fontWeight: '600' },
  payoutAmount: { color: colors.ink, fontSize: 34, fontWeight: '800' },
  metaRow: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 },
  mapPreview: { height: 130, borderRadius: 14, backgroundColor: '#E8EFEB', alignItems: 'center', justifyContent: 'center' },
  mapPreviewLabel: { color: colors.secondary, fontSize: 12 },
  detailBottom: { marginTop: 'auto', gap: 8 },
});
