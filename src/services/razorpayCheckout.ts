import Constants from 'expo-constants';
import { NativeModules, Platform, TurboModuleRegistry } from 'react-native';
import { Gig } from '../locales/data/gigs';
import { createGigPaymentOrder, verifyGigPayment } from './gigPayments';

export type PayGigResult =
  | { outcome: 'paid'; message: string }
  | { outcome: 'cancelled' | 'error'; message: string };

import type { TFunction } from 'i18next';
type Translate = TFunction;
type Payer = { fullName?: string | null; email?: string | null; phone?: string | null } | null;

/** Shared Razorpay order -> checkout -> verify flow used by Requests and GigMap. */
export async function payForGigWithRazorpay(gig: Gig, currentUser: Payer, t: Translate): Promise<PayGigResult> {
  if (Platform.OS === 'web' || Constants.appOwnership === 'expo') {
    return { outcome: 'error', message: t('customer.paymentMobileOnly') };
  }
  const checkoutModule = NativeModules.RNRazorpayCheckout || TurboModuleRegistry.get('RNRazorpayCheckout');
  const eventModule = Platform.OS === 'ios'
    ? (NativeModules.RazorpayEventEmitter || TurboModuleRegistry.get('RazorpayEventEmitter'))
    : true;
  if (!checkoutModule || !eventModule) {
    return { outcome: 'error', message: t('customer.paymentBuildRequired') };
  }
  try {
    const order = await createGigPaymentOrder(gig.id);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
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
    return { outcome: 'paid', message: t('customer.paymentSucceeded') };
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
    const cancelled = errorCode === '0' || /cancel/i.test(details);
    console.error('Unable to complete gig payment', error);
    return {
      outcome: cancelled ? 'cancelled' : 'error',
      message: cancelled ? t('customer.paymentCancelled') : details || t('customer.paymentFailed'),
    };
  }
}
