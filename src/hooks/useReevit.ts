/**
 * useReevit hook
 * Core hook for managing Reevit checkout state and API interactions
 */

import { useCallback, useReducer, useEffect, useRef, useState } from 'react';
import type {
  ReevitCheckoutConfig,
  CheckoutState,
  PaymentMethod,
  PaymentResult,
  PaymentError,
  PaymentIntent,
  ReevitTheme,
  CheckoutProviderOption,
  MethodOption,
} from '../types';
import {
  ReevitAPIClient,
  cacheIntentPromise,
  cacheIntentResponse,
  clearIntentCacheEntry,
  createIntentScope,
  matchesPaymentConfirmation,
  type PaymentIntentResponse,
} from '@reevit/core';
import { SDK_VERSION } from '../version';
import { CONFIRM_TIMETABLE_MS, isDefinitiveFailure, isPaymentFailure, pollPaymentStatus } from '../utils/pollPaymentStatus';

// State shape
interface ReevitState {
  status: CheckoutState;
  paymentIntent: PaymentIntent | null;
  selectedMethod: PaymentMethod | null;
  error: PaymentError | null;
  result: PaymentResult | null;
}

// Actions
type ReevitAction =
  | { type: 'INIT_START' }
  | { type: 'INIT_SUCCESS'; payload: PaymentIntent }
  | { type: 'INIT_ERROR'; payload: PaymentError }
  | { type: 'SELECT_METHOD'; payload: PaymentMethod }
  | { type: 'PROCESS_START' }
  | { type: 'PROCESS_SUCCESS'; payload: PaymentResult }
  | { type: 'PROCESS_ERROR'; payload: PaymentError }
  | { type: 'RESET' }
  | { type: 'CLOSE' };

// Initial state
const initialState: ReevitState = {
  status: 'idle',
  paymentIntent: null,
  selectedMethod: null,
  error: null,
  result: null,
};

const DEFAULT_PUBLIC_API_BASE_URL = 'https://api.reevit.io';

/**
 * After the provider reports success the backend can still say `pending` for a while
 * (webhooks and verification are slow). Keep asking, calmly, for up to two minutes.
 */
const CONFIRM_TIMEOUT_MS = 120_000;

/** `confirming`: the provider said paid, the backend has not agreed yet. `unconfirmed`: it still had not at the deadline. */
export type Confirmation = 'idle' | 'confirming' | 'unconfirmed';

function buildPaymentLinkError(response: Response, data: any): PaymentError {
  return {
    code: data?.code || 'payment_link_error',
    message: data?.message || 'Payment link request failed',
    recoverable: true,
    details: {
      httpStatus: response.status,
      ...(data?.details || {}),
    },
  };
}

// Reducer
function reevitReducer(state: ReevitState, action: ReevitAction): ReevitState {
  switch (action.type) {
    case 'INIT_START':
      return { ...state, status: 'loading', result: null, error: null };
    case 'INIT_SUCCESS':
      return {
        ...state,
        status: 'ready',
        result: null,
        error: null,
        paymentIntent: action.payload,
        selectedMethod:
          state.selectedMethod && action.payload.availableMethods?.includes(state.selectedMethod)
            ? state.selectedMethod
            : action.payload.availableMethods?.length === 1
              ? action.payload.availableMethods[0]
              : null,
      };
    case 'INIT_ERROR':
      return { ...state, status: 'failed', error: action.payload };
    case 'SELECT_METHOD':
      return { ...state, status: 'method_selected', selectedMethod: action.payload };
    case 'PROCESS_START':
      return { ...state, status: 'processing', error: null };
    case 'PROCESS_SUCCESS':
      return { ...state, status: 'success', result: action.payload };
    case 'PROCESS_ERROR':
      return { ...state, status: 'failed', error: action.payload };
    case 'RESET':
      return { ...initialState, status: 'ready', paymentIntent: state.paymentIntent };
    case 'CLOSE':
      return { ...state, status: 'closed' };
    default:
      return state;
  }
}

interface UseReevitOptions {
  config: ReevitCheckoutConfig;
  onSuccess?: (result: PaymentResult) => void;
  onError?: (error: PaymentError) => void;
  onClose?: () => void;
  onStateChange?: (state: CheckoutState) => void;
  /** Custom API base URL (for testing or self-hosted deployments) */
  apiBaseUrl?: string;
}

interface CheckoutSessionResponse {
  id: string;
  client_secret: string;
  session_secret: string;
  payment_intent: PaymentIntentResponse;
  expires_at?: string;
}

interface CheckoutSessionSelectionResponse {
  payment_intent: PaymentIntentResponse;
}

/**
 * Maps PSP provider names from backend to PSP type used by bridges
 */
function mapProviderToPsp(provider: string): 'paystack' | 'hubtel' | 'flutterwave' | 'monnify' | 'mpesa' | 'stripe' {
  const providerLower = provider.toLowerCase();
  if (providerLower.includes('paystack')) return 'paystack';
  if (providerLower.includes('hubtel')) return 'hubtel';
  if (providerLower.includes('flutterwave')) return 'flutterwave';
  if (providerLower.includes('monnify')) return 'monnify';
  if (providerLower.includes('mpesa') || providerLower.includes('m-pesa')) return 'mpesa';
  if (providerLower.includes('stripe')) return 'stripe';
  // Default to paystack if unknown
  return 'paystack';
}

function normalizeProviderMethod(method: string): PaymentMethod | null {
  const normalized = method.toLowerCase().trim();
  if (normalized === 'card') return 'card';
  if (normalized === 'mobile_money' || normalized === 'momo' || normalized === 'mobilemoney') return 'mobile_money';
  if (normalized === 'bank' || normalized === 'bank_transfer' || normalized === 'transfer') return 'bank_transfer';
  return null;
}

interface RawMethodOption {
  method: string;
  flow?: string;
  networks?: string[];
  needs?: string[];
  voucher_networks?: string[];
}

function mapMethodOptions(options?: RawMethodOption[]): MethodOption[] | undefined {
  if (!options) return undefined;
  return options
    .map((option) => {
      const method = normalizeProviderMethod(option.method);
      if (!method) return null;
      return {
        method,
        // Anything the server does not call `direct` is the provider's own window.
        flow: option.flow === 'direct' ? 'direct' : 'hosted',
        networks: (option.networks ?? []).map((n) => n.toLowerCase()),
        needs: option.needs ?? [],
        voucherNetworks: (option.voucher_networks ?? []).map((n) => n.toLowerCase()),
      } as MethodOption;
    })
    .filter(Boolean) as MethodOption[];
}

function mapAvailableProviders(
  providers?: Array<{ provider: string; name: string; methods: string[]; countries?: string[]; method_options?: RawMethodOption[] }>
): CheckoutProviderOption[] | undefined {
  if (!providers || providers.length === 0) return undefined;

  return providers
    .map((provider) => {
      const methods = provider.methods
        .map((method) => normalizeProviderMethod(method))
        .filter(Boolean) as PaymentMethod[];

      return {
        provider: provider.provider,
        name: provider.name,
        methods,
        countries: provider.countries,
        methodOptions: mapMethodOptions(provider.method_options),
      };
    })
    .filter((provider) => provider.methods.length > 0);
}

function normalizeBranding(branding?: Record<string, unknown>): ReevitTheme {
  if (!branding) {
    return {};
  }

  const raw = branding as Record<string, unknown>;
  const theme: Record<string, unknown> = { ...raw };
  const getString = (value: unknown) => (typeof value === 'string' ? value : undefined);
  const getBoolean = (value: unknown) => (typeof value === 'boolean' ? value : undefined);

  const setIf = (key: string, value: unknown) => {
    if (value !== undefined) {
      theme[key] = value;
    }
  };

  setIf('logoUrl', getString(raw.logoUrl ?? raw.logo_url));
  setIf('companyName', getString(raw.companyName ?? raw.company_name));
  setIf('primaryColor', getString(raw.primaryColor ?? raw.primary_color));
  setIf('primaryForegroundColor', getString(raw.primaryForegroundColor ?? raw.primary_foreground_color));
  setIf('backgroundColor', getString(raw.backgroundColor ?? raw.background_color));
  setIf('surfaceColor', getString(raw.surfaceColor ?? raw.surface_color));
  setIf('textColor', getString(raw.textColor ?? raw.text_color));
  setIf('mutedTextColor', getString(raw.mutedTextColor ?? raw.muted_text_color));
  setIf('borderRadius', getString(raw.borderRadius ?? raw.border_radius));
  setIf('fontFamily', getString(raw.fontFamily ?? raw.font_family));
  setIf('darkMode', getBoolean(raw.darkMode ?? raw.dark_mode));
  setIf('pspSelectorBgColor', getString(raw.pspSelectorBgColor ?? raw.psp_selector_bg_color));
  setIf('pspSelectorTextColor', getString(raw.pspSelectorTextColor ?? raw.psp_selector_text_color));
  setIf('pspSelectorBorderColor', getString(raw.pspSelectorBorderColor ?? raw.psp_selector_border_color));
  setIf('pspSelectorUseBorder', getBoolean(raw.pspSelectorUseBorder ?? raw.psp_selector_use_border));
  setIf('selectedBackgroundColor', getString(raw.selectedBackgroundColor ?? raw.selected_background_color));
  setIf('selectedTextColor', getString(raw.selectedTextColor ?? raw.selected_text_color));
  setIf('selectedDescriptionColor', getString(raw.selectedDescriptionColor ?? raw.selected_description_color));
  setIf('selectedBorderColor', getString(raw.selectedBorderColor ?? raw.selected_border_color));

  return theme as ReevitTheme;
}

function isPaymentError(error: unknown): error is PaymentError {
  return typeof error === 'object' && error !== null && 'code' in error && 'message' in error;
}

async function getCheckoutSession(
  apiClient: ReevitAPIClient,
  sessionSecret: string,
  apiBaseUrl?: string
): Promise<{ data?: CheckoutSessionResponse; error?: PaymentError }> {
  const clientWithSessions = apiClient as ReevitAPIClient & {
    getCheckoutSession?: (secret: string) => Promise<{ data?: CheckoutSessionResponse; error?: PaymentError }>;
  };

  if (typeof clientWithSessions.getCheckoutSession === 'function') {
    return clientWithSessions.getCheckoutSession(sessionSecret);
  }

  const response = await fetch(
    `${apiBaseUrl || DEFAULT_PUBLIC_API_BASE_URL}/v1/checkout/sessions/${encodeURIComponent(sessionSecret)}`
  );
  const responseData = await response.json().catch(() => ({}));
  if (!response.ok) {
    return {
      error: {
        code: responseData?.code || 'checkout_session_error',
        message: responseData?.message || 'Checkout session request failed',
        recoverable: response.status >= 500,
        details: {
          httpStatus: response.status,
          ...(responseData?.details || {}),
        },
      },
    };
  }

  return { data: responseData as CheckoutSessionResponse };
}

async function selectCheckoutSession(
  sessionSecret: string,
  method: PaymentMethod,
  provider: string,
  idempotencyKey: string,
  apiBaseUrl?: string,
  /** The payer's mobile money number, so the provider can push its prompt to it. */
  phone?: string,
  /** 0 for the first try, then 1, 2, 3 for retries (a fresh prompt each). */
  attempt?: number,
): Promise<{ data?: CheckoutSessionSelectionResponse; error?: PaymentError }> {
  const response = await fetch(
    `${apiBaseUrl || DEFAULT_PUBLIC_API_BASE_URL}/v1/checkout/sessions/${encodeURIComponent(sessionSecret)}/select`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
        'X-Reevit-Client': '@reevit/react',
        'X-Reevit-Client-Version': SDK_VERSION,
      },
      body: JSON.stringify({
        method,
        provider,
        ...(phone ? { phone } : {}),
        ...(attempt ? { attempt } : {}),
      }),
    },
  );
  const responseData = await response.json().catch(() => ({}));
  if (!response.ok) {
    return {
      error: {
        code: responseData?.code || 'checkout_session_selection_error',
        message: responseData?.message || 'Checkout session selection failed',
        recoverable: response.status >= 500,
        details: {
          httpStatus: response.status,
          ...(responseData?.details || {}),
        },
      },
    };
  }

  return { data: responseData as CheckoutSessionSelectionResponse };
}

// FNV-1a, 128-bit parameters (RFC draft-eastlake-fnv): offset basis and prime.
const FNV_1A_128_OFFSET_BASIS = 0x6c62272e07bb014262b821756295c58dn;
const FNV_1A_128_PRIME = 0x0000000001000000000000000000013bn;
const FNV_1A_128_MASK = (1n << 128n) - 1n;

/**
 * 128-bit digest of a UTF-8 string, as 32 lowercase hex characters.
 *
 * Deliberately synchronous: `checkoutSelectionIdentity` is read on the
 * synchronous path of `initialize()`, before the in-flight intent promise is
 * registered, so two Continue clicks in the same tick both reach the cache.
 * Awaiting `crypto.subtle.digest` here would let both clicks slip past that
 * cache and send two selection requests.
 *
 * FNV-1a is not a cryptographic hash and is not used as one: the input already
 * travels to the same endpoint in the request URL, so the key reveals nothing
 * new. What matters is the output space — 2^128 instead of djb2's 2^32, which
 * collided at ~50% odds around 77k distinct selections inside the backend's
 * 24h idempotency window.
 */
function digest128Hex(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let hash = FNV_1A_128_OFFSET_BASIS;

  for (let i = 0; i < bytes.length; i++) {
    hash ^= BigInt(bytes[i]);
    hash = (hash * FNV_1A_128_PRIME) & FNV_1A_128_MASK;
  }

  return hash.toString(16).padStart(32, '0');
}

/**
 * Stable identity for one (session, method, provider) selection.
 *
 * Determinism is intentional — re-selecting the same method on the same session
 * must replay the first selection rather than create a second one — so this must
 * never become a random UUID.
 */
export function checkoutSelectionIdentity(
  sessionSecret: string,
  method: PaymentMethod,
  provider: string,
  /** What else makes this selection distinct, such as the number and retry. Omit for the plain triple. */
  extra?: string,
): string {
  return `reevit_checkout_selection_${digest128Hex(`${sessionSecret}:${method}:${provider}${extra ? `:${extra}` : ''}`)}`;
}

/** Folds the payer's number and the retry into the idempotency scope without writing the number into a header. */
function selectionVariant(phone: string | undefined, attempt: number | undefined): string {
  return [phone ? `p${digest128Hex(phone)}` : '', attempt ? `a${attempt}` : ''].filter(Boolean).join(':');
}

/**
 * Maps backend payment intent response to SDK PaymentIntent type
 */
function mapToPaymentIntent(
  response: PaymentIntentResponse,
  config: ReevitCheckoutConfig
): PaymentIntent {
  return {
    id: response.id,
    clientSecret: response.client_secret,
    pspPublicKey: response.psp_public_key,
    pspCredentials: response.psp_credentials,
    amount: response.amount,
    currency: response.currency,
    status: response.status as 'pending' | 'requires_action' | 'processing' | 'succeeded' | 'failed' | 'canceled' | 'cancelled',
    recommendedPsp: mapProviderToPsp(response.provider),
    availableMethods: config.paymentMethods || ['card', 'mobile_money'],
    providerRefId: response.provider_ref_id,
    reference: response.reference || response.provider_ref_id || response.id, // Use backend reference or fallback to provider ref then ID
    orgId: response.org_id,
    connectionId: response.connection_id,
    provider: response.provider,
    feeAmount: response.fee_amount,
    feeCurrency: response.fee_currency,
    netAmount: response.net_amount,
    metadata: config.metadata,
    availableProviders: mapAvailableProviders(response.available_psps),
    branding: normalizeBranding(response.branding as Record<string, unknown> | undefined),
  };
}

export function useReevit(options: UseReevitOptions) {
  const { completeVerifiedPayment: _internal, ...checkout } = useCheckout(options);
  // Compatibility entry point. Caller-supplied results are hints, never proof of payment.
  const completePayment = useCallback((result: PaymentResult) => {
    if (!checkout.paymentIntent || result.status !== 'success' ||
        !matchesPaymentConfirmation(checkout.paymentIntent, { ...result, id: result.paymentId })) return;
    return checkout.processPayment({ reference: result.reference, pspReference: result.pspReference });
  }, [checkout.paymentIntent, checkout.processPayment]);
  return { ...checkout, completePayment };
}

/** Internal checkout controller. Only built-in direct panels can submit a verified attempt. */
export function useCheckout(options: UseReevitOptions) {
  const { config, onSuccess, onError, onClose, onStateChange, apiBaseUrl } = options;
  const [state, dispatch] = useReducer(reevitReducer, {
    ...initialState,
    status: config.initialPaymentIntent ? 'ready' : 'idle',
    paymentIntent: config.initialPaymentIntent || null,
    selectedMethod:
      config.initialPaymentIntent?.availableMethods?.length === 1
        ? config.initialPaymentIntent.availableMethods[0]
        : null,
  });

  // Create API client ref (stable across re-renders)
  const apiClientRef = useRef<ReevitAPIClient | null>(null);

  const stateRef = useRef<ReevitState>(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  // Track the current intent identity to allow re-init when it changes
  const resolvedIntentKeyRef = useRef<string | null>(
    config.initialPaymentIntent ? `initial:${config.initialPaymentIntent.id}` : null
  );
  const initRequestIdRef = useRef(0);

  // Settling a provider's "success" can outlive the component; stop on unmount, reset or close.
  const settleControllerRef = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const retired = useRef(new Set<string>());
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      initRequestIdRef.current += 1;
      settleControllerRef.current?.abort();
    };
  }, []);

  const [confirmation, setConfirmationState] = useState<Confirmation>('idle');
  const confirmationRef = useRef<Confirmation>('idle');
  const setConfirmation = useCallback((next: Confirmation) => {
    confirmationRef.current = next;
    setConfirmationState(next);
  }, []);

  const [intentScope] = useState(createIntentScope);
  const completed = useRef(new Set<string>());
  const invalidate = useCallback(() => {
    settleControllerRef.current?.abort();
    setConfirmation('idle');
    initRequestIdRef.current += 1;
  }, [setConfirmation]);

  const completeVerifiedPayment = useCallback((result: PaymentResult) => {
    if (!mounted.current || retired.current.has(result.paymentId) || completed.current.has(result.paymentId)) return;
    completed.current.add(result.paymentId);
    invalidate();
    intentScope.finish();
    dispatch({ type: 'PROCESS_SUCCESS', payload: result });
    // A merchant callback exception cannot change the payment outcome.
    try {
      onSuccess?.(result);
    } catch {
      console.error('[useReevit] Merchant onSuccess callback threw.');
    }
  }, [intentScope, invalidate, onSuccess]);

  // Update state if config.initialPaymentIntent changes
  useEffect(() => {
    if (config.initialPaymentIntent) {
      if (!state.paymentIntent || state.paymentIntent.id !== config.initialPaymentIntent.id) {
        invalidate();
        dispatch({ type: 'INIT_SUCCESS', payload: config.initialPaymentIntent });
        resolvedIntentKeyRef.current = `initial:${config.initialPaymentIntent.id}`;
      }
    } else if (resolvedIntentKeyRef.current?.startsWith('initial:')) {
      invalidate();
      resolvedIntentKeyRef.current = null;
    }
  }, [config.initialPaymentIntent, state.paymentIntent?.id, invalidate]);

  // Initialize API client
  if (!apiClientRef.current) {
    apiClientRef.current = new ReevitAPIClient({
      publicKey: config.publicKey,
      baseUrl: apiBaseUrl,
    });
  }

  // Notify on state changes
  useEffect(() => {
    onStateChange?.(state.status);
  }, [state.status, onStateChange]);

  // Initialize payment intent
  const initialize = useCallback(
    async (
      method?: PaymentMethod,
      options?: {
        preferredProvider?: string;
        allowedProviders?: string[];
        /** The payer's mobile money number. The provider pushes its prompt to it. */
        phone?: string;
        /** 0 for the first try; a retry after a failed prompt passes 1, 2, 3 to get a fresh intent. */
        attempt?: number;
      }
    ) => {
      if (config.initialPaymentIntent) {
        return config.initialPaymentIntent;
      }

      let requestId = 0;
      let intentKey: string | null = null;

      try {
        const apiClient = apiClientRef.current;
        if (!apiClient) {
          throw new Error('API client not initialized');
        }

        // Determine country from currency (can be enhanced with IP detection)
        const country = detectCountryFromCurrency(config.currency || 'GHS');

        // Select payment method to send to backend
        const defaultMethod =
          config.paymentMethods && config.paymentMethods.length === 1
            ? config.paymentMethods[0]
            : undefined;
        const paymentMethod = method ?? defaultMethod;

        const buyerPhone = options?.phone || undefined;
        const attempt = options?.attempt || 0;
        const variant = selectionVariant(buyerPhone, attempt);
        const selectionScope = [
          paymentMethod,
          options?.preferredProvider,
          ...(options?.allowedProviders ? [...options.allowedProviders].sort() : []),
          variant,
        ].filter(Boolean).join(':');
        const selectionProvider = options?.preferredProvider || options?.allowedProviders?.[0];
        const selectionIdempotencyKey = config.sessionSecret && paymentMethod && selectionProvider
          ? checkoutSelectionIdentity(config.sessionSecret, paymentMethod, selectionProvider, variant)
          : undefined;
        const identityConfig = selectionScope
          ? {
              ...config,
              phone: buyerPhone ?? config.phone,
              idempotencyKey: config.idempotencyKey
                ? `${config.idempotencyKey}:${selectionScope}`
                : selectionIdempotencyKey,
              // Only the intent cache key reads this (a retry must not reuse the failed intent);
              // createPaymentIntent never sends customFields.
              ...(attempt ? { customFields: { ...config.customFields, reevit_attempt: attempt } } : {}),
            }
          : config;

        const identity = intentScope.resolve({
          config: identityConfig as any,
          method: paymentMethod as any,
          preferredProvider: options?.preferredProvider,
          allowedProviders: options?.allowedProviders,
          publicKey: config.publicKey,
        });
        const { idempotencyKey, reference, cacheEntry } = identity;
        intentKey = idempotencyKey;

        if (resolvedIntentKeyRef.current === idempotencyKey && stateRef.current.paymentIntent) {
          return stateRef.current.paymentIntent;
        }

        invalidate();
        requestId = initRequestIdRef.current;

        if (stateRef.current.status !== 'loading') {
          dispatch({ type: 'INIT_START' });
        }

        const requestIntent = async (): Promise<PaymentIntentResponse> => {
          if (config.sessionSecret) {
            const result = paymentMethod && selectionProvider
              ? await selectCheckoutSession(
                  config.sessionSecret,
                  paymentMethod,
                  selectionProvider,
                  idempotencyKey,
                  apiBaseUrl,
                  buyerPhone,
                  attempt,
                )
              : await getCheckoutSession(apiClient, config.sessionSecret, apiBaseUrl);

            if (result.error) {
              throw result.error;
            }

            if (!result.data) {
              throw {
                code: 'INIT_FAILED',
                message: 'No checkout session data received from API',
                recoverable: true,
              } as PaymentError;
            }

            return result.data.payment_intent;
          }

          if (config.paymentLinkCode) {
            const response = await fetch(
              `${apiBaseUrl || DEFAULT_PUBLIC_API_BASE_URL}/v1/pay/${config.paymentLinkCode}/pay`,
              {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'Idempotency-Key': idempotencyKey,
                },
                body: JSON.stringify({
                  amount: config.amount,
                  email: config.email || '',
                  name: config.customerName || '',
                  phone: buyerPhone ?? config.phone ?? '',
                  method: paymentMethod,
                  country,
                  provider: options?.preferredProvider || options?.allowedProviders?.[0],
                  custom_fields: config.customFields,
                }),
              }
            );

            const responseData = await response.json().catch(() => ({}));
            if (!response.ok) {
              throw buildPaymentLinkError(response, responseData);
            }
            return responseData as PaymentIntentResponse;
          }

          const result = await apiClient.createPaymentIntent(
            { ...identityConfig, reference, idempotencyKey } as any,
            paymentMethod,
            country,
            {
              preferredProviders: options?.preferredProvider ? [options.preferredProvider] : undefined,
              allowedProviders: options?.allowedProviders,
            }
          );

          if (result.error) {
            throw result.error;
          }

          if (!result.data) {
            throw {
              code: 'INIT_FAILED',
              message: 'No data received from API',
              recoverable: true,
            } as PaymentError;
          }

          return result.data;
        };

        let data: PaymentIntentResponse;
        if (cacheEntry?.response) {
          data = cacheEntry.response;
        } else {
          let intentPromise = cacheEntry?.promise;
          if (!intentPromise) {
            intentPromise = requestIntent();
            cacheIntentPromise(idempotencyKey, intentPromise);
          }
          data = await intentPromise;
          cacheIntentResponse(idempotencyKey, data);
        }

        if (requestId !== initRequestIdRef.current) {
          return;
        }

        // Map response to PaymentIntent
        const paymentIntent = mapToPaymentIntent(data, { ...config, reference, idempotencyKey });

        resolvedIntentKeyRef.current = idempotencyKey;
        dispatch({ type: 'INIT_SUCCESS', payload: paymentIntent });
        return paymentIntent;
      } catch (err) {
        if (intentKey) {
          clearIntentCacheEntry(intentKey);
        }

        if (requestId !== initRequestIdRef.current) {
          return;
        }
        const error: PaymentError = isPaymentError(err)
          ? err
          : {
            code: 'INIT_FAILED',
            message: err instanceof Error ? err.message : 'Failed to initialize checkout',
            recoverable: true,
            originalError: err,
          };
        dispatch({ type: 'INIT_ERROR', payload: error });
        onError?.(error);
        return undefined;
      }
    },
    [config, onError, apiBaseUrl, intentScope, invalidate]
  );

  // Select payment method
  const selectMethod = useCallback((method: PaymentMethod) => {
    dispatch({ type: 'SELECT_METHOD', payload: method });
  }, []);

  // Process payment - called after a PSP bridge reports success.
  // The backend decides: only `succeeded` is a paid payment. A provider can say
  // "done" before its webhook lands. While the backend says pending the buyer sees
  // a calm "Confirming" state with no retry (they may already have been debited),
  // and the payment is never reported as success until it has succeeded.
  const processPayment = useCallback(
    async (paymentData: Record<string, unknown>) => {
      if (!state.paymentIntent || !state.selectedMethod) {
        return;
      }

      const intent = state.paymentIntent;
      if (!mounted.current || retired.current.has(intent.id) || completed.current.has(intent.id) || stateRef.current.paymentIntent?.id !== intent.id ||
          stateRef.current.status === 'closed' || stateRef.current.status === 'loading' ||
          confirmationRef.current !== 'idle') return;
      setConfirmation('confirming');
      dispatch({ type: 'PROCESS_START' });
      const controller = new AbortController();
      settleControllerRef.current = controller;

      const fail = (error: PaymentError) => {
        setConfirmation('idle');
        dispatch({ type: 'PROCESS_ERROR', payload: error });
        onError?.(error);
      };

      try {
        const apiClient = apiClientRef.current;
        if (!apiClient) {
          throw new Error('API client not initialized');
        }

        // If we have a clientSecret, use the public confirm-intent endpoint
        const paymentId = state.paymentIntent.id;
        const clientSecret = state.paymentIntent.clientSecret;
        const confirm = async () => {
          try {
            const response = await (clientSecret ? apiClient.confirmPaymentIntent(paymentId, clientSecret) : apiClient.confirmPayment(paymentId));
            if (response.data && (!matchesPaymentConfirmation(intent, response.data) || typeof response.data.status !== 'string')) {
              return { data: undefined, error: undefined };
            }
            return response;
          } catch {
            return { error: { code: 'network_error', message: 'Could not reach Reevit.', recoverable: true } as PaymentError };
          }
        };

        const firstCheckAt = Date.now();
        const first = await confirm();
        if (controller.signal.aborted) return;

        // The backend saying outright that the payment failed is a failure. Anything
        // else (network, timeout, 5xx, 429, junk) says nothing: the buyer may already
        // be debited, so keep confirming instead of offering a retry.
        if (first.error && isDefinitiveFailure(first.error)) {
          console.error('[useReevit] Confirmation error:', first.error);
          fail(first.error);
          return;
        }

        let confirmed = first.data;
        if (first.error || (confirmed?.status !== 'succeeded' && !isPaymentFailure(confirmed?.status))) {
          onStateChange?.('confirming');
          const settled = await pollPaymentStatus({
            check: confirm,
            signal: controller.signal,
            timetableMs: CONFIRM_TIMETABLE_MS,
            startedAt: firstCheckAt,
            timeoutMs: CONFIRM_TIMEOUT_MS,
          });
          if (controller.signal.aborted || settled.kind === 'aborted') return;
          if (settled.kind === 'timeout') {
            // Not failed, not paid: leave it to the webhook. No retry, no onError, no onSuccess.
            setConfirmation('unconfirmed');
            onStateChange?.('pending');
            return;
          }
          setConfirmation('idle');
          confirmed = settled.data;
        }

        if (confirmed?.status !== 'succeeded') {
          fail({
            code: 'PAYMENT_FAILED',
            message: 'The payment was not completed. Please try again.',
            recoverable: true,
          });
          return;
        }

        const result: PaymentResult = {
          paymentId,
          reference: (paymentData.reference as string) ||
            (state.paymentIntent.metadata?.reference as string) || '',
          amount: state.paymentIntent.amount,
          currency: state.paymentIntent.currency,
          paymentMethod: state.selectedMethod,
          psp: state.paymentIntent.recommendedPsp,
          pspReference: confirmed.provider_ref_id || (paymentData.pspReference as string) || '',
          status: 'success',
          metadata: { ...paymentData, backend_status: confirmed?.status },
        };

        completeVerifiedPayment(result);
      } catch (err) {
        fail({
          code: 'PAYMENT_FAILED',
          message: err instanceof Error ? err.message : 'Payment failed. Please try again.',
          recoverable: true,
          originalError: err,
        });
      }
    },
    [state.paymentIntent, state.selectedMethod, completeVerifiedPayment, onError, onStateChange, setConfirmation]
  );

  // Handle PSP bridge success (called by PSP bridge components)
  const handlePspSuccess = useCallback(
    async (pspData: Record<string, unknown>) => {
      await processPayment(pspData);
    },
    [processPayment]
  );

  // Handle PSP bridge failure
  const handlePspError = useCallback(
    (error: PaymentError) => {
      const id = state.paymentIntent?.id;
      if (!mounted.current || confirmationRef.current !== 'idle' || stateRef.current.status === 'closed' ||
          id !== stateRef.current.paymentIntent?.id || (id && (retired.current.has(id) || completed.current.has(id)))) return;
      dispatch({ type: 'PROCESS_ERROR', payload: error });
      onError?.(error);
    },
    [onError, state.paymentIntent]
  );

  // Retire the attempt synchronously. A slow cancellation must never close a newer checkout.
  const endCheckout = useCallback(async (action: 'RESET' | 'CLOSE') => {
    const current = stateRef.current;
    if (!mounted.current || current.status === 'closed') return;
    const id = current.paymentIntent?.id;
    const cancel = id && !retired.current.has(id) && !completed.current.has(id)
      && current.status !== 'success' && confirmationRef.current === 'idle';
    if (id) retired.current.add(id);
    invalidate();
    intentScope.finish();
    resolvedIntentKeyRef.current = null;
    stateRef.current = reevitReducer(current, { type: action });
    dispatch({ type: action });
    const pending = cancel ? apiClientRef.current?.cancelPaymentIntent(id).catch(() => undefined) : undefined;
    if (action === 'CLOSE') onClose?.();
    await pending;
  }, [intentScope, invalidate, onClose]);

  const reset = useCallback(() => endCheckout('RESET'), [endCheckout]);
  const close = useCallback(() => endCheckout('CLOSE'), [endCheckout]);

  return {
    // State
    status: state.status,
    paymentIntent: state.paymentIntent,
    selectedMethod: state.selectedMethod,
    error: state.error,
    result: state.result,
    confirmation,

    // Actions
    initialize,
    selectMethod,
    processPayment,
    completeVerifiedPayment,
    handlePspSuccess,
    handlePspError,
    reset,
    close,

    // Computed
    isLoading: state.status === 'loading' || state.status === 'processing',
    isReady: state.status === 'ready' || state.status === 'method_selected',
    isComplete: state.status === 'success',
    canRetry: state.error?.recoverable ?? false,
  };
}

/**
 * Detects country code from currency
 * This is a simple heuristic; in production, you might use IP geolocation
 */
function detectCountryFromCurrency(currency: string): string {
  const currencyToCountry: Record<string, string> = {
    GHS: 'GH', // Ghana
    NGN: 'NG', // Nigeria
    KES: 'KE', // Kenya
    UGX: 'UG', // Uganda
    TZS: 'TZ', // Tanzania
    ZAR: 'ZA', // South Africa
    XOF: 'CI', // Côte d'Ivoire (CFA)
    XAF: 'CM', // Cameroon (CFA)
    USD: 'US', // United States
    EUR: 'DE', // Europe (default to Germany)
    GBP: 'GB', // United Kingdom
  };

  return currencyToCountry[currency.toUpperCase()] || 'GH';
}
