import { useQuery } from '@tanstack/react-query';
import { accountApi, AccountApiError, type AccountMe, type AccountQuota } from './api';
import { useAccountAuth } from './auth';

/** The avatar and account panels share the same session, selected organization and query cache. */
export function useAccountProfile(sessionId: string) {
  const { getAccessToken, preferredTenant: preferred } = useAccountAuth();
  const request = async <T,>(path: string, tenant?: string, init?: RequestInit): Promise<T> => {
    const token = await getAccessToken();
    if (!token) throw new Error('登录状态已过期，请重新登录。');
    return accountApi<T>(path, token, tenant, init);
  };
  const meQuery = useQuery({
    queryKey: ['studio-account', sessionId, 'me', preferred], retry: false,
    queryFn: async () => {
      if (preferred) {
        try { return await request<AccountMe>('/v1/me', preferred); }
        catch (error) { if (!(error instanceof AccountApiError) || error.status !== 403) throw error; }
      }
      return request<AccountMe>('/v1/me');
    },
  });
  const me = meQuery.data;
  const organizations = me?.organizations ?? [];
  const org = organizations.find(item => item.id === preferred)
    ?? organizations.find(item => item.id === me?.selected_organization) ?? organizations[0];
  const tenant = org?.id;
  const quota = useQuery({
    queryKey: ['studio-account', sessionId, 'quota', tenant], retry: false, enabled: !!tenant,
    queryFn: () => request<{ tenant_id: string; plan: string; accounts: AccountQuota[] }>('/v1/quota', tenant),
  });
  return { request, meQuery, me, organizations, org, tenant, quota };
}
