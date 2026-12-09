import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { AppProvider, useAppState } from './src/state/AppContext';
import { initializeI18n } from './src/i18n';
import { colors } from './src/theme';
import { WelcomeScreen, RoleSelectionScreen, LoginScreen, OtpScreen } from './src/screens/Onboarding';
import { GigDetailsScreen, WorkerTabs } from './src/screens/WorkerScreens';
import { EmployerTabs, PostGigScreen } from './src/screens/EmployerScreens';
import { AssistantScreen } from './src/screens/AssistantScreen';
import { GigMapScreen } from './src/screens/GigMapScreen';

initializeI18n();

export type RootStackParamList = {
  Welcome: undefined;
  RoleSelection: undefined;
  Login: undefined;
  VerifyOtp: { phone: string };
  WorkerTabs: undefined;
  EmployerTabs: undefined;
  GigDetails: { gigId: string };
  GigMap: { gigId?: string };
  PostGig: undefined;
  Assistant: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();

function AppNavigator() {
  const { isReady, role } = useAppState();
  const { t } = useTranslation();

  if (!isReady) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  return (
    <NavigationContainer>
      <StatusBar style="dark" />
      <Stack.Navigator
        key={role ?? 'onboarding'}
        initialRouteName={role === 'worker' ? 'WorkerTabs' : role === 'employer' ? 'EmployerTabs' : 'Welcome'}
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
          animation: 'slide_from_right',
        }}
      >
        {role ? (
          <>
            <Stack.Screen name="WorkerTabs" component={WorkerTabs} />
            <Stack.Screen name="EmployerTabs" component={EmployerTabs} />
            <Stack.Screen name="GigDetails" component={GigDetailsScreen} options={{ headerShown: true, title: t('gig.taskDetails'), headerTintColor: colors.ink, headerStyle: { backgroundColor: colors.surface } }} />
            <Stack.Screen name="GigMap" component={GigMapScreen} options={{ headerShown: true, title: t('gig.liveMap'), headerTintColor: colors.ink, headerStyle: { backgroundColor: colors.surface } }} />
            <Stack.Screen name="PostGig" component={PostGigScreen} options={{ headerShown: true, title: t('customer.postTask'), headerTintColor: colors.ink, headerStyle: { backgroundColor: colors.surface } }} />
            <Stack.Screen name="Assistant" component={AssistantScreen} options={{ headerShown: true, title: t('assistant.title'), headerTintColor: colors.ink, headerStyle: { backgroundColor: colors.surface } }} />
          </>
        ) : (
          <>
            <Stack.Screen name="Welcome" component={WelcomeScreen} />
            <Stack.Screen name="RoleSelection" component={RoleSelectionScreen} />
            <Stack.Screen name="Login" component={LoginScreen} />
            <Stack.Screen name="VerifyOtp" component={OtpScreen} />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}

export default function App() {
  return (
    <AppProvider>
      <AppNavigator />
    </AppProvider>
  );
}
