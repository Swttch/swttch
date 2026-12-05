import { useAuthContext, useChatStreamContext } from '@/contexts';
import { LoadedMessageDto, getTextContent } from '../../../types';
import { LoginCta } from '../LoginCta';
import { CredentialSourceNotice } from './CredentialSourceNotice';
import { RegisteredKeyNotice } from './RegisteredKeyNotice';
import { useProjectAccount } from '@/hooks/queries/useProjectAccount';

interface Props {
  message: LoadedMessageDto;
}

/**
 * Renders the CLI's authentication-failure entry (401 / authentication_failed)
 * as a single line — a red status dot, the dimmed error text, and an inline
 * login CTA pushed to the right edge.
 *
 * Both the dot and the CTA read the state THIS entry describes, not the ambient
 * `loggedIn` alone: an auth check that predates the failure is stale, since
 * `claude auth status` keeps reporting a revoked token as logged in. Only a
 * check made after the failure can turn the line green.
 */
export function AuthErrorRenderer(props: Props) {
  const { message } = props;
  const { loggedIn, checkedAt } = useAuthContext();
  const { systemInit } = useChatStreamContext();

  const { accounts } = useProjectAccount();
  // The API key account the chat runs on, if it is one: then the key the CLI reports as
  // ANTHROPIC_API_KEY is the one this plugin passed, not one set in a file (#766).
  const running = accounts.selected ?? accounts.globalApiKey;
  const registeredKey = running && accounts.apiKeys?.some((n) => n.toLowerCase() === running.toLowerCase()) ? running : null;

  const failedAt = message.timestamp ? Date.parse(message.timestamp) : NaN;
  // An unparseable/absent timestamp cannot date the failure, so no auth check can
  // be shown to postdate it — fall back to the failure standing (dot stays red).
  const authFailedAt = Number.isNaN(failedAt) ? Infinity : failedAt;
  const resolved = loggedIn === true && checkedAt > authFailedAt;

  // `apiKeySource` names the credential the CLI authenticated with. "none" means it
  // used the stored login, which is what the user already assumes — naming it would
  // add noise without answering anything. Any other value means a key from the
  // environment or from settings won over the login, and THAT is the thing a signed-in
  // user cannot otherwise see (#446). Hidden once the failure is resolved, so a stale
  // entry further up the transcript stops giving advice about a fixed problem.
  const credentialSource = typeof systemInit?.apiKeySource === 'string' ? systemInit.apiKeySource : null;
  const showCredentialSource = !resolved && credentialSource !== null && credentialSource !== 'none';

  return (
    <div className="group pt-2 pb-4 px-6">
      <div className="flex items-center gap-3 flex-wrap text-text-primary text-[1rem] leading-relaxed">
        {/* Counted as a message like any other bullet — see `ToolWrapper`. */}
        <span data-message-bullet className={`${resolved ? 'text-green-500' : 'text-red-500 animate animate-pulse'} mt-[1px] text-[0.6923rem]`}>●</span>
        <span className="opacity-75 mr-auto">{getTextContent(message)}</span>
        <LoginCta authFailedAt={authFailedAt} />
      </div>
      {showCredentialSource &&
        (registeredKey && credentialSource === 'ANTHROPIC_API_KEY' ? (
          <RegisteredKeyNotice name={registeredKey} />
        ) : (
          <CredentialSourceNotice source={credentialSource} />
        ))}
    </div>
  );
}
