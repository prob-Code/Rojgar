import React, { useMemo, useState } from 'react';
import { Alert, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { createBottomTabNavigator, BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { Bell, BriefcaseBusiness, Clock3, Heart, House, MapPin, RefreshCw, Search, Sparkles, UserRound, Wrench } from 'lucide-react-native';
import { NativeStackScreenProps, NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import * as Location from 'expo-location';
import { Gig, JobListing } from '../locales/data/gigs';
import { GigCard, LiveGigMap } from '../components/gigs';
import { Badge, BodyText, Card, EmptyState, Heading, Page, PrimaryButton, SectionTitle, SkeletonCards } from '../components/ui';
import { RootStackParamList } from '../../App';
import { useAppState } from '../state/AppContext';
import { recommendGigs } from '../services/recommendations';
import { colors } from '../theme';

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
type JobDetailsProps = NativeStackScreenProps<RootStackParamList, 'JobDetails'>;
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
        tabBarInactiveTintColor: colors.tabInactive,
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

function JobCard({
  job,
  saved,
  appliedStatus,
  onSave,
  onApply,
  onOpen,
}: {
  job: JobListing;
  saved: boolean;
  appliedStatus?: string;
  onSave: () => void;
  onApply: () => void;
  onOpen: () => void;
}) {
  return (
    <Pressable onPress={onOpen}>
      <View style={styles.jobCard}>
        <View style={styles.jobHeader}>
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={styles.activeGigTitle}>{job.title}</Text>
            <Text style={styles.metaText}>{job.companyName} · {job.locationName}</Text>
          </View>
          <Pressable onPress={onSave} hitSlop={8}>
            <Heart size={19} color={saved ? colors.error : colors.secondary} fill={saved ? colors.error : 'transparent'} />
          </Pressable>
        </View>
        <Text style={styles.jobSalary}>{job.salaryText}</Text>
        <View style={styles.jobTagRow}>
          <Badge label={job.jobType} />
          <Badge label={job.workMode} tone="neutral" />
          {job.skillNames.slice(0, 2).map((skill) => (
            <Badge key={skill} label={skill} tone="amber" />
          ))}
        </View>
        <View style={styles.myGigActions}>
          <Text style={styles.metaText}>{job.vacancies} opening(s) · {job.createdAt}</Text>
          {appliedStatus ? (
            <Badge label={`Status: ${appliedStatus}`} />
          ) : (
            <PrimaryButton compact title="Apply" onPress={onApply} />
          )}
        </View>
      </View>
    </Pressable>
  );
}

function NearbyGigsScreen({ navigation }: NearbyProps) {
  const { t } = useTranslation();
  const {
    authUid,
    firebaseUid,
    currentUser,
    gigs,
    jobs,
    applications,
    savedIds,
    notifications,
    workerSkill,
    workerLocation,
    isSyncing,
    toggleSaved,
    acceptGig,
    applyToJobListing,
    setWorkerSkill,
    setWorkerLocation,
    refreshData,
    markNotificationRead,
  } = useAppState();
  const rootNavigation = navigation.getParent<RootNavigation>()!;
  const [query, setQuery] = useState('');
  const recommendations = useMemo(() => recommendGigs(gigs, workerSkill, workerLocation), [gigs, workerSkill, workerLocation]);
  const filteredGigs = recommendations.filter((gig) => `${gig.title} ${gig.area} ${gig.category} ${gig.description}`.toLowerCase().includes(query.toLowerCase()));
  const filteredJobs = jobs.filter((job) => job.status === 'active' && `${job.title} ${job.companyName} ${job.locationName} ${job.skillNames.join(' ')} ${job.description}`.toLowerCase().includes(query.toLowerCase()));
  const activeGig = gigs.find((gig) => (gig.status === 'accepted' || gig.status === 'in_progress') && (!gig.workerUserId || gig.workerUserId === authUid || gig.workerUserId === firebaseUid));
  const unreadNotifs = notifications.filter((n) => !n.isRead);

  const acceptTask = async (gigId: string) => {
    try {
      if (await acceptGig(gigId)) rootNavigation.navigate('GigMap', { gigId });
      else Alert.alert(t('gig.unavailableTitle'), t('gig.unavailableBody'));
    } catch (error) {
      console.error('Unable to accept gig', error);
      Alert.alert(t('gig.unavailableTitle'), error instanceof Error ? error.message : t('common.error'));
    }
  };

  const handleToggleSaved = async (itemId: string) => {
    try {
      await toggleSaved(itemId);
    } catch (error) {
      Alert.alert(t('common.error'), error instanceof Error ? error.message : undefined);
    }
  };

  const handleApplyJob = async (job: JobListing) => {
    try {
      await applyToJobListing(job.id);
      Alert.alert('Application sent', `Applied to "${job.title}". Saved in Firestore applications.`);
    } catch (error) {
      Alert.alert('Unable to apply', error instanceof Error ? error.message : t('common.error'));
    }
  };

  const showNotifications = () => {
    if (notifications.length === 0) {
      Alert.alert('Notifications', 'No notifications yet.');
      return;
    }
    const latest = notifications[0];
    Alert.alert(latest.title, latest.message, [
      { text: 'Close', style: 'cancel' },
      ...(!latest.isRead
        ? [{ text: 'Mark read', onPress: () => { void markNotificationRead(latest._id); } }]
        : []),
    ]);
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

  return (
    <FlatList
      data={filteredGigs}
      keyExtractor={(gig) => gig.id}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={[styles.feedContent, styles.homePage]}
      refreshControl={<RefreshControl refreshing={isSyncing} onRefresh={() => { void refreshData(); }} tintColor={colors.primary} colors={[colors.primary]} />}
      initialNumToRender={6}
      maxToRenderPerBatch={6}
      windowSize={7}
      removeClippedSubviews
      ListHeaderComponent={(
        <>
      <View style={styles.topHeader}>
        <View style={{ flex: 1 }}>
          <Text style={styles.eyebrow}>{currentUser?.fullName ? `NAMASTE, ${currentUser.fullName.toUpperCase()}` : t('gig.locationArea')}</Text>
          <Heading style={styles.homeGreeting}>{t('gig.goodMorning')}</Heading>
          <Pressable onPress={useCurrentLocation} style={styles.locationRow} accessibilityLabel={t('gig.locationUseDevice')}><MapPin size={13} color={colors.primary} /><Text style={styles.locationText}>{workerLocation ? t('gig.locationUpdated') : t('gig.nagpur')}</Text></Pressable>
        </View>
        <Pressable onPress={() => { void refreshData(); }} style={styles.headerIcon} accessibilityLabel="Refresh"><RefreshCw size={18} color={isSyncing ? colors.primary : colors.ink} /></Pressable>
        <Pressable onPress={showNotifications} style={styles.headerIcon} accessibilityLabel="Notifications">
          <Bell size={19} color={unreadNotifs.length ? colors.primary : colors.ink} />
        </Pressable>
        <Pressable onPress={() => rootNavigation.navigate('Assistant')} style={styles.headerIcon}><Sparkles size={20} color={colors.primary} /></Pressable>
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
        </>
      )}
      renderItem={({ item: gig }) => (
        <GigCard
          gig={gig}
          ownTask={gig.customerUid === firebaseUid || gig.employerUserId === currentUser?._id}
          distanceKm={gig.distanceFromWorkerKm}
          matchScore={gig.matchScore}
          recommendationReason={gig.recommendationReason}
          saved={savedIds.includes(gig.id)}
          onSave={() => { void handleToggleSaved(gig.id); }}
          onAccept={() => rootNavigation.navigate('GigDetails', { gigId: gig.id })}
          onOpen={() => rootNavigation.navigate('GigDetails', { gigId: gig.id })}
        />
      )}
      ListEmptyComponent={isSyncing ? <SkeletonCards /> : <EmptyState title={t('gig.noNearby')} detail={t('gig.tryAnotherSkill')} />}
      ListFooterComponent={(
        <>
      <View style={styles.recommendHeading}>
        <View style={{ flex: 1 }}>
          <SectionTitle title="Available jobs" />
          <Text style={styles.recommendSub}>Full-time, contract & local openings from Firestore</Text>
        </View>
        <Badge label={`${filteredJobs.length}`} />
      </View>
      {filteredJobs.length ? filteredJobs.map((job) => {
        const existingApp = applications.find((a) => a.jobId === job.id);
        return (
          <JobCard
            key={job.id}
            job={job}
            saved={savedIds.includes(job.id)}
            appliedStatus={existingApp?.status}
            onSave={() => { void handleToggleSaved(job.id); }}
            onApply={() => { void handleApplyJob(job); }}
            onOpen={() => rootNavigation.navigate('JobDetails', { jobId: job.id })}
          />
        );
      }) : <EmptyState title="No active jobs right now" detail="Check back soon for new openings." />}

      <PrimaryButton title={t('gig.openMap')} onPress={() => navigation.navigate('Map')} />
        </>
      )}
    />
  );
}

function MyGigsScreen() {
  const { t } = useTranslation();
  const { authUid, firebaseUid, gigs, jobs, applications, workHistory, completeGig, withdrawJobApplication } = useAppState();
  const rootNavigation = useNavigation<RootNavigation>();
  const markComplete = async (gigId: string) => {
    try {
      await completeGig(gigId);
      Alert.alert(t('gig.completed'), 'Recorded in Firestore work history.');
    } catch (error) {
      console.error('Unable to complete gig', error);
      Alert.alert(t('common.error'), error instanceof Error ? error.message : undefined);
    }
  };
  const mine = gigs.filter((gig) => gig.status !== 'open' && (!gig.workerUserId || gig.workerUserId === authUid || gig.workerUserId === firebaseUid));
  const pendingPayout = mine.filter((gig) => gig.payoutStatus === 'pending' || gig.payoutStatus === 'payout_ready' || gig.payoutStatus === 'processing' || gig.payoutStatus === 'paid').reduce((total, gig) => total + gig.payout, 0);
  return (
    <Page>
      <Heading>{t('tabs.myGigs')}</Heading>
      <BodyText>{t('gig.myGigsSubtitle')} ({workHistory.length} completed in history)</BodyText>
      <Card style={styles.myGigCard}><Text style={styles.metaText}>₹{pendingPayout.toLocaleString('en-IN')} · {t('gig.pendingEarnings')}</Text><BodyText>{t('gig.payoutNotConnected')}</BodyText></Card>
      {mine.length ? mine.map((gig) => (
        <Card key={gig.id} style={styles.myGigCard}>
          <GigCard gig={gig} onAccept={() => {}} onOpen={() => rootNavigation.navigate('GigDetails', { gigId: gig.id })} />
          {gig.status === 'accepted' || gig.status === 'in_progress' ? (
            <View style={styles.myGigActions}>
              <PrimaryButton compact title={t('gig.trackWorker')} onPress={() => rootNavigation.navigate('GigMap', { gigId: gig.id })} />
              {gig.status === 'in_progress' ? <Pressable onPress={() => { void markComplete(gig.id); }} style={styles.completeButton}><Text style={styles.completeText}>{t('gig.markComplete')}</Text></Pressable> : null}
            </View>
          ) : gig.status === 'completion_pending' ? <Badge label={t('gig.completionSubmitted')} /> : <Badge label={t('gig.completed')} />}
        </Card>
      )) : <EmptyState title={t('gig.noAcceptedGigs')} detail={t('gig.discoverGigsHint')} />}

      <SectionTitle title="My job applications" />
      {applications.length ? applications.map((app) => {
        const job = jobs.find((j) => j.id === app.jobId);
        return (
          <Card key={app._id} style={styles.jobCard}>
            <Text style={styles.activeGigTitle}>{job?.title || `Job ${app.jobId}`}</Text>
            <Text style={styles.metaText}>{job?.companyName || 'Employer'} · {job?.salaryText || ''}</Text>
            <View style={styles.myGigActions}>
              <Badge label={app.status} />
              {['applied', 'shortlisted'].includes(app.status) ? (
                <Pressable
                  onPress={() => {
                    void withdrawJobApplication(app._id).catch((err) =>
                      Alert.alert(t('common.error'), err instanceof Error ? err.message : undefined),
                    );
                  }}
                >
                  <Text style={styles.logoutText}>Withdraw</Text>
                </Pressable>
              ) : null}
            </View>
          </Card>
        );
      }) : <EmptyState title="No job applications yet" detail="Apply to any listing under Available jobs." />}
    </Page>
  );
}

function WorkerMapTab() {
  const { t } = useTranslation();
  const { authUid, firebaseUid, gigs, workerLocation, locationSharingLive } = useAppState();
  const rootNavigation = useNavigation<RootNavigation>();
  const activeGig = gigs.find((gig) => (gig.status === 'accepted' || gig.status === 'in_progress') && (!gig.workerUserId || gig.workerUserId === authUid || gig.workerUserId === firebaseUid));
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
  const { gigs, jobs, applications, savedIds, toggleSaved, acceptGig, applyToJobListing } = useAppState();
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
  const savedGigs = gigs.filter((gig) => savedIds.includes(gig.id));
  const savedJobs = jobs.filter((job) => savedIds.includes(job.id));
  return (
    <Page>
      <Heading>{t('gig.savedGigs')}</Heading>
      {savedGigs.map((gig) => (
        <GigCard key={gig.id} gig={gig} saved onSave={() => { void toggleSaved(gig.id); }} onAccept={() => Alert.alert(t('gig.acceptTitle'), t('gig.acceptPrompt', { payout: gig.payout }), [
          { text: t('common.cancel'), style: 'cancel' },
          { text: t('gig.confirmAccept', { payout: gig.payout }), onPress: () => { void acceptTask(gig.id); } },
        ])} onOpen={() => rootNavigation.navigate('GigDetails', { gigId: gig.id })} />
      ))}
      {savedJobs.map((job) => {
        const existingApp = applications.find((a) => a.jobId === job.id);
        return (
          <JobCard
            key={job.id}
            job={job}
            saved
            appliedStatus={existingApp?.status}
            onSave={() => { void toggleSaved(job.id); }}
            onApply={() => {
              void applyToJobListing(job.id)
                .then(() => Alert.alert('Application sent', `Applied to "${job.title}".`))
                .catch((err) => Alert.alert(t('common.error'), err instanceof Error ? err.message : undefined));
            }}
            onOpen={() => rootNavigation.navigate('JobDetails', { jobId: job.id })}
          />
        );
      })}
      {savedGigs.length === 0 && savedJobs.length === 0 ? (
        <EmptyState title={t('gig.noSavedGigs')} detail={t('gig.saveForLater')} />
      ) : null}
    </Page>
  );
}

function WorkerProfileScreen() {
  const { t } = useTranslation();
  const {
    currentUser,
    workerProfile,
    workHistory,
    language,
    setLanguage,
    workerSkill,
    setWorkerSkill,
    setRole,
    logout,
  } = useAppState();
  const languages = [{ code: 'en' as const, label: 'English' }, { code: 'hi' as const, label: 'हिंदी' }, { code: 'mr' as const, label: 'मराठी' }];
  const displayName = currentUser?.fullName || 'Worker';
  const initial = displayName.charAt(0).toUpperCase();

  const handleSwitchRole = async () => {
    try {
      await setRole('employer');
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
      <Heading>{t('tabs.profile')}</Heading>
      <Card style={styles.profileCard}>
        <View style={styles.profileAvatar}><Text style={styles.profileInitial}>{initial}</Text></View>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={styles.profileName}>{displayName}</Text>
          <Text style={styles.metaText}>{currentUser?.email || t('gig.workerProfile')} · {workHistory.length} completed</Text>
          <Badge label={`${t('gig.skillBadge', { skill: t(`gig.category.${workerSkill}`) })} · ${workerProfile?.verificationStatus || 'pending'}`} />
        </View>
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
        { text: t('common.continue'), onPress: () => { void handleSwitchRole(); } },
      ])} />
      <Pressable onPress={() => { void handleLogout(); }} style={styles.logoutButton}><Text style={styles.logoutText}>{t('profile.logout')}</Text></Pressable>
    </Page>
  );
}

export function GigDetailsScreen({ route, navigation }: GigDetailsProps) {
  const { t } = useTranslation();
  const { authUid, firebaseUid, role, gigs, acceptGig, completeGig, submitReview, submitReport } = useAppState();
  const [accepting, setAccepting] = useState(false);
  const acceptTask = async (gigId: string) => {
    if (accepting) return;
    setAccepting(true);
    try {
      if (await acceptGig(gigId)) navigation.navigate('GigMap', { gigId });
      else Alert.alert(t('gig.unavailableTitle'), t('gig.unavailableBody'));
    } catch (error) {
      console.error('Unable to accept gig', error);
      Alert.alert(t('common.error'), error instanceof Error ? error.message : undefined);
    } finally {
      setAccepting(false);
    }
  };
  const markComplete = async (gigId: string) => {
    try {
      await completeGig(gigId);
      Alert.alert(t('gig.completeSuccessTitle'), t('gig.completeSuccessBody'));
    } catch (error) {
      console.error('Unable to complete gig', error);
      Alert.alert(t('common.error'), error instanceof Error ? error.message : undefined);
    }
  };
  const gig = gigs.find((item) => item.id === route.params.gigId);
  if (!gig) return <Page><EmptyState title={t('gig.unavailableTitle')} detail={t('gig.unavailableBody')} /></Page>;

  const reviewTargetId = role === 'employer' ? gig.workerUserId : gig.employerUserId;

  const handleRate = async () => {
    if (!reviewTargetId || reviewTargetId === authUid) return;
    try {
      await submitReview({
        revieweeId: reviewTargetId,
        workRequestId: gig.id,
        rating: 5,
        comment: `Completed "${gig.title}" smoothly`,
      });
      Alert.alert('Thank you', 'Your 5-star review has been saved to Firestore.');
    } catch (error) {
      Alert.alert(t('common.error'), error instanceof Error ? error.message : undefined);
    }
  };

  const handleReport = () => {
    Alert.alert(t('common.reportJob'), 'Submit a moderation report for this task?', [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: 'Report',
        style: 'destructive',
        onPress: () => {
          void submitReport({
            reportedJobId: gig.id,
            reportedUserId: gig.employerUserId,
            reason: 'User flagged listing from mobile app',
          })
            .then(() => Alert.alert('Reported', 'Thank you. Your report has been submitted.'))
            .catch((err) => Alert.alert(t('common.error'), err instanceof Error ? err.message : undefined));
        },
      },
    ]);
  };

  return (
    <Page>
      <View style={styles.detailTop}><View style={styles.detailIcon}><Wrench size={24} color={colors.primary} /></View><View style={{ flex: 1, gap: 4 }}><Heading style={styles.detailTitle}>{gig.title}</Heading><Text style={styles.metaText}>{gig.customer} · {gig.area}</Text></View></View>
      <Card style={styles.payoutCard}><Text style={styles.payoutLabel}>{t('gig.fixedPayout')}</Text><Text style={styles.payoutAmount}>₹{gig.payout}</Text><Text style={styles.metaText}>{t('gig.noHourlyRate')}</Text></Card>
      <SectionTitle title={t('gig.taskDetails')} />
      <Card style={{ gap: 12 }}><BodyText>{gig.description}</BodyText><View style={styles.metaRow}><View style={styles.locationRow}><MapPin size={15} color={colors.primary} /><Text style={styles.metaText}>{gig.address || gig.area}{gig.distanceKm ? ` · ${gig.distanceKm.toFixed(1)} km` : ''}</Text></View><View style={styles.locationRow}><Clock3 size={15} color={colors.primary} /><Text style={styles.metaText}>{t('gig.timeEstimate', { minutes: gig.etaMinutes })}</Text></View></View><BodyText>{t(`gig.category.${gig.category}`)}</BodyText>{gig.status !== 'open' ? <BodyText>{gig.paymentStatus === 'paid' ? t('customer.paymentPaid') : t('gig.paymentRequiredBeforeStart')}</BodyText> : null}</Card>
      <SectionTitle title={t('gig.customerLocation')} />
      <Pressable onPress={() => navigation.navigate('GigMap', { gigId: gig.id })} style={styles.mapPreview}><Text style={styles.mapPreviewLabel}>{t('gig.openMapToNavigate')}</Text></Pressable>
      <View style={styles.detailBottom}>
      {gig.status === 'open' && role === 'worker' && gig.customerUid !== firebaseUid && gig.employerUserId !== authUid ? <PrimaryButton title={accepting ? t('gig.acceptanceProcessing') : t('gig.acceptFor', { payout: gig.payout })} busy={accepting} disabled={accepting} onPress={() => Alert.alert(t('gig.acceptTitle'), t('gig.acceptPrompt', { payout: gig.payout }), [
          { text: t('common.cancel'), style: 'cancel' },
          { text: t('gig.confirmAccept', { payout: gig.payout }), onPress: () => { void acceptTask(gig.id); } },
        ])} /> : gig.status === 'accepted' || gig.status === 'in_progress' ? <PrimaryButton title={t('gig.trackWorker')} onPress={() => navigation.navigate('GigMap', { gigId: gig.id })} /> : gig.status === 'completion_pending' ? <Badge label={t('gig.completionSubmitted')} /> : gig.status === 'completed' ? <Badge label={t('gig.completed')} /> : role === 'worker' && (gig.customerUid === firebaseUid || gig.employerUserId === authUid) ? <Badge label={t('gig.yourTask')} /> : null}
        {gig.status === 'in_progress' && role === 'worker' ? <Pressable onPress={() => { void markComplete(gig.id); }} style={styles.completeButton}><Text style={styles.completeText}>{t('gig.markComplete')}</Text></Pressable> : null}
        {gig.status === 'completed' && reviewTargetId && reviewTargetId !== authUid ? (
          <Pressable onPress={() => { void handleRate(); }} style={styles.completeButton}><Text style={styles.completeText}>Leave 5★ Review</Text></Pressable>
        ) : null}
        <Pressable onPress={handleReport} style={styles.logoutButton}><Text style={styles.metaText}>{t('common.reportJob')}</Text></Pressable>
      </View>
    </Page>
  );
}

export function JobDetailsScreen({ route }: JobDetailsProps) {
  const { t } = useTranslation();
  const { jobs, applications, savedIds, toggleSaved, applyToJobListing, withdrawJobApplication, submitReport } = useAppState();
  const job = jobs.find((j) => j.id === route.params.jobId);
  if (!job) return <Page><EmptyState title="Job not found" detail="This job may have been closed." /></Page>;

  const existingApp = applications.find((a) => a.jobId === job.id);
  const saved = savedIds.includes(job.id);

  return (
    <Page>
      <View style={styles.detailTop}>
        <View style={styles.detailIcon}><BriefcaseBusiness size={24} color={colors.primary} /></View>
        <View style={{ flex: 1, gap: 4 }}>
          <Heading style={styles.detailTitle}>{job.title}</Heading>
          <Text style={styles.metaText}>{job.companyName} · {job.locationName}</Text>
        </View>
      </View>
      <Card style={styles.payoutCard}>
        <Text style={styles.payoutLabel}>Compensation</Text>
        <Text style={[styles.payoutAmount, { fontSize: 24 }]}>{job.salaryText}</Text>
        <Text style={styles.metaText}>{job.jobType} · {job.workMode} · {job.vacancies} opening(s)</Text>
      </Card>
      <SectionTitle title="Job details" />
      <Card style={{ gap: 10 }}>
        <BodyText>{job.description}</BodyText>
        <View style={styles.jobTagRow}>
          <Badge label={job.categoryName} />
          {job.skillNames.map((s) => <Badge key={s} label={s} tone="amber" />)}
        </View>
      </Card>
      <View style={styles.detailBottom}>
        {existingApp ? (
          <>
            <Badge label={`Application status: ${existingApp.status}`} />
            {['applied', 'shortlisted'].includes(existingApp.status) ? (
              <Pressable
                onPress={() => {
                  void withdrawJobApplication(existingApp._id).catch((err) =>
                    Alert.alert(t('common.error'), err instanceof Error ? err.message : undefined),
                  );
                }}
                style={styles.logoutButton}
              >
                <Text style={styles.logoutText}>Withdraw application</Text>
              </Pressable>
            ) : null}
          </>
        ) : (
          <PrimaryButton
            title="Apply for this job"
            onPress={() => {
              void applyToJobListing(job.id)
                .then(() => Alert.alert('Applied', 'Your application is saved in Firestore.'))
                .catch((err) => Alert.alert(t('common.error'), err instanceof Error ? err.message : undefined));
            }}
          />
        )}
        <Pressable
          onPress={() => { void toggleSaved(job.id); }}
          style={styles.completeButton}
        >
          <Text style={[styles.completeText, { textAlign: 'center' }]}>{saved ? 'Remove from saved' : 'Save job'}</Text>
        </Pressable>
        <Pressable
          onPress={() => {
            void submitReport({ reportedJobId: job.id, reportedUserId: job.employerUserId, reason: 'Flagged job listing' })
              .then(() => Alert.alert('Reported', 'Report logged in Firestore.'))
              .catch((err) => Alert.alert(t('common.error'), err instanceof Error ? err.message : undefined));
          }}
          style={styles.logoutButton}
        >
          <Text style={styles.metaText}>{t('common.reportJob')}</Text>
        </Pressable>
      </View>
    </Page>
  );
}

const styles = StyleSheet.create({
  tabBar: { height: 70, paddingTop: 8, paddingBottom: 10, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface, elevation: 0, shadowOpacity: 0 },
  tabLabel: { fontSize: 12, fontWeight: '700', marginTop: 2 },
  homePage: { gap: 14 },
  feedContent: { paddingHorizontal: 18, paddingTop: 14, paddingBottom: 36, gap: 16 },
  topHeader: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  eyebrow: { color: colors.secondary, fontSize: 12 },
  homeGreeting: { fontSize: 22, marginTop: 2 },
  locationRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  locationText: { color: colors.secondary, fontSize: 12 },
  metaText: { color: colors.secondary, fontSize: 12, lineHeight: 16 },
  headerIcon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  searchBar: { minHeight: 52, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center', gap: 9 },
  searchInput: { flex: 1, minHeight: 44, color: colors.ink, fontSize: 13, paddingVertical: 0 },
  safetyBanner: { backgroundColor: colors.accent, padding: 10, flexDirection: 'row', alignItems: 'center', gap: 8 },
  safetyIcon: { width: 18, height: 18, backgroundColor: colors.primary, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  safetyCheck: { color: '#fff', fontSize: 12, fontWeight: '800' },
  safetyText: { color: colors.primaryDark, fontSize: 12, flex: 1, fontWeight: '600' },
  skillRow: { flexDirection: 'row', gap: 8 },
  skillChip: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  skillChipActive: { backgroundColor: colors.accent, borderColor: colors.primary },
  skillEmoji: { fontSize: 13 },
  skillLabel: { color: colors.secondary, fontSize: 12, fontWeight: '600' },
  skillLabelActive: { color: colors.primaryDark },
  recommendHeading: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  recommendSub: { color: colors.secondary, fontSize: 12, marginTop: 3 },
  aiPill: { flexDirection: 'row', gap: 4, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 10, backgroundColor: colors.accent },
  aiPillText: { color: colors.primaryDark, fontSize: 12, fontWeight: '800' },
  activeGigBanner: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  activeGigIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  activeGigTitle: { color: colors.ink, fontSize: 13, fontWeight: '700' },
  jobCard: { gap: 8 },
  jobHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  jobSalary: { color: colors.primaryDark, fontSize: 14, fontWeight: '800' },
  jobTagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chevron: { color: colors.secondary, fontSize: 23 },
  myGigCard: { gap: 10 },
  myGigActions: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  completeButton: { minHeight: 44, justifyContent: 'center', paddingVertical: 10, paddingHorizontal: 14, borderRadius: 999, backgroundColor: colors.accent },
  completeText: { color: colors.primaryDark, fontWeight: '700', fontSize: 12 },
  profileCard: { flexDirection: 'row', alignItems: 'center', gap: 13 },
  profileAvatar: { width: 60, height: 60, borderRadius: 30, borderWidth: 1, borderColor: '#D5EDE1', backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  profileInitial: { color: colors.primaryDark, fontSize: 24, fontWeight: '800' },
  profileName: { color: colors.ink, fontSize: 17, fontWeight: '700' },
  skillGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  skillOption: { flexDirection: 'row', gap: 5, alignItems: 'center', minHeight: 44, paddingHorizontal: 13, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: colors.border },
  settingTitle: { color: colors.ink, fontSize: 13, fontWeight: '700' },
  languageButtons: { flexDirection: 'row', gap: 8 },
  languageChip: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999, backgroundColor: colors.muted, borderWidth: 1, borderColor: colors.border },
  languageChipActive: { backgroundColor: colors.accent, borderWidth: 1, borderColor: colors.primary },
  languageChipText: { color: colors.secondary, fontSize: 12, fontWeight: '600' },
  languageChipTextActive: { color: colors.primaryDark },
  logoutButton: { alignItems: 'center', justifyContent: 'center', minHeight: 48, padding: 12, borderRadius: 16 },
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
