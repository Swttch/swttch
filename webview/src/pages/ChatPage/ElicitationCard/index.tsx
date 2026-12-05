import { useId, useState } from 'react';
import toast from 'react-hot-toast';
import { useTranslation } from '@/i18n';
import { Select } from '@/components/Select';
import { getAdapter } from '@/adapters';
import { ElicitationAction } from '@/shared';
import type { PendingElicitation } from '@/hooks/usePendingElicitation';
import { defaultValues, elicitationFields, readForm, type ElicitationField, type ElicitationValues } from './fields';

interface Props {
  elicitation: PendingElicitation;
  onRespond: (action: ElicitationAction, content?: Record<string, unknown>) => void;
  /** In the composer's place (the classic chat) the card stands in the middle, where the composer did. */
  centered?: boolean;
}

const INPUT = 'w-full rounded-lg border border-border-default bg-surface-base px-2.5 py-1.5 text-[0.9rem] text-text-primary';
const QUIET = 'h-[1.9062rem] rounded-[0.5625rem] bg-text-primary/[0.12] px-[0.5625rem] text-[1rem] text-text-primary transition-colors hover:bg-text-primary/[0.2]';
const LEAD = 'h-[1.9062rem] rounded-[0.5625rem] bg-text-primary/[0.92] px-[0.5625rem] text-[1rem] text-text-inverse disabled:opacity-40';

/** Only a web address is opened: the address comes from an MCP server, not from this app. */
function webAddress(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol) ? value : null;
  } catch {
    return null;
  }
}

/** An MCP server's input request (#810): a form to fill in, or an address to visit. Drawn alike in every view. */
export function ElicitationCard({ elicitation, onRespond, centered }: Props) {
  const { t } = useTranslation('chat');
  const { request } = elicitation;
  const isUrl = request.mode === 'url';
  const url = webAddress(request.url);
  const fields = isUrl ? [] : elicitationFields(request);
  const [values, setValues] = useState<ElicitationValues>(() => defaultValues(fields));
  const [submitted, setSubmitted] = useState(false);
  const { content, invalid } = readForm(fields, values);
  const server = typeof request.mcp_server_name === 'string' ? request.mcp_server_name : '';

  const submit = () => {
    if (isUrl) {
      if (!url) return;
      getAdapter().openUrl(url).then(
        () => onRespond(ElicitationAction.accept),
        () => toast.error(t('externalLink.openFailed')),
      );
      return;
    }
    setSubmitted(true);
    if (invalid.length === 0) onRespond(ElicitationAction.accept, content);
  };

  return (
    <div className={`w-full animate-[fadeIn_0.3s_ease-out] px-4 pb-2 pt-[0.375rem] shrink-0 flex flex-col min-h-0${centered ? ' items-center' : ''}`}>
      <form
        data-testid="elicitation-card"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        className="w-full max-w-[33.4375rem] overflow-hidden rounded-[0.8125rem] border border-text-primary/[0.12] flex flex-col min-h-0"
      >
        <div className="flex min-h-[3.375rem] shrink-0 items-center bg-text-primary/[0.04] px-[1.2188rem] py-2 text-[0.9rem] text-text-primary">
          <span className="min-w-0 break-words">{t('elicitation.title', { server })}</span>
        </div>
        <div className="flex min-h-0 max-h-[45vh] flex-col gap-3 overflow-y-auto px-[1.125rem] pt-3">
          <p className="whitespace-pre-wrap break-words text-[0.9rem] text-text-primary">{String(request.message ?? '')}</p>
          {isUrl && <code dir="ltr" className="break-all text-[0.85rem] text-text-secondary">{String(request.url ?? '')}</code>}
          {fields.map((field) => (
            <Field
              key={field.name}
              field={field}
              value={values[field.name]}
              error={submitted && invalid.includes(field.name)}
              onChange={(value) => setValues((prev) => ({ ...prev, [field.name]: value }))}
            />
          ))}
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-[0.75rem] px-[1.125rem] pb-[1.125rem] pt-[1.25rem]">
          <button type="button" data-testid="elicitation-cancel" className={QUIET} onClick={() => onRespond(ElicitationAction.cancel)}>
            {t('elicitation.cancel')}
          </button>
          <button type="button" data-testid="elicitation-decline" className={QUIET} onClick={() => onRespond(ElicitationAction.decline)}>
            {t('elicitation.decline')}
          </button>
          <button type="submit" data-testid="elicitation-accept" className={LEAD} disabled={isUrl && !url}>
            {t(isUrl ? 'elicitation.openLink' : 'elicitation.submit')}
          </button>
        </div>
      </form>
    </div>
  );
}

function Field({ field, value, error, onChange }: {
  field: ElicitationField;
  value: ElicitationValues[string];
  error: boolean;
  onChange: (value: ElicitationValues[string]) => void;
}) {
  const { t } = useTranslation('chat');
  const id = useId();
  const picked = Array.isArray(value) ? value : [];
  const box = (checked: boolean, label: string, toggle: (on: boolean) => void, key?: string) => (
    <label key={key} className="flex items-center gap-2 text-[0.9rem] text-text-primary">
      <input type="checkbox" checked={checked} onChange={(event) => toggle(event.target.checked)} />
      {label}
    </label>
  );

  return (
    <div className="flex flex-col gap-1">
      {field.kind === 'boolean' ? (
        box(value === true, field.label, onChange)
      ) : (
        <label htmlFor={id} className="text-[0.9rem] text-text-primary">
          {field.label}
          {field.required && <span aria-hidden> *</span>}
        </label>
      )}
      {field.description && <span className="text-[0.85rem] text-text-secondary">{field.description}</span>}
      {field.kind === 'choices' && field.choices.map((choice) =>
        box(picked.includes(choice.value), choice.label, (on) => onChange(on ? [...picked, choice.value] : picked.filter((v) => v !== choice.value)), choice.value))}
      {/* Not a native <select>: its popup comes loose from the field in the IDE's embedded browser (#96). */}
      {field.kind === 'choice' && (
        <Select
          className={INPUT}
          ariaLabel={field.label}
          value={typeof value === 'string' ? value : ''}
          options={[{ value: '', label: '—' }, ...field.choices]}
          onChange={onChange}
        />
      )}
      {(field.kind === 'text' || field.kind === 'number' || field.kind === 'integer') && (
        <input
          id={id}
          className={INPUT}
          type={field.kind === 'text' ? field.inputType : 'text'}
          inputMode={field.kind === 'text' ? undefined : 'decimal'}
          value={typeof value === 'string' ? value : ''}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {error && <span role="alert" className="text-[0.85rem] text-red-500">{t(field.required && (value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) ? 'elicitation.required' : 'elicitation.invalid')}</span>}
    </div>
  );
}
