import { signIn, signOut, type SignInResponse } from 'next-auth/react';
import { apiService } from '@/features/auth/services/apiClient'; // Use the centralized apiClient
import { useAuthStore } from '@/features/auth/store/useAuthStore'; // Import useAuthStore
import {
  LoginDTO,
  RegisterResponse,
  RegisterDTO,
  User,
  AuthSessionUser,
  GetRolesResponse,
} from '@/shared/types/authInterface';
import { ApiResponse, Session } from '@/shared/types';
import { hasPermission, hasAnyPermission, Role } from '@/lib/auth/roles';
import { getSafeRoles } from '@/shared/enums/role.enum';
import { offlineService } from '@/lib/core/offline/offlineService';
import { lockOfflineVault } from '@/lib/core/offline/offlineVault';

type GenericRecord = Record<string, unknown>;

class AuthService {
  private static instance: AuthService;

  private constructor() {
    // Interceptors are now handled by apiService
    // this.setupInterceptors();
    // this.setupUnauthenticatedInterceptors();
  }

  static getInstance(): AuthService {
    if (!AuthService.instance) {
      AuthService.instance = new AuthService();
    }
    return AuthService.instance;
  }

  // Remove setupInterceptors as apiService handles interceptors
  // private setupInterceptors(): void {
  //   this.axiosInstance.interceptors.request.use(
  //     async (config) => {
  //       const session = await getSession();
  //       const token = session?.user?.accessToken;
  //       if (token) {
  //         config.headers = (config.headers || {}) as import('axios').AxiosRequestHeaders;
  //         config.headers.Authorization = `Bearer ${token}`;
  //       }
  //       return config;
  //     },
  //     (error) => Promise.reject(error)
  //   );

  //   this.axiosInstance.interceptors.response.use(
  //     (response) => response,
  //     async (error) => {
  //       return Promise.reject(error);
  //     }
  //   );
  // }

  // Remove setupUnauthenticatedInterceptors as apiService handles interceptors
  // private setupUnauthenticatedInterceptors(): void {
  //   // Similar interceptor setup for unauthenticatedAxiosInstance if needed
  // }

  async login(
    credentials: LoginDTO & { twoFactorToken?: string }
  ): Promise<SignInResponse | undefined> {
    try {
      const identifier = credentials.identifier || credentials.email;
      const result = await signIn('credentials', {
        identifier,
        password: credentials.password,
        twoFactorToken: credentials.twoFactorToken,
        rememberMe: credentials.rememberMe ?? false,
        redirect: false,
      });

      return result;
    } catch (error) {
      throw error;
    }
  }

  async register(registerData: RegisterDTO): Promise<RegisterResponse> {
    // Use apiService for registration, as it's an unauthenticated endpoint initially
    const response = await apiService.post<RegisterResponse>('/auth/register', registerData);
    return response.data;
  }

  async logout(): Promise<void> {
    try {
      const userId = useAuthStore.getState().user?.id;
      if (userId) {
        lockOfflineVault(userId);
        try {
          await offlineService.clearUserOfflineContent(userId);
        } catch (error) {
          console.error('[AuthService] Failed to clear this user’s offline study cache:', error);
          offlineService.clearActiveOfflineUserId(userId);
        }
      }

      // Do not block local sign-out on a slow or sleeping backend.
      void apiService.post('/auth/sessions/logout', {}).catch(error => {
        console.warn('[AuthService] Backend logout failed:', error);
      });

      // Clear auth store state
      useAuthStore.getState().clearUser();

      try {
        await Promise.race([
          signOut({ redirect: false }),
          new Promise((_, reject) => 
            setTimeout(() => reject(new Error('SignOut timeout')), 2000)
          )
        ]);
        console.warn('[AuthService] signOut completed');
      } catch (signOutError) {
        console.warn('[AuthService] signOut timed out or failed:', signOutError);
      }
      window.location.href = '/login';
    } catch (error) {
      console.error('Logout error:', error);
      // Fallback: force redirect to login page
      window.location.href = '/login';
    }
  }

  async getAccessToken(): Promise<string | null> {
    // Get token directly from Zustand store (synced by AuthSynchronizer)
    const user = useAuthStore.getState().user;
    return user?.accessToken || null;
  }

  async getSessionUser(): Promise<AuthSessionUser | null> {
    // Get user directly from Zustand store (synced by AuthSynchronizer)
    const user = useAuthStore.getState().user;
    if (!user) return null;
    
    return {
      id: user.id,
      email: user.email,
      username: user.username,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role,
      roles: user.roles || [],
      permissions: user.permissions || [],
      isEmailVerified: user.isEmailVerified,
      accessToken: user.accessToken,
    };
  }

  async verifyEmail(token: string): Promise<ApiResponse<GenericRecord>> {
    const response = await apiService.post<ApiResponse<GenericRecord>>(
      '/auth/security/email/verify',
      { token }
    );
    return response.data;
  }

  async forgotPassword(email: string): Promise<ApiResponse<GenericRecord>> {
    const response = await apiService.post<ApiResponse<GenericRecord>>(
      '/auth/security/recovery/initiate',
      {
        email,
      }
    );
    return response.data;
  }

  async resetPassword(token: string, newPassword: string): Promise<ApiResponse<GenericRecord>> {
    const response = await apiService.post<ApiResponse<GenericRecord>>(
      '/auth/security/recovery/verify',
      {
        token,
        newPassword,
      }
    );
    return response.data;
  }

  async resendVerificationEmail(email: string): Promise<ApiResponse<GenericRecord>> {
    const response = await apiService.post<ApiResponse<GenericRecord>>(
      '/auth/security/email/resend-request',
      { email }
    );
    return response.data;
  }

  /**
   * Gets all available roles and their permissions from the backend.
   * @returns A promise that resolves to the GetRolesResponse.
   */
  async getRoles(): Promise<GetRolesResponse> {
    // Lazy import to avoid edge runtime issues with middleware
    const { apiService: apiSvc } = await import('@/features/auth/services/apiClient');
    const response = await apiSvc.get<{ data: GetRolesResponse }>('/security/rbac/roles');
    return response.data.data;
  }

  // RBAC related methods
  hasPermission(permission: string): boolean {
    const user = useAuthStore.getState().user;
    if (!user) return false;
    return hasPermission(user.role, permission as never);
  }

  hasAnyPermission(permissions: string[]): boolean {
    const user = useAuthStore.getState().user;
    if (!user) return false;
    return hasAnyPermission(user.role, permissions as never);
  }

  /**
   * Check if user has a specific role or any of the required roles.
   * Checks against all user roles (stored in user.roles array)
   * @param requiredRoles - A single role string or array of role strings to check
   * @returns true if user has any of the required roles, false otherwise
   */
  hasRole(requiredRoles: string | string[]): boolean {
    const user = useAuthStore.getState().user;
    if (!user) return false;

    const rolesArray = Array.isArray(requiredRoles) ? requiredRoles : [requiredRoles];
    const userRoles = getSafeRoles(user.roles ?? user.role ?? [], [Role.guest]);

    return rolesArray.some(role => userRoles.includes(role as Role));
  }

  // New method to get user profile from backend
  async getProfile(): Promise<User> {
    const response = await apiService.get<User>('/users/profile');
    return response.data;
  }

  // New method to update user profile
  async updateProfile(data: Partial<User>): Promise<User> {
    const response = await apiService.patch<User>('/users/profile', data);
    return response.data;
  }

  // New method to change password
  async changePassword(
    currentPassword: string,
    newPassword: string,
    confirmPassword: string
  ): Promise<void> {
    await apiService.put('/auth/security/password', {
      currentPassword,
      newPassword,
      confirmPassword,
    });
  }

  // New method to setup 2FA
  async setupTwoFactorAuth(): Promise<{ secret: string; qrCode: string }> {
    const response = await apiService.post<{ secret: string; qrCode: string }>(
      '/auth/security/2fa/setup'
    );
    return response.data;
  }

  async verifyTwoFactorAuth(
    token: string
  ): Promise<{ auth?: { accessToken: string; refreshToken: string; expiresAt: string } }> {
    const response = await apiService.post<{
      valid: boolean;
      auth?: { accessToken: string; refreshToken: string; expiresAt: string };
    }>(
      '/auth/security/2fa/verify',
      { token }
    );
    if (!response.data.valid) {
      throw new Error('The authenticator code is incorrect.');
    }
    return response.data;
  }

  async disableTwoFactorAuth(token: string): Promise<void> {
    await apiService.post('/auth/security/2fa/disable', { token });
  }

  // New method to generate backup codes
  async generateBackupCodes(): Promise<{ backupCodes: string[] }> {
    const response = await apiService.post<{ backupCodes: string[] }>(
      '/auth/security/backup-codes/generate'
    );
    return response.data;
  }

  // New method to get security settings
  async getSecuritySettings(): Promise<{ twoFactorEnabled: boolean }> {
    const response = await apiService.get<{ twoFactorEnabled: boolean }>(
      '/auth/security/settings'
    );
    return response.data;
  }

  // New method to update security settings
  async updateSecuritySettings(data: GenericRecord): Promise<GenericRecord> {
    const response = await apiService.put<GenericRecord>('/auth/security/settings', data);
    return response.data;
  }

  // New method to get all sessions for the current user
  async getSessions(): Promise<Session[]> {
    const response = await apiService.get<Session[]>('/auth/sessions');
    return response.data;
  }

  // New method to revoke a specific session
  async revokeSession(sessionId: string): Promise<void> {
    await apiService.delete(`/auth/sessions/${sessionId}`);
  }

  // New method to revoke all sessions
  async revokeAllSessions(): Promise<void> {
    await apiService.post('/auth/sessions/revoke-all');
  }

  // New method to create a guest session
  async createguestSession(): Promise<GenericRecord> {
    const response = await apiService.post<GenericRecord>('/guest-sessions');
    return response.data;
  }

  // New method to convert a guest session to a full user
  async convertguestSession(data: GenericRecord): Promise<GenericRecord> {
    const response = await apiService.post<GenericRecord>('/auth/guest/convert', data);
    return response.data;
  }

  // New method to validate a guest session
  async validateguestSession(): Promise<GenericRecord> {
    const response = await apiService.get<GenericRecord>('/auth/guest/validate');
    return response.data;
  }
}

export const authService = AuthService.getInstance();
