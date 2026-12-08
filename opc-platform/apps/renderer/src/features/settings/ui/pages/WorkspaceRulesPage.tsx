import { useEffect, useId, useState, type FormEvent } from 'react';
import { Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { FactView } from '@opc/shared/ipc';
import { formatAppDate } from '@/shared/lib/appTime';
import { cn } from '@/shared/lib/cn';
import { PageHeader, Section } from '../kit';

export function WorkspaceRuleRow({
  fact,
  busy,
  onDelete,
}: {
  fact: FactView;
  busy: boolean;
  onDelete: (id: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <li
      data-testid="fact-row"
      className="flex items-center gap-3 border-t border-line px-4 py-2.5 first:border-t-0"
    >
      <span className="inline-flex shrink-0 items-center rounded bg-surface-muted px-1.5 py-0.5 font-mono text-3xs leading-4 text-ink-tertiary">
        {fact.subject}
      </span>
      <span className="min-w-0 flex-1 break-words text-sm leading-5 text-ink">
        {fact.object}
      </span>
      <span className="shrink-0 font-mono text-3xs leading-4 text-ink-quaternary tabular-nums">
        {formatAppDate(fact.validFrom)}
      </span>
      <button
        type="button"
        data-testid="fact-delete"
        disabled={busy}
        onClick={() => onDelete(fact.id)}
        title={t('settings.facts.deleteTitle')}
        aria-label={`${t('settings.facts.delete')} ${fact.subject}`}
        className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-ink-tertiary transition-colors hover:bg-danger/10 hover:text-danger disabled:opacity-40"
      >
        <Trash2 className="size-3.5" />
      </button>
    </li>
  );
}

export function WorkspaceRulesPage() {
  const { t } = useTranslation();
  const subjectId = useId();
  const objectId = useId();
  const [facts, setFacts] = useState<FactView[]>([]);
  const [subject, setSubject] = useState('');
  const [object, setObject] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const bridge = window.opc?.facts;
    if (!bridge) return undefined;
    void bridge
      .list({})
      .then((rows) => {
        if (alive) setFacts(rows);
      })
      .catch(() => {
        if (alive) setFacts([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!subject.trim() || !object.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      setFacts(
        await window.opc!.facts.write({
          scopeType: 'global',
          subject: subject.trim(),
          object: object.trim(),
        }),
      );
      setSubject('');
      setObject('');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  const deleteFact = async (id: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await window.opc!.facts.remove(id);
      setFacts(await window.opc!.facts.list({}));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        crumbs={[t('settings.title'), t('settings.group.behavior')]}
        title={t('settings.page.workspaceRules')}
        description={t('settings.facts.desc')}
      />
      <Section title={`${t('settings.facts.title')} · ${facts.length}`}>
        {facts.length === 0 ? (
          <p className="px-4 py-5 text-sm text-ink-quaternary">{t('settings.facts.empty')}</p>
        ) : (
          <ul data-testid="facts">
            {facts.map((fact) => (
              <WorkspaceRuleRow
                key={fact.id}
                fact={fact}
                busy={busy}
                onDelete={(id) => void deleteFact(id)}
              />
            ))}
          </ul>
        )}
        <form
          onSubmit={(event) => void save(event)}
          className="flex flex-wrap items-end gap-2 border-t border-line px-4 py-3"
        >
          <label htmlFor={subjectId} className="sr-only">
            {t('settings.facts.subject')}
          </label>
          <input
            id={subjectId}
            data-testid="fact-subject"
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
            placeholder={t('settings.facts.subject')}
            className="h-8 w-36 rounded-md border border-line bg-surface px-2 text-sm text-ink outline-none focus:border-accent"
          />
          <label htmlFor={objectId} className="sr-only">
            {t('settings.facts.object')}
          </label>
          <input
            id={objectId}
            data-testid="fact-object"
            value={object}
            onChange={(event) => setObject(event.target.value)}
            placeholder={t('settings.facts.object')}
            className="h-8 min-w-40 flex-1 rounded-md border border-line bg-surface px-2 text-sm text-ink outline-none focus:border-accent"
          />
          <button
            type="submit"
            data-testid="fact-save"
            disabled={busy || !subject.trim() || !object.trim()}
            className={cn(
              'h-8 rounded-md bg-accent px-3 text-sm font-medium text-white transition-colors hover:bg-accent-hover',
              (busy || !subject.trim() || !object.trim()) && 'opacity-40',
            )}
          >
            {t('settings.facts.save')}
          </button>
        </form>
        {error ? <p className="px-4 pb-3 text-xs text-danger">{error}</p> : null}
      </Section>
    </>
  );
}
