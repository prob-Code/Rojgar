const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const test = require('node:test');
const { verifyRazorpaySignature } = require('../lib/razorpaySecurity.js');

const keySecret = 'local-test-secret';
const orderId = 'order_example123';
const paymentId = 'pay_example456';

test('accepts a valid Razorpay order/payment signature', () => {
  const signature = createHmac('sha256', keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
  assert.equal(verifyRazorpaySignature(orderId, paymentId, signature, keySecret), true);
});

test('rejects altered and malformed Razorpay signatures', () => {
  const signature = createHmac('sha256', keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
  assert.equal(verifyRazorpaySignature(orderId, 'pay_other', signature, keySecret), false);
  assert.equal(verifyRazorpaySignature(orderId, paymentId, 'not-a-signature', keySecret), false);
});
