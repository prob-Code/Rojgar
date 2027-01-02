import React, { useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleProp, StyleSheet, Text, TextInput, TextInputProps, View, ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CheckCircle2, Info, MapPin, TriangleAlert } from 'lucide-react-native';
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
          <View style={styles.skeletonRow}>
            <View style={styles.skeletonAvatar} />
            <View style={{ flex: 1, gap: 8 }}>
              <View style={[styles.skeletonBar, { width: '62%' }]} />
              <View style={[styles.skeletonBar, styles.skeletonBarSoft, { width: '38%' }]} />
            </View>
          </View>
          <View style={[styles.skeletonBar, styles.skeletonBarSoft, { width: '88%' }]} />
          <View style={styles.skeletonRow}>
            <View style={[styles.skeletonBar, { width: '30%' }]} />
            <View style={styles.skeletonPill} />
          </View>
        </View>
      ))}
    </View>
  );
}

export function StatusBanner({ message, tone = 'info' }: { message: string; tone?: 'info' | 'success' | 'error' }) {
  const Icon = tone === 'success' ? CheckCircle2 : tone === 'error' ? TriangleAlert : Info;
  const iconColor = tone === 'success' ? colors.success : tone === 'error' ? colors.error : colors.primaryDark;
  return (
    <View style={[styles.statusBanner, tone === 'success' && styles.statusBannerSuccess, tone === 'error' && styles.statusBannerError]} accessibilityRole="alert">
      <Icon size={18} color={iconColor} />
      <Text style={styles.statusBannerText}>{message}</Text>
    </View>
  );
}

export function Avatar({ name, size = 44 }: { name?: string | null; size?: number }) {
  const initials = (name ?? '?').trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || '?';
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2 }]}>
      <Text style={[styles.avatarText, { fontSize: Math.max(13, size * 0.36) }]}>{initials}</Text>
    </View>
  );
}

export function Chip({ label, active, onPress }: { label: string; active?: boolean; onPress?: () => void }) {
  const content = <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>;
  if (!onPress) return <View style={[styles.chip, active && styles.chipActive]}>{content}</View>;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: Boolean(active) }} style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && styles.pressedSurface]}>
      {content}
    </Pressable>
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
    <Pressable onPress={onPress} disabled={disabled || busy} style={({ pressed }) => [styles.primaryButton, compact && styles.compactButton, pressed && !disabled && !busy && styles.primaryPressed, (disabled || busy) && styles.buttonMuted]} accessibilityRole="button" accessibilityState={{ disabled: Boolean(disabled || busy), busy: Boolean(busy) }}>
      {busy ? <ActivityIndicator color="#fff" size="small" /> : <Text style={[styles.primaryButtonText, compact && styles.compactButtonText]} numberOfLines={1}>{title}</Text>}
    </Pressable>
  );
}

export function SecondaryButton({ title, onPress, compact }: { title: string; onPress: () => void; compact?: boolean }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.secondaryButton, compact && styles.compactSecondary, pressed && styles.pressedSurface]} accessibilityRole="button">
      <Text style={styles.secondaryButtonText}>{title}</Text>
    </Pressable>
  );
}

export function Input({ label, onFocus, onBlur, style, ...props }: TextInputProps & { label?: string }) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: 7 }}>
      {label ? <Label>{label}</Label> : null}
      <TextInput
        placeholderTextColor={colors.mutedText}
        selectionColor={colors.primary}
        style={[styles.input, focused && styles.inputFocused, style]}
        onFocus={(event) => { setFocused(true); onFocus?.(event); }}
        onBlur={(event) => { setFocused(false); onBlur?.(event); }}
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
        <Pressable key={code} onPress={() => setLanguage(code)} accessibilityRole="button" accessibilityState={{ selected: language === code }} style={({ pressed }) => [styles.languageOption, language === code && styles.languageSelected, pressed && styles.pressedSurface]}>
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
      {action && onAction ? <Pressable onPress={onAction} hitSlop={10} style={styles.sectionAction}><Text style={styles.linkText}>{action}</Text></Pressable> : null}
    </View>
  );
}

export function Badge({ label, tone = 'green' }: { label: string; tone?: 'green' | 'amber' | 'neutral' }) {
  return <View style={[styles.badge, tone === 'amber' && styles.badgeAmber, tone === 'neutral' && styles.badgeNeutral]}><View style={[styles.badgeDot, tone === 'amber' && styles.badgeDotAmber, tone === 'neutral' && styles.badgeDotNeutral]} /><Text style={[styles.badgeText, tone === 'amber' && styles.badgeAmberText, tone === 'neutral' && styles.badgeNeutralText]}>{label}</Text></View>;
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
  page: { paddingHorizontal: 18, paddingTop: 14, paddingBottom: 36, gap: 16 },
  heading: { color: colors.ink, fontSize: 27, lineHeight: 33, fontWeight: '800', letterSpacing: -0.6 },
  body: { color: colors.secondaryText, fontSize: 14, lineHeight: 21, letterSpacing: 0.1 },
  label: { color: colors.ink, fontSize: 13, fontWeight: '700', letterSpacing: 0.1 },
  card: { backgroundColor: colors.surface, borderRadius: 22, borderWidth: 1, borderColor: colors.border, padding: 17, shadowColor: '#14181D', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.045, shadowRadius: 10, elevation: 1 },
  primaryButton: { backgroundColor: colors.primary, borderRadius: 16, minHeight: 54, paddingHorizontal: 20, alignItems: 'center', justifyContent: 'center', shadowColor: colors.primary, shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.18, shadowRadius: 8, elevation: 2 },
  primaryButtonText: { color: '#fff', fontSize: 15, fontWeight: '800', letterSpacing: 0.2 },
  compactButton: { minHeight: 44, borderRadius: 999, paddingHorizontal: 18 },
  buttonMuted: { opacity: 0.5, shadowOpacity: 0, elevation: 0 },
  primaryPressed: { backgroundColor: colors.primaryDark, transform: [{ scale: 0.985 }] },
  pressedSurface: { backgroundColor: colors.pressed },
  compactButtonText: { fontSize: 13 },
  secondaryButton: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, borderRadius: 16, minHeight: 54, paddingHorizontal: 20, alignItems: 'center', justifyContent: 'center' },
  compactSecondary: { minHeight: 44, borderRadius: 999, paddingHorizontal: 16 },
  secondaryButtonText: { color: colors.primaryDark, fontSize: 14, fontWeight: '700' },
  input: { color: colors.ink, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 16, paddingHorizontal: 16, minHeight: 54, fontSize: 15 },
  inputFocused: { borderColor: colors.focusRing, borderWidth: 1.5, backgroundColor: '#FCFFFD' },
  languagePicker: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  languageTitle: { marginRight: 4, color: colors.secondary, fontSize: 12 },
  languageOption: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  languageSelected: { backgroundColor: colors.accent, borderColor: colors.primary },
  languageOptionText: { color: colors.secondary, fontSize: 13, fontWeight: '700' },
  languageSelectedText: { color: colors.primaryDark },
  sectionTitle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 1 },
  sectionTitleText: { color: colors.ink, fontSize: 18, fontWeight: '800', letterSpacing: -0.3 },
  sectionAction: { minHeight: 44, justifyContent: 'center', paddingLeft: 12 },
  linkText: { color: colors.primary, fontSize: 13, fontWeight: '700' },
  badge: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: colors.accent },
  badgeDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.success },
  badgeDotAmber: { backgroundColor: colors.warning },
  badgeDotNeutral: { backgroundColor: colors.mutedText },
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
  emptyState: { alignItems: 'center', paddingVertical: 30, paddingHorizontal: 22, gap: 9 },
  emptyIcon: { width: 64, height: 64, borderRadius: 32, borderWidth: 1, borderColor: '#D5EDE1', backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { color: colors.ink, fontSize: 16, fontWeight: '800', textAlign: 'center' },
  emptyDetail: { color: colors.secondary, fontSize: 13, textAlign: 'center', lineHeight: 20, maxWidth: 300 },
  toast: { backgroundColor: colors.ink, paddingVertical: 13, paddingHorizontal: 16, borderRadius: 16, shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 10, elevation: 4 },
  toastText: { color: '#fff', fontSize: 13, fontWeight: '600' },
  skeletonCard: { backgroundColor: colors.surface, borderRadius: 22, borderWidth: 1, borderColor: colors.border, padding: 17, gap: 13 },
  skeletonRow: { flexDirection: 'row', alignItems: 'center', gap: 12, justifyContent: 'space-between' },
  skeletonAvatar: { width: 46, height: 46, borderRadius: 23, backgroundColor: colors.skeleton },
  skeletonPill: { width: 92, height: 34, borderRadius: 17, backgroundColor: colors.skeletonSoft },
  skeletonBar: { height: 13, borderRadius: 7, backgroundColor: colors.skeleton },
  skeletonBarSoft: { backgroundColor: colors.skeletonSoft },
  statusBanner: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, borderRadius: 16, padding: 13, backgroundColor: colors.accent, borderWidth: 1, borderColor: '#D5EDE1' },
  statusBannerSuccess: { backgroundColor: colors.successLight, borderColor: '#CDEBDC' },
  statusBannerError: { backgroundColor: colors.errorLight, borderColor: '#F6D2D0' },
  statusBannerText: { flex: 1, color: colors.ink, fontSize: 13, lineHeight: 19, fontWeight: '600' },
  avatar: { backgroundColor: colors.accent, borderWidth: 1, borderColor: '#D5EDE1', alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: colors.primaryDark, fontWeight: '800' },
  chip: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 999, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  chipActive: { backgroundColor: colors.accent, borderColor: colors.primary },
  chipText: { color: colors.secondaryText, fontSize: 13, fontWeight: '700' },
  chipTextActive: { color: colors.primaryDark },
});
