import React, { useEffect } from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { AppProvider, useAppState } from './src/state/AppContext';
import { initializeI18n } from './src/i18n';
import { colors } from './src/theme';
import { WelcomeScreen, RoleSelectionScreen, LoginScreen } from './src/screens/Onboarding';
import { GigDetailsScreen, JobDetailsScreen, WorkerTabs } from './src/screens/WorkerScreens';
import { EmployerTabs, PostGigScreen } from './src/screens/EmployerScreens';
import { AssistantScreen } from './src/screens/AssistantScreen';
import { GigMapScreen } from './src/screens/GigMapScreen';
import { warmUpApiServer } from './src/services/api';

initializeI18n();

export type RootStackParamList = {
  Welcome: undefined;
  RoleSelection: undefined;
  Login: undefined;
  WorkerTabs: undefined;
  EmployerTabs: undefined;
  GigDetails: { gigId: string };
  JobDetails: { jobId: string };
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
            <Stack.Screen name="JobDetails" component={JobDetailsScreen} options={{ headerShown: true, title: 'Job details', headerTintColor: colors.ink, headerStyle: { backgroundColor: colors.surface } }} />
            <Stack.Screen name="GigMap" component={GigMapScreen} options={{ headerShown: true, title: t('gig.liveMap'), headerTintColor: colors.ink, headerStyle: { backgroundColor: colors.surface } }} />
            <Stack.Screen name="PostGig" component={PostGigScreen} options={{ headerShown: true, title: t('customer.postTask'), headerTintColor: colors.ink, headerStyle: { backgroundColor: colors.surface } }} />
            <Stack.Screen name="Assistant" component={AssistantScreen} options={{ headerShown: true, title: t('assistant.title'), headerTintColor: colors.ink, headerStyle: { backgroundColor: colors.surface } }} />
          </>
        ) : (
          <>
            <Stack.Screen name="Welcome" component={WelcomeScreen} />
            <Stack.Screen name="RoleSelection" component={RoleSelectionScreen} />
            <Stack.Screen name="Login" component={LoginScreen} />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}

type ErrorBoundaryState = { hasError: boolean };

class AppErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: unknown) {
    console.warn('Recovered from render error:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: colors.background, gap: 12 }}>
          <Text style={{ color: colors.ink, fontSize: 18, fontWeight: '700', textAlign: 'center' }}>Something went wrong</Text>
          <Pressable
            onPress={() => this.setState({ hasError: false })}
            style={{ backgroundColor: colors.primary, borderRadius: 12, paddingHorizontal: 20, paddingVertical: 12 }}
          >
            <Text style={{ color: '#fff', fontSize: 14, fontWeight: '700' }}>Reload screen</Text>
          </Pressable>
        </View>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  useEffect(() => {
    // Non-blocking: wake a sleeping API server before the user needs it.
    void warmUpApiServer();
  }, []);
  return (
    <SafeAreaProvider>
      <AppErrorBoundary>
        <AppProvider>
          <AppNavigator />
        </AppProvider>
      </AppErrorBoundary>
    </SafeAreaProvider>
  );
}
