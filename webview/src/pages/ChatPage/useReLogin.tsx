import { useCallback, useState, type ReactNode } from 'react';
import { useAuthContext } from '@/contexts';
import { useNavigateToLogin } from '@/hooks';
import { useProjectAccount } from '@/hooks/queries/useProjectAccount';
import { ProjectAccountDialog } from './SessionHeader/AccountSwitcher/ProjectAccountDialog';

/**
 * Signing in again after the chat's login failed. A project running on its own subscription account
 * signs that account in (#766): the login page would only change the global login and leave the
 * project's one expired. Everyone else goes to the login page.
 *
 * The caller renders `dialog`.
 */
export function useReLogin(): { reLogin: () => void; dialog: ReactNode } {
  const navigateToLogin = useNavigateToLogin();
  const { refetch } = useAuthContext();
  const { accounts } = useProjectAccount();
  const [signingIn, setSigningIn] = useState<string | null>(null);
  const { selected } = accounts;
  const subscription = accounts.entries?.some(
    (e) => e.kind === 'subscription' && e.name.toLowerCase() === selected?.toLowerCase(),
  );

  const reLogin = useCallback(() => {
    if (selected && subscription) setSigningIn(selected);
    else navigateToLogin();
  }, [selected, subscription, navigateToLogin]);

  return {
    reLogin,
    dialog: signingIn && (
      <ProjectAccountDialog
        name={signingIn}
        onClose={() => {
          setSigningIn(null);
          void refetch();
        }}
      />
    ),
  };
}
