# @reevit/react — 0.15.2 (2026-12-25)

- **Every wait is drawn as the screen that comes next.** Preparing the checkout shows the method list as shimmering rows, opening a provider shows its window, and card fields, bank details and the M-Pesa prompt load in their own shape. The spinners are gone.
- The amount is left out until it is known. It used to read 0.00 while the checkout was loading.
- After 8 seconds, a wait says that it is taking longer than usual, and names the provider when there is one.
- Buttons keep their label while they work, for example "Pay GHS 755.00", and screen readers are told what is happening.
- Approving on a phone shows a running bar where there is no countdown. Bank transfers use the same confirming screen as other payments.
- With reduced motion, the placeholders stay still.
- The default trigger button says "Pay" until the amount is known. It used to say "Pay GHS 0.00".

# @reevit/react — 0.15.1 (2026-12-25)

- **Confirming your payment** shows the coming receipt as shimmering lines in place of the spinner. After 8 seconds it names the provider it is waiting for, and after 45 seconds it says the buyer can close the checkout.
- A payment that clears a few seconds after the provider window closes is now usually picked up sooner. Checks follow a timetable that fits the server's limit on asking the provider, where every other check used to arrive too early to count.

# @reevit/react — 0.15.0 (2026-12-19)

- Separate purchases with identical shopper details now get independent checkout attempts.
- When calling `openHubtelPopup` with a payment ID, supply the expected `amount` in minor units. Currency defaults to GHS.
- Standalone `MPesaBridge` now requires `amount` in minor units. Currency defaults to KES.
- Confirmation checks the payment ID, amount and currency. Success is delivered once, and closing during confirmation leaves the payment pending verification.

# @reevit/react — 0.14.2

- **Flutterwave payments are now confirmed.** The Flutterwave window paid under the merchant's own reference, while Reevit checks and binds the payment by the reference it created it under (`pf_…`). The two never met, so a paid payment stayed "needs action" and `onSuccess` never fired. The window now pays under Reevit's reference.
- `onSuccess` still receives **your** reference in `reference`, not Reevit's.
- New export `flutterwaveTxRef(intent, fallback?)`, for anyone opening `FlutterwaveBridge` themselves: pass its result as `reference`.

# @reevit/react — 0.14.1

- **`returnUrl` (Flutterwave).** A new optional prop. When set, the Flutterwave window is opened with `redirect_url`, for methods that send the payer off the page to approve (Ghana mobile money). Flutterwave then navigates to that address when it is done, with `status`, `tx_ref` and `transaction_id` in the URL, and does **not** call `onSuccess`: Flutterwave uses a redirect in place of the callback when both are given. Confirm the payment on that page. Unset, nothing changes.

# @reevit/react — 0.14.0

## Bank transfer in Reevit's own screens

When a checkout session says a provider takes bank transfer **directly** (`method_options[].flow === 'direct'` for `bank_transfer`, in a market where the backend has switched it on), picking **Bank transfer** no longer opens a provider window. Reevit asks the server for a one-off account and shows it. Providers that say `hosted` keep today's handoff; an older backend sends no `method_options` and behaves exactly as 0.13.0. Cards stay in the provider's window, and nothing about the payer's bank or card is collected here: the shopper is asked for nothing at all.

- **The account.** Bank, account number, account name and amount, each with a real **Copy** button (it copies the plain digits and the plain amount, then reads **Copied**; where the clipboard is blocked it says **Press ⌘C**). The account-name row is simply absent when the provider returns none (Flutterwave in Ghana). A live countdown from the server's `expires_at`.
- **I've sent it.** A forced status read (`GET /v1/payments/{id}/status?check=1`, still single-flight on the server), never a shortcut to success. **Confirming your transfer** shows while it runs. If nothing has arrived: **We haven't seen it yet** with **Check again** and **Keep waiting**; the screen keeps watching in the background either way.
- **Expired.** When the clock runs out the attempt gets one last forced read (a transfer can land in the final seconds), then **These details have expired** with **Get new details**. A new account is a new charge. The server refuses it (`409 attempt_pending`) while the old account could still receive money; the screen keeps its place and shows the server's line. A transfer found just before the new request wins and no second account is opened.
- **Only `succeeded` is success**, as for mobile money. A transfer for the wrong amount is held for review by the server; the shopper just keeps seeing **Confirming**.
- **Receipt** reads `Bank transfer · <bank>`.

New in the package: `useDirectBank`, `DirectBankState`, `BankDetails`; `ChargeRequest` takes `method: 'bank_transfer'` (no phone) and `DirectChargeApi.status` takes `{ check: true }`.

Needs the backend with direct bank transfer (the `FLUTTERWAVE_`, `PAYSTACK_` and `MONNIFY_DIRECT_BANK_ENABLED` flags, default off) and a server-created checkout session (`sessionSecret`).

# @reevit/react — 0.13.0

## Mobile money in Reevit's own screens

When a checkout session says a provider takes mobile money **directly** (`method_options[].flow === 'direct'` on `GET /v1/checkout/sessions/{secret}`), the checkout no longer opens a provider window for it. Reevit's own screens collect the number, send the prompt, and wait for the real result. Providers that say `hosted` keep today's provider handoff, and a backend that sends no `method_options` behaves exactly as 0.12.1. Cards are never direct: card details stay in the provider's window.

- **Number form.** Network is detected from the prefix (override it with the three network marks); only the networks the provider accepts are offered. M-Pesa keeps the +254 form. The number is sent to Reevit, never put in a URL or a header.
- **Approve on your phone.** A live countdown from the server's `expires_at`, **I've approved** (an immediate status read, never a shortcut to success), **Resend prompt** (disabled until the server's `can_resend_at`; a `409 attempt_pending` shows the server's line and keeps the earlier prompt) and **Use another number**.
- **Code or voucher.** When the provider asks for an OTP or a Telecel voucher, one calm screen takes it: a single mono field, the dial code when there is one, and the number of tries left once it is two or fewer. Five wrong codes end the attempt.
- **Declined, insufficient funds, no response.** Each has its own panel with **Try again** (a new attempt for the same number), **Send a new prompt** or **Use another number**, and **Choose another method** when there is one. When the attempt limit is spent, the only ways out are another method or closing.
- **Failover.** While the server reports a rerouted attempt still pending, the panel says so; the receipt carries the one-line note.
- **Only `succeeded` is success.** A pending, processing or unreadable answer never ends the flow. If the countdown runs out the screen ends, but the attempt is still watched for five minutes, so a late approval still reaches the receipt and `onSuccess`.
- **Polite polling.** The status read follows the server's `poll_after_ms`, backs off on errors, pauses while the tab is hidden, and stops when the checkout closes or unmounts. One request of each kind is in flight at a time; a retry after an unanswered charge reuses its `attempt_token`, so the server replays it instead of sending a second prompt.

New in the package: `createDirectChargeClient` (`charge`, `status`, `action`, `resend`, with the `X-Reevit-Client-Secret` header) and its types. `PaymentResult` for a direct payment carries `metadata.backend_status`, `rerouted`, `receipt_url` and `network`; it does not carry the number.

Needs the backend with direct charge (`/charge`, `/status`, `/action`, `/resend`) and a server-created checkout session (`sessionSecret`). Public-key mode and `initialPaymentIntent` keep the previous flows.

# @reevit/react — 0.12.1

## 🐛 M-Pesa now completes

A Phase 0 stopgap. The next release replaces it with a proper status endpoint.

- **No more `/mpesa` call.** `MPesaBridge` used to POST to `/v1/payments/{id}/mpesa`, a route the backend does not have, with an `x-reevit-public-key` header its CORS policy rejects, so every M-Pesa payment failed. Creating the payment already sends the STK push; the bridge no longer asks for it a second time.
- **The prompt goes to the number the shopper typed.** The number is sent with the intent (public-key mode) and with the checkout-session `select` call (new optional `phone`), so the server pushes to it. Session mode needs the backend that accepts `phone` on `select`.
- **It waits for the real result.** The bridge checks the payment every 4 seconds (backing off on errors) and ends only on `succeeded` (receipt) or a final failure (failure panel with **Try again** and **Use another number**). It gives up after 2 minutes with "No response in time". Polling stops when the checkout closes.
- **Try again sends a fresh prompt.** Each retry or corrected number creates a new payment (`attempt` 1 to 3 on `select`) instead of replaying the failed one.
- **`pending` is never success, and never a retryable failure.** `useReevit.processPayment` used to report a still-pending payment as paid. Now, when a popup provider (Paystack, Flutterwave, Monnify, Hubtel, Stripe) reports success but the backend still says `pending`, the buyer sees a calm "Confirming your payment" state with no Try again (they may already be debited), and can close it without the leave prompt or cancelling the payment. It keeps checking (4 s, backing off on errors) for up to 2 minutes: `succeeded` shows the receipt and fires `onSuccess`; a final failure shows the failure panel. The same goes for a first check that fails without a verdict (network error, timeout, 5xx, 429, unreadable answer): it is treated as pending, not as a failure. Only a definitive answer (a terminal status, or a 4xx such as a 402 decline) shows the failure panel straight away. If it is still pending at the deadline the panel reads "We’re still confirming this payment" with **Done** only; `onSuccess` and `onError` are not called, and `onStateChange` reports `confirming` then `pending`.
- **`MPesaBridge` props changed.** It takes `paymentId`, `clientSecret`, `publicKey`, `apiBaseUrl`, `phoneNumber`, `reference`, `onSuccess`, `onError`, `onRetry`, `onChangeNumber`. `apiEndpoint`, `amount`, `currency`, `description`, `headers`, `autoStart` and `onInitiated` are gone: the old flow never worked.

# @reevit/react — 0.12.0 (Unreleased)

## ✨ New Ledger checkout

`ReevitCheckout` has a new interface: a calm, monochrome dialog with a single
list of payment methods, the merchant name and logo, the amount and order
reference up top, and a "Secured by Reevit" footer showing the provider that
will take the payment. On screens 480px and narrower it is a bottom sheet.

- **Reevit picks the processor.** The processor picker is gone. The method list
  is the union of the methods across your connected providers (Card, Mobile
  money, Bank transfer, Apple Pay, Google Pay, in that order). Tapping a method
  routes to the recommended provider if it supports it, otherwise to the first
  connected provider that does. Hubtel is still limited to card and mobile
  money, and `paymentMethods` still filters the list.
- **Card, bank and wallet details stay in the provider's own window.** After the
  tap the dialog shows the method title with a back chevron and an "Opening
  Paystack…" line while the provider window is open. Closing that window returns
  to the list. Stripe's Payment Element renders inside the dialog, styled to match.
- **M-Pesa** asks for the number on its own screen (+254, no network choice) and
  sends the STK push when the shopper taps Pay. `MPesaBridge` gains `autoStart`
  and `onChangeNumber`.
- **Receipt** shows reference, method, provider and date, with **Done** and
  **Download receipt**. Done (or closing the receipt) delivers `onSuccess` once
  and closes; the `successDelayMs` auto-close still works and never delivers it
  twice. Closing the receipt before the delay used to drop `onSuccess`; it now
  delivers it.
- **Failures** show a plain panel with the message and **Try again**, including
  provider-window errors that used to return silently to the list.
- **Leaving mid-payment** (close, scrim or Esc while a provider window is open or
  a payment is being confirmed) asks "Leave checkout?" first.
- **Accessibility.** `role="dialog"` with `aria-modal` and a labelled title, focus
  moves into the dialog and returns to the opener, Tab is trapped, Esc closes, a
  polite live region announces each step, and reduced motion is respected.
- **Bundled fonts.** Inter, Geist Mono and Bricolage Grotesque (latin subsets,
  about 115 KB) ship inside `@reevit/react/styles.css` under the family names
  `Reevit Inter`, `Reevit Mono` and `Reevit Display`, so there are no third-party
  font requests and no clash with the merchant's fonts.
- **Theming.** Light by default; `theme.darkMode` or an `html.dark` class switches
  to dark. `buttonBackgroundColor` and `buttonTextColor` still drive the primary
  button. Every custom property is prefixed `--rv-` and every rule is scoped under
  `.reevit-root`.

## ⚠️ Breaking (visual)

- All `reevit-brut__*` and `reevit-brut-overlay` class names are replaced by the
  new `reevit-*` Ledger names (`reevit-dialog`, `reevit-header`, `reevit-row`,
  `reevit-cta`, and so on). The `--rb-accent` and `--rb-accent-text` variables are
  gone. If you override the checkout's CSS, review those overrides. The props,
  events, exports and the `@reevit/react/styles.css` path are unchanged.
- The processor picker and the "Make payment" step, with their copy,
  no longer exist.
- `LoadingState` takes `title`, `message` and `variant` ("block" or "line"); the
  `marker` prop is removed. It is not exported from the package entry.
- `MobileMoneyNetwork` now includes `'mpesa'`, and `MobileMoneyForm` accepts
  `mode` (`'network'` or `'mpesa'`) and `submitLabel`.

## Fixed

- Flutterwave checkout converts Reevit minor units using the currency exponent. A 5,012 GHS intent requests 50.12 GHS; a 5,000 XOF intent requests 5,000 XOF.
- Callback amounts return to minor units using the response currency.
- The header and Stripe pay button format amounts with the currency's real exponent instead of dividing by 100.
- Stripe card validation errors stay inline instead of tearing down the card form.

# @reevit/react — 0.11.0 (2026-09-24)

## 🔒 Security

- **Hubtel checkout no longer uses the merchant's Hubtel credentials.** The
  Hubtel bridge used to fetch `basicAuth` (base64 `client_id:client_secret`)
  from `POST /v1/payments/hubtel/sessions/{id}` and pass it to Hubtel's
  in-browser checkout, which put the merchant's Hubtel API login in the
  shopper's browser. The bridge now opens the hosted checkout the Reevit API
  already created (`checkoutDirectUrl` embedded in a plain overlay, or
  `checkoutUrl`) and learns the result by polling
  `POST /v1/payments/{id}/confirm-intent`. It never reads a result from the
  Hubtel page. A message from a `*.hubtel.com` page only triggers an immediate
  status check.
- The `@hubteljs/checkout` dependency is removed.

## ⚠️ Deprecated

- `basicAuth` on `HubtelBridge` and `openHubtelPopup`, and
  `PaymentIntent.pspCredentials.basicAuth`, are ignored. They stay in the types
  so existing code still compiles, and outside production builds the SDK logs a
  single console warning when one is passed. If you ever passed `basicAuth`
  yourself, rotate those Hubtel API keys.
- `HubtelBridge` props `merchantAccount`, `email`, `phone`, `description`,
  `callbackUrl` and `hubtelSessionToken` are ignored; Hubtel's hosted checkout
  collects what it needs.
- `openHubtelPopup` now takes `paymentId` + `clientSecret` (full outcome
  tracking) or a `checkoutUrl` (display only). Its old purchase fields are
  ignored.
- `HubtelSessionResponse` now describes the new response (`checkoutUrl`,
  `checkoutDirectUrl`, `checkoutId`, `status`, `paymentId`, optional expiry).
  `token`, `merchantAccount` and `basicAuth` are optional and deprecated.

## ⚠️ Compatibility

- Works with backends before and after the server change: an older backend
  still returns `basicAuth` and no checkout URL. The SDK ignores `basicAuth` and
  opens the payment's client secret instead, which on Hubtel payments is the
  hosted checkout URL.
- **Breaking for published versions up to 0.10.4 once the backend change
  deploys.** The session endpoint stops returning `basicAuth`, so those versions
  show "Failed to create Hubtel session" and cannot take Hubtel payments. Other
  providers are unaffected. Merchants using Hubtel must upgrade.

---

# @reevit/react v0.10.5

**Release Date:** September 2, 2026

## 🐛 Bug Fixes

- **Stop logging the shopper to the browser console.** The Paystack bridge
  printed the shopper's email, amount and reference on every payment start, and
  the full Paystack callback on completion; the Hubtel bridge printed its
  lifecycle. All five `console.log` calls are gone from the shipped bundle.
- **Zero-decimal currencies render honestly.** `formatAmount` no longer divides
  every amount by 100 — a 5,000 XOF charge showed as `XOF 50.00`. The local fork
  is deleted; formatting now comes from `@reevit/core`, which consults the
  currency's exponent.
- **Widen the checkout-selection idempotency key.** The key sent on
  `POST /v1/checkout/sessions/{secret}/select` was a 32-bit djb2 hash of
  `(sessionSecret, method, provider)`, so distinct selections collided at roughly
  50% odds around 77k of them inside the backend's 24h idempotency window — one
  shopper's method selection could replay another's. It is now a 128-bit digest.
  The key stays deterministic on purpose: re-selecting the same method on the
  same session must replay, not create a second selection.

## 📦 Dependencies

- Requires `@reevit/core` **`^0.9.1`** (was `^0.9.0`). 0.9.0 has the un-fixed
  `formatAmount` and does not export `currencyExponent`/`toMinorUnits`, so the
  bump is required, not merely permitted.
- **Release order:** `@reevit/core` 0.9.1 must be published to npm before
  `@reevit/react` 0.10.5 can install, build in CI, or be published.

## ✅ Tests

- 9 new tests: `formatAmount` for XOF/JPY/GHS/NGN/USD and the exponent helpers,
  the selection key's determinism, separation and 128-bit width, and a console
  spy asserting no shopper data reaches `console.log` during a payment start.

---

# @reevit/react v0.10.4

**Release Date:** August 14, 2026

## 🐛 Bug Fixes

- Finalize server-created checkout sessions with the shopper's selected payment
  method and provider before mounting a PSP bridge.
- Resume Paystack with the method-specific access code returned by Reevit,
  keeping the popup, verification, and webhooks attached to the same intent.
- Deduplicate repeated Continue clicks by checkout session, method, and provider,
  and preserve the selected method while the refreshed intent loads.
- Reject unsupported provider/method combinations instead of silently rerouting.

---

# @reevit/react v0.10.3

**Release Date:** August 14, 2026

## 🐛 Bug Fixes

- Recreate the checkout intent with the shopper's selected payment method
  before opening the PSP, so Paystack Mobile Money no longer resumes the
  card-only transaction created while loading provider options.
- Preserve the selected method across intent refreshes and enforce an explicit
  provider selection when creating the final intent.
- Forward merchant-provided idempotency keys through `ReevitCheckout` and
  scope them by the final method/provider selection.

---

# @reevit/react v0.10.1

**Release Date:** July 7, 2026

## 🐛 Bug Fixes

- **Paystack card/mobile-money payments never confirmed.** The Paystack bridge
  loaded Inline v2 but drove it through the v1-compat `PaystackPop.setup()`
  API with a snake_case `access_code`. Inline v2 only recognises camelCase
  `accessCode` and silently drops unknown keys, so the popup created a **new,
  unrelated Paystack transaction** (under the caller's `reference`) instead of
  resuming the transaction the Reevit backend initialized. The customer's
  charge succeeded at Paystack, but Reevit kept verifying its own untouched
  reference — the payment stayed `pending`/`requires_action` forever. The
  bridge now uses the v2 instance API: `resumeTransaction(accessCode,
  callbacks)` when the intent carries an access code (the normal Reevit flow),
  and `newTransaction({...})` with camelCase keys otherwise. Popup errors are
  now surfaced through `onError` instead of being ignored.

---

# @reevit/react (Unreleased)

**Release Date:** February 4, 2026

## 🛠 Improvements

- Added `idempotencyKey` support to checkout config and API client calls.
- Deduped in-flight payment intent creation to prevent duplicates (StrictMode-safe).

---

# @reevit/react v0.5.0

**Release Date:** January 11, 2026

## 🚀 New Features

### Apple Pay & Google Pay Support
- Added `apple_pay` and `google_pay` as supported payment methods.
- Included localized logos for Apple Pay and Google Pay.

### Local Asset Bundling
- Switched from CDN-hosted logos to local bundled assets for better performance and privacy.
- Added `resolveAssetSrc` utility for handling both local and remote assets.

### Success Screen Customization
- Added `successDelayMs` prop to `ReevitCheckout` to control how long the success screen is displayed before closing (default: 5000ms).

## 📦 Install / Upgrade

```bash
npm install @reevit/react@0.5.0
```

---

# @reevit/react v0.3.2

**Release Date:** December 29, 2025

## 🐛 Bug Fixes

### Fixed: Payment Method Selector Bypass

Resolved an issue where the `ReevitCheckout` component would bypass the payment method selection screen and auto-select 'card' when an `initialPaymentIntent` was provided. This fix ensures:
- The `ReevitCheckout` popup now correctly displays the payment method selector (e.g., Card, Mobile Money) when multiple options are available.
- The auto-advance logic is less aggressive, allowing users to make their selection within the popup.
- `useReevit` no longer auto-selects a method if more than one is available in the `initialPaymentIntent`.

## 📦 Install / Upgrade

```bash
npm install @reevit/react@0.3.2
# or
yarn add @reevit/react@0.3.2
# or
pnpm add @reevit/react@0.3.2
```

## ⚠️ Breaking Changes

None. This is a backwards-compatible release.

## Full Changelog

- `b5eca56` - fix: Restore payment method selector in ReevitCheckout
- `38ae223` - chore: Bump version to 0.3.2

# @reevit/react v0.3.0

**Release Date:** December 28, 2024

## 🚀 New Features

### Controlled Mode Support

The `ReevitCheckout` component now supports controlled mode for advanced use cases like Payment Links:

```tsx
// Controlled mode - parent manages open state
<ReevitCheckout
  isOpen={isCheckoutOpen}
  onOpenChange={setIsCheckoutOpen}
  initialPaymentIntent={paymentIntent}
  // ... other props
/>
```

**New props:**

| Prop | Type | Description |
|------|------|-------------|
| `isOpen` | `boolean` | Externally control the modal open state |
| `onOpenChange` | `(open: boolean) => void` | Callback when open state should change |
| `initialPaymentIntent` | `PaymentIntent` | Pass a pre-created payment intent (skips internal initialization) |

### Phone Number Support

Added phone number field throughout the payment flow:

- `phone` prop on `ReevitCheckout`
- Phone passed to `PaystackBridge` for mobile money payments
- Phone included in metadata for provider tracking

### Smart Auto-Advance

When using controlled mode with an initial payment intent:

- Automatically advances to PSP bridge when conditions are met
- Auto-selects payment method when only one is available

## 🐛 Bug Fixes

### Fixed: Duplicate Payment Creation in React StrictMode

Added `initializingRef` guard to prevent `initialize()` from being called twice when React StrictMode double-invokes effects. This was causing duplicate payments to be created.

### Fixed: Webhook Metadata Routing

`PaystackBridge` now correctly injects `payment_id` from the payment intent into metadata, ensuring webhooks can properly correlate payments back to the correct payment record.

## 📦 Install / Upgrade

```bash
npm install @reevit/react@0.3.0
# or
yarn add @reevit/react@0.3.0
# or
pnpm add @reevit/react@0.3.0
```

## ⚠️ Breaking Changes

None. This is a backwards-compatible release.

## Full Changelog

- `b0bdff2` - feat: support initialPaymentIntent for controlled mode
- `acaf3bb` - feat: add controlled open state and phone support
- `48d4346` - feat: add phone prop to PaystackBridge
- `8f6ba85` - feat: add phone to API client payment intent request
- `7f2e345` - fix: prevent duplicate payment creation in React StrictMode
- `fe9a9d5` - fix: inject payment intent ID into Paystack metadata for webhook routing
