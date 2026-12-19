import { FormField } from './FormField';
import React, { useState } from 'react';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { getAuthErrorDetails } from '@/features/auth/services/authErrors';

export const LoginForm: React.FC = () => {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const result = await login(email, password);

      if (result?.error) {
        setError(getAuthErrorDetails(result.error).message);
      }
    } catch (err: unknown) {
      setError(getAuthErrorDetails(err, 'Sign-in could not be confirmed. Please retry.').message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <FormField
        label="Email"
        type="email"
        id="email"
        value={email}
        onChange={e => setEmail(e.target.value)}
        required
        error={error ?? undefined}
      />

      <FormField
        label="Password"
        type="password"
        id="password"
        value={password}
        onChange={e => setPassword(e.target.value)}
        required
      />

      {error && <div className="text-red-500 text-sm">{error}</div>}

      <button
        type="submit"
        disabled={loading}
        className="w-full flex justify-center py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 disabled:opacity-50"
      >
        {loading ? 'Logging in...' : 'Login'}
      </button>
    </form>
  );
};
