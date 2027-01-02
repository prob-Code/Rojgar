import React, { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { BriefcaseBusiness, House, Check, ShieldCheck } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import { RootStackParamList } from '../../App';
import { BodyText, Card, Heading, Input, LanguagePicker, Page, PrimaryButton, SecondaryButton } from '../components/ui';
import { ApiError, loginAccount, registerAccount } from '../services/api';
import { ensureFirebaseEmailSession, FirebaseEmailPasswordMismatchError, FirebaseEmailRateLimitError } from '../services/firebaseAuth';
import { useAppState } from '../state/AppContext';
import { colors, spacing } from '../theme';

type WelcomeProps = NativeStackScreenProps<RootStackParamList, 'Welcome'>;
type RoleProps = NativeStackScreenProps<RootStackParamList, 'RoleSelection'>;
type LoginProps = NativeStackScreenProps<RootStackParamList, 'Login'>;

export function WelcomeScreen({ navigation }: WelcomeProps) {
  const { t } = useTranslation();
  return (
    <Page contentStyle={styles.welcomePage}>
      <View style={styles.welcomeTop}>
        <LanguagePicker />
        <Text style={styles.parentBrand}>QYTHERA</Text>
      </View>
      <View style={styles.heroMark}>
        <View style={styles.markCircle}><BriefcaseBusiness size={38} color="#fff" strokeWidth={1.7} /></View>
        <View style={styles.markCheck}><Check size={18} color="#fff" strokeWidth={3} /></View>
      </View>
      <View style={styles.welcomeCopy}>
        <Text style={styles.brandName}>{t('brand')}</Text>
        <Text style={styles.tagline}>{t('tagline')}</Text>
        <Heading style={styles.heroTitle}>{t('welcome.title')}</Heading>
        <BodyText style={styles.heroBody}>{t('welcome.body')}</BodyText>
      </View>
      <View style={styles.welcomeActions}>
        <PrimaryButton title={t('welcome.getStarted')} onPress={() => navigation.navigate('RoleSelection')} />
        <SecondaryButton title={t('welcome.login')} onPress={() => navigation.navigate('RoleSelection')} />
        <View style={styles.trustLine}><ShieldCheck size={15} color={colors.primary} /><Text style={styles.trustText}>{t('home.safety')}</Text></View>
      </View>
    </Page>
  );
}

export function RoleSelectionScreen({ navigation }: RoleProps) {
  const { t } = useTranslation();
  const { pendingRole, setPendingRole } = useAppState();
  const [selected, setSelected] = useState(pendingRole);
  const options = [
    { role: 'worker' as const, title: t('role.worker'), detail: t('role.workerDesc'), Icon: BriefcaseBusiness },
    { role: 'employer' as const, title: t('role.employer'), detail: t('role.employerDesc'), Icon: House },
  ];
  return (
    <Page>
      <Pressable onPress={() => navigation.goBack()} style={styles.backRow}><Text style={styles.backText}>‹  {t('common.back')}</Text></Pressable>
      <View style={{ gap: 8, marginTop: 16 }}>
        <Heading>{t('role.title')}</Heading>
        <BodyText>{t('tagline')}</BodyText>
      </View>
      <View style={{ gap: 12, marginTop: 16 }}>
        {options.map(({ role, title, detail, Icon }) => (
          <Pressable key={role} onPress={() => { setSelected(role); setPendingRole(role); }} accessibilityRole="button">
            <Card style={[styles.roleCard, selected === role && styles.roleSelected]}>
              <View style={styles.roleIcon}><Icon size={22} color={selected === role ? colors.primary : colors.secondary} /></View>
              <View style={{ flex: 1, gap: 5 }}>
                <Text style={styles.roleTitle}>{title}</Text>
                <Text style={styles.roleDetail}>{detail}</Text>
              </View>
              <View style={[styles.radio, selected === role && styles.radioSelected]}>{selected === role ? <Check size={14} color="#fff" /> : null}</View>
            </Card>
          </Pressable>
        ))}
      </View>
      <View style={{ marginTop: 'auto', gap: 12 }}>
        <PrimaryButton title={t('common.continue')} onPress={() => {
          if (!selected) {
            Alert.alert(t('role.title'), t('role.workerDesc'));
            return;
          }
          navigation.navigate('Login');
        }} />
      </View>
    </Page>
  );
}

export function LoginScreen({ navigation }: LoginProps) {
  const { t } = useTranslation();
  const { pendingRole, language, completeAuthSession } = useAppState();
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [creatingAccount, setCreatingAccount] = useState(false);

  const submit = async () => {
    setError('');
    if (!email.trim() || !password) {
      setError(t('auth.fieldsRequired'));
      return;
    }
    if (creatingAccount && !fullName.trim()) {
      setError('Please enter your full name.');
      return;
    }
    if (creatingAccount && password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }

    const activeRole = pendingRole ?? 'worker';
    setBusy(true);
    try {
      const result = creatingAccount
        ? await registerAccount({
            fullName: fullName.trim(),
            email: email.trim(),
            password,
            ...(phone.trim() ? { phone: phone.trim() } : {}),
            role: activeRole,
            preferredLanguage: language,
          })
        : await loginAccount({
            email: email.trim(),
            password,
          });
      try {
        await ensureFirebaseEmailSession(email, password);
      } catch (firebaseError) {
        if (firebaseError instanceof FirebaseEmailRateLimitError) {
          Alert.alert(t('auth.signInTitle'), firebaseError.message);
          return;
        } else if (firebaseError instanceof FirebaseEmailPasswordMismatchError) {
          setError(firebaseError.message);
          return;
        } else {
          throw firebaseError;
        }
      }
      await completeAuthSession(result.user, result.token, activeRole);
    } catch (authError) {
      console.warn('Authentication error:', authError);
      if (authError instanceof ApiError) {
        setError(authError.message);
      } else if (authError instanceof Error) {
        setError(authError.message);
      } else {
        setError(t('auth.networkError'));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page>
      <Pressable onPress={() => navigation.goBack()} style={styles.backRow}><Text style={styles.backText}>‹  {t('common.back')}</Text></Pressable>
      <View style={styles.authMark}><BriefcaseBusiness size={22} color={colors.primary} /></View>
      <Heading>{t(creatingAccount ? 'auth.createAccountTitle' : 'auth.signInTitle')}</Heading>
      <BodyText>{t('auth.emailBody')}</BodyText>
      {creatingAccount ? (
        <>
          <Input
            label="Full name"
            value={fullName}
            onChangeText={(text: string) => { setFullName(text); setError(''); }}
            autoCapitalize="words"
            placeholder="Your full name"
          />
          <Input
            label="Phone (optional)"
            value={phone}
            onChangeText={(text: string) => { setPhone(text); setError(''); }}
            keyboardType="phone-pad"
            placeholder="+91 98XXXXXXXX"
          />
        </>
      ) : null}
      <Input
        label={t('auth.email')}
        value={email}
        onChangeText={(text: string) => { setEmail(text); setError(''); }}
        keyboardType="email-address"
        autoCapitalize="none"
        autoComplete="email"
        textContentType="emailAddress"
        placeholder="name@example.com"
      />
      <Input
        label={t('auth.password')}
        value={password}
        onChangeText={(text: string) => { setPassword(text); setError(''); }}
        secureTextEntry
        autoCapitalize="none"
        autoComplete={creatingAccount ? 'new-password' : 'current-password'}
        textContentType={creatingAccount ? 'newPassword' : 'password'}
        placeholder={t('auth.password')}
      />
      {error ? <Text style={styles.errorText}>{error}</Text> : null}
      <PrimaryButton
        title={busy ? t('common.loading') : t(creatingAccount ? 'auth.createAccount' : 'auth.signIn')}
        disabled={busy}
        onPress={submit}
      />
      <Pressable
        disabled={busy}
        onPress={() => { setCreatingAccount((current) => !current); setError(''); }}
        style={styles.authToggle}
      >
        <Text style={styles.linkText}>{t(creatingAccount ? 'auth.haveAccount' : 'auth.needAccount')}</Text>
      </Pressable>
      <BodyText style={styles.terms}>{t('auth.terms')}</BodyText>
    </Page>
  );
}

const styles = StyleSheet.create({
  welcomePage: { flexGrow: 1, paddingTop: spacing.sm, paddingBottom: spacing.xl, justifyContent: 'space-between' },
  welcomeTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  parentBrand: { color: colors.secondaryText, fontSize: 12, fontWeight: '800', letterSpacing: 2 },
  heroMark: { width: 112, height: 112, alignSelf: 'center', marginTop: 24, marginBottom: 8, alignItems: 'center', justifyContent: 'center' },
  markCircle: { width: 92, height: 92, borderRadius: 32, shadowColor: colors.primary, shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.25, shadowRadius: 18, elevation: 5, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', transform: [{ rotate: '-5deg' }] },
  markCheck: { position: 'absolute', right: 3, bottom: 4, width: 30, height: 30, borderRadius: 15, backgroundColor: colors.primaryDark, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: colors.background },
  welcomeCopy: { gap: 13, alignItems: 'center', paddingHorizontal: 10 },
  brandName: { color: colors.ink, fontSize: 30, fontWeight: '800', letterSpacing: -0.8 },
  tagline: { color: colors.primaryDark, fontSize: 12, fontWeight: '600', textAlign: 'center' },
  heroTitle: { textAlign: 'center', fontSize: 26, marginTop: 15 },
  heroBody: { textAlign: 'center', maxWidth: 310 },
  welcomeActions: { gap: 12, marginTop: 30 },
  trustLine: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6, paddingTop: 6 },
  trustText: { color: colors.secondaryText, fontSize: 12 },
  backRow: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  backText: { color: colors.primaryDark, fontSize: 14, fontWeight: '600' },
  roleCard: { flexDirection: 'row', alignItems: 'center', gap: 13, padding: 17, minHeight: 116 },
  roleSelected: { borderColor: colors.primary, borderWidth: 1.5, backgroundColor: '#F3FBF7' },
  roleIcon: { width: 50, height: 50, borderRadius: 25, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  roleTitle: { color: colors.ink, fontSize: 15, fontWeight: '700' },
  roleDetail: { color: colors.secondaryText, fontSize: 12, lineHeight: 18 },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  radioSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  authMark: { width: 54, height: 54, borderRadius: 18, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', marginTop: 16 },
  googleButton: { minHeight: 54, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: '#fff', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, marginTop: 8 },
  googleButtonDisabled: { opacity: 0.6 },
  googleMark: { color: '#4285F4', fontSize: 18, fontWeight: '800' },
  googleButtonText: { color: colors.ink, fontSize: 14, fontWeight: '700' },
  authDivider: { flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 2 },
  dividerLine: { flex: 1, height: 1, backgroundColor: colors.border },
  dividerText: { color: colors.secondaryText, fontSize: 12 },
  terms: { textAlign: 'center', fontSize: 12, marginTop: 10 },
  authToggle: { alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingVertical: 6, paddingHorizontal: 12 },
  errorText: { color: colors.error, fontSize: 12 },
  linkText: { color: colors.primary, fontSize: 13, fontWeight: '700' },
});
