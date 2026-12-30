const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const test = require('node:test');
const { isRazorpayKeyId, paymentSignatureValid, webhookSignatureValid } = require('../paymentApi');

test('Node payment API accepts both Razorpay test and live key IDs', () => {
  assert.equal(isRazorpayKeyId('rzp_test_publicKey123'), true);
  assert.equal(isRazorpayKeyId('rzp_live_publicKey123'), true);
  assert.equal(isRazorpayKeyId('rzp_other_publicKey123'), false);
  assert.equal(isRazorpayKeyId('rzp_live_'), false);
});

test('Node payment API verifies Razorpay checkout signatures', () => {
  const orderId = 'order_test123';
  const paymentId = 'pay_test456';
  const secret = 'unit-test-secret';
  const signature = createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
  assert.equal(paymentSignatureValid(orderId, paymentId, signature, secret), true);
  assert.equal(paymentSignatureValid(orderId, paymentId, `${signature.slice(0, -1)}0`, secret), false);
});

test('Node payment API verifies webhook signatures against the exact raw body', () => {
  const rawBody = Buffer.from('{"event":"payment.captured"}');
  const secret = 'webhook-unit-test-secret';
  const signature = createHmac('sha256', secret).update(rawBody).digest('hex');
  assert.equal(webhookSignatureValid(rawBody, signature, secret), true);
  assert.equal(webhookSignatureValid(Buffer.from(`${rawBody} `), signature, secret), false);
  assert.equal(webhookSignatureValid(rawBody, signature, ''), false);
});
