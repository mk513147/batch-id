import { authResultSchema, type LinkFlow } from '@batch-id/contracts';
import { apiRequest } from '../../lib/api-client.ts';

const post = (path: string, body: object = {}) =>
  apiRequest(`/api/auth/${path}`, authResultSchema, { method: 'POST', body });

export interface Credentials {
  email: string;
  password: string;
}

export const signIn = (credentials: Credentials) => post('sign-in', credentials);
export const signUp = (credentials: Credentials) => post('sign-up', credentials);
export const signOut = () => post('sign-out');
export const sendRecoveryEmail = (email: string) => post('recover', { email });
export const completeLink = (flow: LinkFlow, code: string) => post('link', { flow, code });
export const setPassword = (password: string) => post('password', { password });
