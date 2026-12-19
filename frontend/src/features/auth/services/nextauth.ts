import { NextAuthOptions } from 'next-auth';
import CredentialsProvider from 'next-auth/providers/credentials';
import GoogleProvider from 'next-auth/providers/google';
import { cookies } from 'next/headers';
import {
  User,
  LoginResponsePayload,
  Permission,
} from '@/shared/types/authInterface'; // Rename User to avoid conflict
import { getSafeRoles, Role } from '@/shared/enums/role.enum'; // Import Role as a value
import { JWT } from 'next-auth/jwt';
import { AuthError, AuthErrorCode, AUTH_ERROR_MESSAGES } from './authErrors';

const isAbortError = (err: unknown): err is { name: string } =>
  typeof err === 'object' &&
  err !== null &&
  'name' in err &&
  (err as { name: string }).name === 'AbortError';

type GoogleAuthFailure = 'configuration' | 'identity' | 'service' | 'unknown';

class GoogleAuthError extends Error {
  constructor(
    message: string,
    readonly failure: GoogleAuthFailure,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'GoogleAuthError';
  }
}

class GoogleTermsRequiredError extends GoogleAuthError {
  constructor() {
    super('Terms acceptance is required for a new Google account.', 'unknown');
  }
}

const GOOGLE_PENDING_TOKEN_COOKIE = 'google-pending-id-token';
const GOOGLE_REMEMBER_DEVICE_COOKIE = 'google-remember-device';
const GOOGLE_PENDING_REMEMBER_COOKIE = 'google-pending-remember-device';

function getCookieValue(cookieHeader: string, name: string): string | undefined {
  const prefix = `${name}=`;
  return cookieHeader
    .split(';')
    .map(cookie => cookie.trim())
    .find(cookie => cookie.startsWith(prefix))
    ?.slice(prefix.length);
}

async function clearGoogleFlowCookies(): Promise<void> {
  const cookieStore = await cookies();
  const options = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/api/auth',
    maxAge: 0,
  };
  cookieStore.set(GOOGLE_PENDING_TOKEN_COOKIE, '', options);
  cookieStore.set(GOOGLE_REMEMBER_DEVICE_COOKIE, '', options);
  cookieStore.set(GOOGLE_PENDING_REMEMBER_COOKIE, '', options);
}

// This function will handle token refreshing
async function refreshAccessToken(token: JWT): Promise<JWT> {
  try {
    // Ensure we have a refresh token before attempting refresh
    if (!token.refreshToken) {
      console.warn('[Token Refresh] No refresh token available');
      return {
        ...token,
        error: 'RefreshAccessTokenError',
      };
    }

    const raw =
      process.env.BACKEND_URL ||
      process.env.NEXT_PUBLIC_API_BASE_URL ||
      process.env.NEXT_PUBLIC_API_URL ||
      '';
    
    if (!raw) {
      throw new Error('Backend URL not configured for token refresh');
    }
    
    const normalizedBase = raw.replace(/\/+$/, '').endsWith('/v1')
      ? raw.replace(/\/+$/, '')
      : `${raw.replace(/\/+$/, '')}/v1`;
    
    console.warn('[Token Refresh] Attempting to refresh token from:', normalizedBase);
    
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    let response: Response;
    try {
      response = await fetch(`${normalizedBase}/auth/refresh`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          refreshToken: token.refreshToken,
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }

    const data = await response.json();

    if (!response.ok) {
      console.error('[Token Refresh] Backend returned error:', {
        status: response.status,
        message: data.message || 'Unknown error',
        data,
      });
      // On 401 the refresh token is invalid/expired in Redis — wipe it immediately
      // so the jwt() callback stops retrying with a dead token.
      if (response.status === 401) {
        return {
          ...token,
          accessToken: '',
          refreshToken: '',
          accessTokenExpires: 0,
          error: 'RefreshAccessTokenError',
        };
      }
      throw new Error(data.message || 'Failed to refresh token');
    }

    const refreshedTokens = data.data;

    // Keep the existing refresh token if a new one wasn't provided
    const newRefreshToken = refreshedTokens.refreshToken || token.refreshToken;

    console.warn('[Token Refresh] Successfully refreshed token');

    // Update the token with new values from the refresh endpoint
    return {
      ...token,
      accessToken: refreshedTokens.accessToken,
      accessTokenExpires: new Date(refreshedTokens.expiresAt).getTime(),
      refreshToken: newRefreshToken,
      error: undefined, // Clear any previous errors
    };
  } catch (error) {
    console.error('[Token Refresh] Error refreshing access token:', error);

    // Mark the token with refresh error
    return {
      ...token,
      error: 'RefreshAccessTokenError',
    };
  }
}

async function exchangeGoogleCredential(
  idToken: string,
  acceptTerms: boolean,
  rememberMe = false,
): Promise<User> {
  const raw =
    process.env.BACKEND_URL ||
    process.env.NEXT_PUBLIC_API_BASE_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    '';

  if (!raw) {
    throw new GoogleAuthError(
      'Google sign-in is not configured.',
      'configuration',
    );
  }

  let baseUrl = raw.trim();
  if (!baseUrl.startsWith('http://') && !baseUrl.startsWith('https://')) {
    baseUrl = `https://${baseUrl}`;
  }
  const baseWithoutTrailingSlash = baseUrl.replace(/\/+$/, '');
  const apiBase = baseWithoutTrailingSlash.endsWith('/v1')
    ? baseWithoutTrailingSlash
    : `${baseWithoutTrailingSlash}/v1`;
  const endpoint = new URL('auth/google', `${apiBase}/`).href;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  let response: Response;
  let responseData: LoginResponsePayload;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ idToken, acceptTerms, rememberMe }),
      cache: 'no-store',
      signal: controller.signal,
    });
    const body = await response.text();
    responseData = body
      ? (JSON.parse(body) as LoginResponsePayload)
      : {};
  } catch (error) {
    throw new GoogleAuthError(
      error instanceof Error && error.name === 'AbortError'
        ? 'Google sign-in service timed out.'
        : 'Google sign-in service could not be reached.',
      'service',
    );
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    const nestedData =
      typeof responseData.data === 'object' && responseData.data !== null
        ? (responseData.data as Record<string, unknown>)
        : undefined;
    const errorBody =
      typeof responseData.error === 'object' && responseData.error !== null
        ? (responseData.error as Record<string, unknown>)
        : undefined;
    const errorCode =
      responseData.code ??
      (typeof nestedData?.code === 'string' ? nestedData.code : undefined) ??
      (typeof errorBody?.code === 'string' ? errorBody.code : undefined);
    const responseMessages = [
      responseData.message,
      nestedData?.message,
      errorBody?.message,
    ].filter((value): value is string => typeof value === 'string');
    const requiresTerms =
      errorCode === 'GOOGLE_TERMS_REQUIRED' ||
      (response.status === 400 &&
        responseMessages.some(message =>
          /accept(?:ing)? the terms/i.test(message),
        ));
    if (requiresTerms) {
      throw new GoogleTermsRequiredError();
    }
    const failure: GoogleAuthFailure =
      response.status === 401 || response.status === 403
        ? 'identity'
        : response.status >= 500
          ? 'service'
          : 'unknown';
    throw new GoogleAuthError(
      'Google sign-in was rejected by the authentication service.',
      failure,
      response.status,
    );
  }

  const authData = responseData.data;
  const authUser = authData?.user;
  const roleData = authData?.roles;
  const expiration = authData?.expiresAt
    ? new Date(authData.expiresAt).getTime()
    : Number.NaN;

  if (
    !authData ||
    typeof authUser?.id !== 'string' ||
    typeof authUser.email !== 'string' ||
    typeof authData.accessToken !== 'string' ||
    !authData.accessToken ||
    !Number.isFinite(expiration) ||
    typeof roleData?.role !== 'string'
  ) {
    throw new GoogleAuthError(
      'Google sign-in returned incomplete account information.',
      'service',
    );
  }

  const role = roleData.role as Role;
  const roles = Array.isArray(roleData.roles)
    ? (roleData.roles.filter((value): value is Role => typeof value === 'string') as Role[])
    : [role];
  const permissions = Array.isArray(roleData.permissions)
    ? (roleData.permissions.filter(
        (value): value is Permission => typeof value === 'string',
      ) as Permission[])
    : [];

  return {
    id: authUser.id,
    email: authUser.email,
    username: typeof authUser.username === 'string' ? authUser.username : '',
    firstName: typeof authUser.firstName === 'string' ? authUser.firstName : null,
    lastName: typeof authUser.lastName === 'string' ? authUser.lastName : null,
    role,
    roles,
    permissions,
    isEmailVerified: authUser.isEmailVerified === true,
    mfaSetupRequired: authUser.mfaSetupRequired === true,
    careerStage:
      authUser.careerStage === 'student' ||
      authUser.careerStage === 'postgraduate' ||
      authUser.careerStage === 'professional'
        ? authUser.careerStage
        : null,
    healthcareField:
      typeof authUser.healthcareField === 'string' ? authUser.healthcareField : null,
    studyYear: typeof authUser.studyYear === 'number' ? authUser.studyYear : null,
    yearOfExperience:
      typeof authUser.yearOfExperience === 'number' ? authUser.yearOfExperience : null,
    specialization:
      typeof authUser.specialization === 'string' ? authUser.specialization : null,
    accessToken: authData.accessToken,
    refreshToken:
      typeof authData.refreshToken === 'string' ? authData.refreshToken : '',
    accessTokenExpires: expiration,
  };
}

export const authOptions: NextAuthOptions = {
  // Debug mode is too verbose for typical development; enable only when debugging auth specifically
  debug: false,
  providers: [
    // Credentials Provider
    CredentialsProvider({
      name: 'Credentials',
      credentials: {
        identifier: { label: 'Email or Username', type: 'text' },
        password: { label: 'Password', type: 'password' },
        twoFactorToken: { label: 'Authenticator code', type: 'text' },
        rememberMe: { label: 'Keep me signed in', type: 'text' },
      },
      async authorize(credentials) {
        if (!credentials?.identifier || !credentials?.password) {
          console.error('Missing credentials');
          return null;
        }

        // Prefer explicit BACKEND_URL, fall back to public envs
        const raw =
          process.env.BACKEND_URL ||
          process.env.NEXT_PUBLIC_API_BASE_URL ||
          process.env.NEXT_PUBLIC_API_URL ||
          '';
        
        if (!raw) {
          throw new Error(
            'Sign-in is temporarily unavailable because the authentication service is not configured.'
          );
        }
        
        let validBase = raw.trim();
        if (!validBase.startsWith('http://') && !validBase.startsWith('https://')) {
          validBase = `https://${validBase}`;
        }
        const normalizedBase = validBase.replace(/\/+$/, '').endsWith('/v1')
          ? validBase.replace(/\/+$/, '')
          : `${validBase.replace(/\/+$/, '')}/v1`;
        let loginUrl: string;
        try {
          loginUrl = new URL('auth/login', `${normalizedBase}/`).href;
        } catch (error) {
          console.error('Failed to construct login URL:', error);
          throw new Error('Sign-in is temporarily unavailable. Please try again later.');
        }

        const loginBody = {
          password: credentials.password,
          ...(credentials.twoFactorToken
            ? { twoFactorToken: credentials.twoFactorToken }
            : {}),
          rememberMe: credentials.rememberMe === 'true',
          ...(String(credentials.identifier).includes('@')
            ? { email: credentials.identifier }
            : { username: credentials.identifier }),
        };

        const timeoutValue = process.env.AUTH_BACKEND_TIMEOUT_MS;
        const timeoutMs =
          timeoutValue === undefined ? 30000 : Number(timeoutValue);
        if (
          !Number.isInteger(timeoutMs) ||
          timeoutMs < 1000 ||
          timeoutMs > 30000
        ) {
          throw new Error(
            'AUTH_BACKEND_TIMEOUT_MS must be an integer between 1000 and 30000.',
          );
        }
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), timeoutMs);

        try {
          const response = await fetch(loginUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify(loginBody),
            signal: controller.signal,
          });

          const text = await response.text();
          clearTimeout(timeout);

          let responseData: LoginResponsePayload = {};
          try {
            responseData = text ? (JSON.parse(text) as LoginResponsePayload) : {};
          } catch {
            // keep raw text if not JSON
            responseData = { raw: text };
          }

          if (!response.ok) {
            console.error('Backend authentication failed with status:', response.status);

            if (response.status === 429) {
              throw new AuthError(
                AUTH_ERROR_MESSAGES[AuthErrorCode.RATE_LIMIT_EXCEEDED],
                AuthErrorCode.RATE_LIMIT_EXCEEDED,
                response.status
              );
            }
            if (response.status === 423) {
              throw new AuthError(
                AUTH_ERROR_MESSAGES[AuthErrorCode.ACCOUNT_LOCKED],
                AuthErrorCode.ACCOUNT_LOCKED,
                response.status
              );
            }
            if (response.status >= 500) {
              throw new AuthError(
                AUTH_ERROR_MESSAGES[AuthErrorCode.SERVICE_UNAVAILABLE],
                AuthErrorCode.SERVICE_UNAVAILABLE,
                response.status
              );
            }

            const errorMessage =
              typeof responseData.message === 'string'
                ? responseData.message
                : response.status === 401
                  ? 'Invalid username/email or password.'
                  : 'Could not sign in. Check the details and try again.';
            let errorCode: AuthErrorCode = AuthErrorCode.INVALID_CREDENTIALS;

            if (/two-factor.*required|multi-factor.*required/i.test(errorMessage)) {
              errorCode = AuthErrorCode.MFA_REQUIRED;
            } else if (/invalid.*two-factor|invalid.*authenticator/i.test(errorMessage)) {
              errorCode = AuthErrorCode.INVALID_MFA_CODE;
            } else
            switch (errorMessage) {
              case AUTH_ERROR_MESSAGES[AuthErrorCode.INVALID_CREDENTIALS]:
                errorCode = AuthErrorCode.INVALID_CREDENTIALS;
                break;
              case AUTH_ERROR_MESSAGES[AuthErrorCode.ACCOUNT_LOCKED]:
                errorCode = AuthErrorCode.ACCOUNT_LOCKED;
                break;
              case AUTH_ERROR_MESSAGES[AuthErrorCode.EMAIL_NOT_VERIFIED]:
                errorCode = AuthErrorCode.EMAIL_NOT_VERIFIED;
                break;
              case AUTH_ERROR_MESSAGES[AuthErrorCode.TOKEN_EXPIRED]:
                errorCode = AuthErrorCode.TOKEN_EXPIRED;
                break;
              case AUTH_ERROR_MESSAGES[AuthErrorCode.INVALID_TOKEN]:
                errorCode = AuthErrorCode.INVALID_TOKEN;
                break;
              case AUTH_ERROR_MESSAGES[AuthErrorCode.INSUFFICIENT_PERMISSIONS]:
                errorCode = AuthErrorCode.INSUFFICIENT_PERMISSIONS;
                break;
              case AUTH_ERROR_MESSAGES[AuthErrorCode.RATE_LIMIT_EXCEEDED]:
                errorCode = AuthErrorCode.RATE_LIMIT_EXCEEDED;
                break;
              case AUTH_ERROR_MESSAGES[AuthErrorCode.MFA_REQUIRED]:
                errorCode = AuthErrorCode.MFA_REQUIRED;
                break;
              case AUTH_ERROR_MESSAGES[AuthErrorCode.INVALID_MFA_CODE]:
                errorCode = AuthErrorCode.INVALID_MFA_CODE;
                break;
              case AUTH_ERROR_MESSAGES[AuthErrorCode.SESSION_EXPIRED]:
                errorCode = AuthErrorCode.SESSION_EXPIRED;
                break;
              case AUTH_ERROR_MESSAGES[AuthErrorCode.CSRF_TOKEN_INVALID]:
                errorCode = AuthErrorCode.CSRF_TOKEN_INVALID;
                break;
              case AUTH_ERROR_MESSAGES[AuthErrorCode.PASSWORD_CONFIRMATION_REQUIRED]:
                errorCode = AuthErrorCode.PASSWORD_CONFIRMATION_REQUIRED;
                break;
              default:
                // For any other unexpected errors from backend
                errorCode = AuthErrorCode.INVALID_CREDENTIALS;
                break;
            }

            throw new AuthError(errorMessage, errorCode, response.status);
          }

          const user = responseData.data?.user;
          const accessToken = responseData.data?.accessToken;
          const refreshToken = responseData.data?.refreshToken;
          const expiresAt = responseData.data?.expiresAt; // Extract expires_at

          if (!user || !accessToken || !expiresAt) {
            console.error('Unexpected backend response shape for login:', responseData);
            throw new Error('Authentication failed: Invalid user data received from backend.');
          }

          const roles = responseData.data?.roles;
          
          const userObj: User = {
            id: (user?.id as string) || '',
            email: (user?.email as string) || '',
            firstName: (user?.firstName as string | null) || null,
            lastName: (user?.lastName as string | null) || null,
            username: (user?.username as string) || '',
            role: (roles?.role as unknown as Role) || (user?.role as unknown as Role) || Role.guest,
            roles: (roles?.roles as Role[]) || (user?.roles as Role[]) || (user?.role ? [(user.role as unknown as Role)] : []),
            isEmailVerified: (user?.isEmailVerified as boolean) || false,
            mfaSetupRequired: user?.mfaSetupRequired === true,
            careerStage:
              user?.careerStage === 'student' ||
              user?.careerStage === 'postgraduate' ||
              user?.careerStage === 'professional'
                ? user.careerStage
                : null,
            healthcareField:
              typeof user?.healthcareField === 'string' ? user.healthcareField : null,
            studyYear: typeof user?.studyYear === 'number' ? user.studyYear : null,
            yearOfExperience:
              typeof user?.yearOfExperience === 'number' ? user.yearOfExperience : null,
            specialization:
              typeof user?.specialization === 'string' ? user.specialization : null,
            permissions: ((roles?.permissions as string[]) || (user?.permissions as string[]) || []) as unknown as Permission[],
            accessToken: accessToken,
            refreshToken: refreshToken || '',
            accessTokenExpires: new Date(expiresAt as string).getTime(),
          };

          return userObj;
        } catch (err) {
          clearTimeout(timeout);
          if (isAbortError(err)) {
            console.error('Authorize error: request to backend timed out after', timeoutMs, 'ms');
            throw new AuthError(
              AUTH_ERROR_MESSAGES[AuthErrorCode.REQUEST_TIMEOUT],
              AuthErrorCode.REQUEST_TIMEOUT,
              408,
            );
          } else {
            console.error('Authorize error calling backend:', err);
          }
          if (err instanceof AuthError) {
            throw err;
          }
          if (err instanceof TypeError) {
            throw new AuthError(
              AUTH_ERROR_MESSAGES[AuthErrorCode.SERVICE_UNAVAILABLE],
              AuthErrorCode.SERVICE_UNAVAILABLE,
              503,
            );
          }
          throw new Error(
            err instanceof Error
              ? err.message
              : 'An unexpected error occurred during authentication.'
          );
        }
      },
    }),

    CredentialsProvider({
      id: 'google-consent',
      name: 'Google account consent',
      credentials: {
        acceptTerms: { label: 'Accept terms', type: 'text' },
      },
      async authorize(credentials, request) {
        if (credentials?.acceptTerms !== 'true') {
          throw new Error('Accept the Terms of Service and Privacy Policy to continue.');
        }

        const cookieHeader = request.headers?.cookie ?? '';
        const pendingToken = getCookieValue(cookieHeader, GOOGLE_PENDING_TOKEN_COOKIE);

        if (!pendingToken) {
          throw new Error('Your Google sign-up session expired. Please try again.');
        }

        const rememberMe =
          getCookieValue(cookieHeader, GOOGLE_PENDING_REMEMBER_COOKIE) === '1';
        try {
          return await exchangeGoogleCredential(
            decodeURIComponent(pendingToken),
            true,
            rememberMe,
          );
        } finally {
          await clearGoogleFlowCookies();
        }
      },
    }),

    // Google Provider
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID || '',
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
      authorization: {
        params: {
          prompt: 'select_account',
          response_type: 'code',
        },
      },
    }),
  ],

  callbacks: {
    async signIn({ user, account }) {
      if (account?.provider !== 'google') {
        if (account?.provider === 'google-consent') {
          await clearGoogleFlowCookies();
        }
        return true;
      }

      if (!account.id_token) {
        return '/login?error=google-signin-failed&reason=identity';
      }

      const cookieStore = await cookies();
      const rememberMe =
        cookieStore.get(GOOGLE_REMEMBER_DEVICE_COOKIE)?.value === '1';

      try {
        const authenticatedUser = await exchangeGoogleCredential(
          account.id_token,
          false,
          rememberMe,
        );
        Object.assign(user, authenticatedUser);
        await clearGoogleFlowCookies();
        return true;
      } catch (error) {
        if (error instanceof GoogleTermsRequiredError) {
          cookieStore.set(
            GOOGLE_PENDING_TOKEN_COOKIE,
            account.id_token,
            {
              httpOnly: true,
              secure: process.env.NODE_ENV === 'production',
              sameSite: 'lax',
              path: '/api/auth',
              maxAge: 10 * 60,
            },
          );
          cookieStore.set(
            GOOGLE_PENDING_REMEMBER_COOKIE,
            rememberMe ? '1' : '0',
            {
              httpOnly: true,
              secure: process.env.NODE_ENV === 'production',
              sameSite: 'lax',
              path: '/api/auth',
              maxAge: 10 * 60,
            },
          );
          cookieStore.set(GOOGLE_REMEMBER_DEVICE_COOKIE, '', {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'lax',
            path: '/api/auth',
            maxAge: 0,
          });
          return '/google-consent';
        }
        await clearGoogleFlowCookies();
        const failure =
          error instanceof GoogleAuthError ? error.failure : 'unknown';
        const status =
          error instanceof GoogleAuthError ? error.status : undefined;
        console.error('[NextAuth] Google account exchange failed:', {
          failure,
          status,
        });
        return `/login?error=google-signin-failed&reason=${failure}`;
      }
    },

    async jwt({ token, user, account, trigger, session }): Promise<JWT> {
      if (trigger === 'update' && session?.user) {
        const updatedUser = session.user;
        if (
          updatedUser.careerStage === 'student' ||
          updatedUser.careerStage === 'postgraduate' ||
          updatedUser.careerStage === 'professional' ||
          updatedUser.careerStage === null
        ) {
          token.careerStage = updatedUser.careerStage;
        }
        if (
          typeof updatedUser.healthcareField === 'string' ||
          updatedUser.healthcareField === null
        ) {
          token.healthcareField = updatedUser.healthcareField;
        }
        if (
          typeof updatedUser.studyYear === 'number' ||
          updatedUser.studyYear === null
        ) {
          token.studyYear = updatedUser.studyYear;
        }
        if (
          typeof updatedUser.yearOfExperience === 'number' ||
          updatedUser.yearOfExperience === null
        ) {
          token.yearOfExperience = updatedUser.yearOfExperience;
        }
        if (
          typeof updatedUser.specialization === 'string' ||
          updatedUser.specialization === null
        ) {
          token.specialization = updatedUser.specialization;
        }
        if (typeof updatedUser.mfaSetupRequired === 'boolean') {
          token.mfaSetupRequired = updatedUser.mfaSetupRequired;
        }
        if (typeof updatedUser.accessToken === 'string') {
          token.accessToken = updatedUser.accessToken;
        }
        if (typeof updatedUser.refreshToken === 'string') {
          token.refreshToken = updatedUser.refreshToken;
        }
        if (typeof updatedUser.accessTokenExpires === 'number') {
          token.accessTokenExpires = updatedUser.accessTokenExpires;
        }
        return token;
      }

      if (account && user) {
        const sessionUser = user as User;
        const normalizedRoles = getSafeRoles(
          sessionUser.roles ?? user.role ?? [],
          (user.role as Role) || Role.guest,
        );
        return {
          ...token,
          id: user.id,
          role: user.role as Role,
          roles: normalizedRoles.length > 0 ? normalizedRoles : [(user.role as Role) || Role.guest],
          accessToken: sessionUser.accessToken || '',
          permissions: sessionUser.permissions || [],
          accessTokenExpires: sessionUser.accessTokenExpires || Date.now() + 24 * 60 * 60 * 1000,
          refreshToken: sessionUser.refreshToken ?? '',
          firstName: sessionUser.firstName,
          lastName: sessionUser.lastName,
          mfaSetupRequired: sessionUser.mfaSetupRequired === true,
          careerStage: sessionUser.careerStage,
          healthcareField: sessionUser.healthcareField,
          studyYear: sessionUser.studyYear,
          yearOfExperience: sessionUser.yearOfExperience,
          specialization: sessionUser.specialization,
          error: undefined,
        };
      }

      // If no access token expiration is set, return token as-is
      if (!token.accessTokenExpires) {
        return token;
      }

      // If the token already has a terminal error AND no refresh token left,
      // do NOT attempt another refresh — just propagate the error.
      if (
        token.error === 'RefreshAccessTokenError' &&
        !token.refreshToken
      ) {
        return token;
      }

      // Return previous token if the access token has not expired yet
      // Refresh 5 minutes before expiry to avoid edge cases
      const refreshBuffer = 5 * 60 * 1000; // 5 minutes
      const timeUntilExpiry = (token.accessTokenExpires as number) - Date.now();
      
      if (
        typeof token.accessTokenExpires === 'number' &&
        timeUntilExpiry > refreshBuffer
      ) {
        return token;
      }

      console.warn('[JWT Callback] Token expiring soon or expired, attempting refresh...');

      // If token has expired or is about to expire, try to refresh it
      if (token.refreshToken) {
        const refreshedToken = await refreshAccessToken(token);

        // If refresh succeeded (no error), return the new token
        if (!refreshedToken.error) {
          return refreshedToken;
        }

        // If refresh failed but we still have a valid access token, keep using it
        if (
          token.accessToken &&
          token.accessTokenExpires &&
          Date.now() < token.accessTokenExpires
        ) {
          return token;
        }
      }

      console.error('[JWT Callback] Token refresh failed and no valid token available, marking as error');
      // If we get here, both refresh and current token are invalid
      return {
        ...token,
        accessToken: '',
        refreshToken: '',
        accessTokenExpires: 0,
        error: 'TokenExpiredError',
      } as unknown as JWT;
    },

    async session({ session, token }) {
      // If token has a refresh error, create an invalid session that will force re-auth
      if (token.error === 'RefreshAccessTokenError' || token.error === 'TokenExpiredError') {
        // Return a session with error flag instead of null
        return {
          ...session,
          error: token.error,
          user: {
            ...session.user,
            accessToken: '',
            accessTokenExpires: 0, // Expired
          },
        };
      }

      // Check if session is being returned after sign-out (no access token)
      if (!token.accessToken) {
        return {
          ...session,
          error: 'NoAccessToken',
          user: {
            ...session.user,
            accessToken: '',
            accessTokenExpires: 0,
          },
        };
      }

      // Send properties to the client, such as an access_token from a provider.
      session.user.accessToken = (token.accessToken as string) || '';
      session.user.accessTokenExpires = (token.accessTokenExpires as number) || Date.now();
      session.user.refreshToken = (token.refreshToken as string) || '';
      session.error = typeof token.error === 'string' ? token.error : undefined;
      session.user.id = (token.id as string) || '';
      session.user.role = (token.role as Role) || Role.guest;
      session.user.roles = getSafeRoles(token.roles ?? token.role ?? session.user.role, session.user.role);
      session.user.permissions = (token.permissions as string[]) || [];
      session.user.firstName = (token.firstName as string) || '';
      session.user.lastName = (token.lastName as string) || '';
      session.user.careerStage =
        token.careerStage === 'student' ||
        token.careerStage === 'postgraduate' ||
        token.careerStage === 'professional'
          ? token.careerStage
          : null;
      session.user.healthcareField =
        typeof token.healthcareField === 'string' ? token.healthcareField : null;
      session.user.studyYear =
        typeof token.studyYear === 'number' ? token.studyYear : null;
      session.user.yearOfExperience =
        typeof token.yearOfExperience === 'number' ? token.yearOfExperience : null;
      session.user.specialization =
        typeof token.specialization === 'string' ? token.specialization : null;
      session.user.mfaSetupRequired = token.mfaSetupRequired === true;
      return session;
    },



    async redirect({ url, baseUrl }) {
      try {
        if (!baseUrl) {
          return '/dashboard';
        }
        let validBase = baseUrl.trim();
        if (!validBase.startsWith('http://') && !validBase.startsWith('https://')) {
          validBase = `https://${validBase}`;
        }
        if (url && url.startsWith('/')) return `${validBase}${url}`;
        if (url) {
          let validUrl = url.trim();
          if (!validUrl.startsWith('http://') && !validUrl.startsWith('https://')) {
            validUrl = `https://${validUrl}`;
          }
          if (new URL(validUrl).origin === new URL(validBase).origin) return url;
        }
        return new URL('/dashboard', validBase).toString();
      } catch {
        return '/dashboard';
      }
    },
  },

  pages: {
    signIn: '/login',
    error: '/error',
  },

  session: {
    strategy: 'jwt',
    maxAge: 30 * 24 * 60 * 60, // 30 days
    updateAge: 24 * 60 * 60, // 24 hours - how frequently to extend session
  },

  jwt: {
    maxAge: 30 * 24 * 60 * 60, // 30 days - matches session maxAge
  },

};
