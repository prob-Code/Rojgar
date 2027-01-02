import React from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleProp, StyleSheet, Text, TextInput, TextInputProps, View, ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MapPin } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import { colors, spacing } from '../theme';
import { useAppState } from '../state/AppContext';

export function Page({ children, contentStyle, refreshing, onRefresh }: { children: React.ReactNode; contentStyle?: StyleProp<ViewStyle>; refreshing?: boolean; onRefresh?: () => void }) {
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.page, contentStyle]}
        refreshControl={onRefresh ? <RefreshControl refreshing={Boolean(refreshing)} onRefresh={onRefresh} tintColor={colors.primary} colors={[colors.primary]} /> : undefined}
      >
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

// Lightweight shimmer-free skeleton placeholders shown while the first
// feed load is in flight, instead of a blank screen or spinner.
export function SkeletonCards({ count = 3 }: { count?: number }) {
  return (
    <View style={{ gap: spacing.lg }} accessibilityLabel="Loading">
      {Array.from({ length: count }).map((_, index) => (
        <View key={index} style={styles.skeletonCard}>
          <View style={[styles.skeletonBar, { width: '55%' }]} />
          <View style={[styles.skeletonBar, { width: '85%' }]} />
          <View style={[styles.skeletonBar, { width: '40%' }]} />
        </View>
      ))}
    </View>
  );
}

export function StatusBanner({ message, tone = 'info' }: { message: string; tone?: 'info' | 'success' | 'error' }) {
  return (
    <View style={[styles.statusBanner, tone === 'success' && styles.statusBannerSuccess, tone === 'error' && styles.statusBannerError]}>
      <Text style={styles.statusBannerText}>{message}</Text>
    </View>
  );
}

export function Heading({ children, style }: { children: React.ReactNode; style?: object }) {
  return <Text style={[styles.heading, style]}>{children}</Text>;
}

export function BodyText({ children, style }: { children: React.ReactNode; style?: object }) {
  return <Text style={[styles.body, style]}>{children}</Text>;
}

export function Label({ children, style }: { children: React.ReactNode; style?: object }) {
  return <Text style={[styles.label, style]}>{children}</Text>;
}

export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function PrimaryButton({ title, onPress, disabled, busy, compact }: { title: string; onPress: () => void; disabled?: boolean; busy?: boolean; compact?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled || busy} style={({ pressed }) => [styles.primaryButton, compact && styles.compactButton, (pressed || disabled) && styles.buttonMuted]}>
      {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryButtonText}>{title}</Text>}
    </Pressable>
  );
}

export function SecondaryButton({ title, onPress, compact }: { title: string; onPress: () => void; compact?: boolean }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.secondaryButton, compact && styles.compactSecondary, pressed && { opacity: 0.75 }]}>
      <Text style={styles.secondaryButtonText}>{title}</Text>
    </Pressable>
  );
}

export function Input({ label, ...props }: TextInputProps & { label?: string }) {
  return (
    <View style={{ gap: 7 }}>
      {label ? <Label>{label}</Label> : null}
      <TextInput
        placeholderTextColor={colors.mutedText}
        style={styles.input}
        {...props}
      />
    </View>
  );
}

export function LanguagePicker() {
  const { language, setLanguage } = useAppState();
  const { t } = useTranslation();
  return (
    <View style={styles.languagePicker}>
      <Text style={styles.languageTitle}>{t('welcome.language')}</Text>
      {(['en', 'hi', 'mr'] as const).map((code) => (
        <Pressable key={code} onPress={() => setLanguage(code)} style={[styles.languageOption, language === code && styles.languageSelected]}>
          <Text style={[styles.languageOptionText, language === code && styles.languageSelectedText]}>{code === 'en' ? 'EN' : code === 'hi' ? 'हि' : 'म'}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function SectionTitle({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  return (
    <View style={styles.sectionTitle}>
      <Text style={styles.sectionTitleText}>{title}</Text>
      {action && onAction ? <Pressable onPress={onAction}><Text style={styles.linkText}>{action}</Text></Pressable> : null}
    </View>
  );
}

export function Badge({ label, tone = 'green' }: { label: string; tone?: 'green' | 'amber' | 'neutral' }) {
  return <View style={[styles.badge, tone === 'amber' && styles.badgeAmber, tone === 'neutral' && styles.badgeNeutral]}><Text style={[styles.badgeText, tone === 'amber' && styles.badgeAmberText, tone === 'neutral' && styles.badgeNeutralText]}>{label}</Text></View>;
}

export function EmptyState({ title, detail }: { title: string; detail: string }) {
  return (
    <Card style={styles.emptyState}>
      <View style={styles.emptyIcon}><MapPin size={23} color={colors.primary} /></View>
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyDetail}>{detail}</Text>
    </Card>
  );
}

export function Toast({ message }: { message: string }) {
  return <View style={styles.toast}><Text style={styles.toastText}>{message}</Text></View>;
}

/** Minimal implementations for EmployerScreens.tsx compatibility */

export function AppHeader({ title, subtitle, showBack = true, backColor = 'primary', rightActions = [], showNotifications = true, showProfile = false }: { title: string; subtitle?: string; showBack?: boolean; backColor?: 'primary' | 'secondary' | 'default'; rightActions?: React.ReactNode[]; showNotifications?: boolean; showProfile?: boolean }) {
  return (
    <View>
      {showBack && <Text>‹</Text>}
      {title && <Text>{title}</Text>}
      {subtitle && <Text>{subtitle}</Text>}
      {rightActions && <Text>Right Actions</Text>}
      {showNotifications && <Text>Notifications</Text>}
      {showProfile && <Text>Profile</Text>}
    </View>
  );
}

export function StatusBadge({ text, variant }: { text: string; variant?: string }) {
  return <Text style={{ color: colors.primaryText }}>{text}</Text>;
}

export function SearchBar({ children }: { children: React.ReactNode }) {
  return <View>{children}</View>;
}

export function Divider({}: {} = {}) {
  return <View style={{ height: 1, width: '100%', backgroundColor: colors.borderLight }} />;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  page: { padding: 16, paddingBottom: 32, gap: 14 },
  heading: { color: colors.ink, fontSize: 26, lineHeight: 32, fontWeight: '800', letterSpacing: -0.5 },
  body: { color: colors.secondaryText, fontSize: 14, lineHeight: 21 },
  label: { color: colors.ink, fontSize: 13, fontWeight: '700' },
  card: { backgroundColor: colors.surface, borderRadius: 20, borderWidth: 1, borderColor: colors.border, padding: 16, shadowColor: '#14181D', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.04, shadowRadius: 8, elevation: 1 },
  primaryButton: { backgroundColor: colors.primary, borderRadius: 14, minHeight: 52, paddingHorizontal: 20, alignItems: 'center', justifyContent: 'center' },
  primaryButtonText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  compactButton: { minHeight: 40, borderRadius: 999, paddingHorizontal: 16 },
  buttonMuted: { opacity: 0.55 },
  secondaryButton: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, borderRadius: 14, minHeight: 52, paddingHorizontal: 20, alignItems: 'center', justifyContent: 'center' },
  compactSecondary: { minHeight: 38, borderRadius: 10, paddingHorizontal: 14 },
  secondaryButtonText: { color: colors.primaryDark, fontSize: 14, fontWeight: '700' },
  input: { color: colors.ink, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 14, paddingHorizontal: 16, minHeight: 52, fontSize: 15 },
  languagePicker: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  languageTitle: { marginRight: 4, color: colors.secondary, fontSize: 12 },
  languageOption: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  languageSelected: { backgroundColor: colors.accent, borderColor: colors.primary },
  languageOptionText: { color: colors.secondary, fontSize: 13, fontWeight: '700' },
  languageSelectedText: { color: colors.primaryDark },
  sectionTitle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 1 },
  sectionTitleText: { color: colors.ink, fontSize: 17, fontWeight: '700' },
  linkText: { color: colors.primary, fontSize: 13, fontWeight: '700' },
  badge: { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5, backgroundColor: colors.accent },
  badgeText: { color: colors.primaryDark, fontSize: 11, fontWeight: '700' },
  badgeAmber: { backgroundColor: '#FFF5E7' },
  badgeAmberText: { color: '#A86708' },
  badgeNeutral: { backgroundColor: colors.muted },
  badgeNeutralText: { color: colors.secondaryText },
  jobCard: { gap: 12 },
  jobTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  jobTitleBlock: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  jobIcon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accent },
  jobTitle: { color: colors.ink, fontSize: 15, fontWeight: '700' },
  employerLine: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 3 },
  employerName: { color: colors.secondary, fontSize: 12 },
  saveButton: { padding: 4 },
  jobMeta: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 5 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 4, flex: 1 },
  metaText: { color: colors.secondary, fontSize: 11 },
  jobBottom: { paddingTop: 11, borderTopWidth: 1, borderTopColor: colors.border, flexDirection: 'row', alignItems: 'center', gap: 10 },
  salary: { color: colors.ink, fontSize: 15, fontWeight: '700' },
  salaryFrequency: { color: colors.secondary, fontSize: 11, fontWeight: '500' },
  jobTags: { flexDirection: 'row', gap: 5, marginTop: 6, flexWrap: 'wrap' },
  emptyState: { alignItems: 'center', paddingVertical: 24, gap: 8 },
  emptyIcon: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { color: colors.ink, fontSize: 15, fontWeight: '700' },
  emptyDetail: { color: colors.secondary, fontSize: 13, textAlign: 'center', lineHeight: 20 },
  toast: { backgroundColor: colors.ink, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 12 },
  toastText: { color: '#fff', fontSize: 13, fontWeight: '600' },
  skeletonCard: { backgroundColor: colors.surface, borderRadius: 20, borderWidth: 1, borderColor: colors.border, padding: 16, gap: 10 },
  skeletonBar: { height: 14, borderRadius: 7, backgroundColor: colors.disabled },
  statusBanner: { borderRadius: 16, padding: 12, backgroundColor: colors.accent, borderWidth: 1, borderColor: colors.border },
  statusBannerSuccess: { backgroundColor: '#E7F6EE' },
  statusBannerError: { backgroundColor: '#FDECEC' },
  statusBannerText: { color: colors.ink, fontSize: 13, lineHeight: 18, fontWeight: '600' },
});
