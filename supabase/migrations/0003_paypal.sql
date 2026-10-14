-- PayPal is a third billing provider. Run this after 0001 and 0002.
-- It only widens the provider check. Plans, caps, and tokens stay as they are.

alter table public.subscriptions drop constraint subscriptions_provider_check;

alter table public.subscriptions
  add constraint subscriptions_provider_check
  check (provider in ('none', 'stripe', 'razorpay', 'paypal'));
