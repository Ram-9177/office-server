import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileUp, Printer, Stamp } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  changeTags,
  codeOf,
  compareDocumentVersions,
  fetchCard,
  fetchDocumentChanges,
  makeOutwardCopy,
  noSignal,
  openForEdit,
  pressStamp,
  printRevision,
  removeDraft,
  savePaper,
  savePrintPdf,
  saveSignedScan,
  saveStampedCopy,
  saveVersion,
  recordWent,
  withdrawRevision,
  type Me,
  type PaperCard,
  type PrintRecord,
  type Revision,
} from '../api';
import { officeDay, officeTime, officeToday } from '../time';
import { RevisionMark, revisionWords, roomWords, StateMark } from '../ui/marks';
import { useCan, useLists } from '../ui/role';
import { Failed, Loading, NoSignal } from '../ui/states';
import { Line } from './Register';
import { Card, field, plain, Said, sizeWords, stampButton, strong } from '../ui/words';

/**
 * One paper: its file card (the plan, "The six screens": Document). The working file is pencil; every
 * stamp freezes a copy in ink. Whoever did the work marks it Final, with a line on what changed.
 */
export function DocumentScreen({ me }: { me: Me }) {
  const { id = '' } = useParams();
  const can = useCan(me);
  const client = useQueryClient();
  const card = useQuery({ queryKey: ['paper', id], queryFn: () => fetchCard(id) });
  const again = () => void client.invalidateQueries({ queryKey: ['paper', id] });

  if (card.isPending) return <Loading page what="the paper" />;
  if (card.isError) {
    return noSignal(card.error) ? (
      <NoSignal page onRetry={() => void card.refetch()} />
    ) : (
      <Failed
        page
        title="This paper could not be opened."
        hint="It may have been deleted, or it is not open to you."
      />
    );
  }
  const paper = card.data;
  const working = paper.room === 'working';
  const current = paper.revisions.find((each) => each.current);

  return (
    <>
      <p className="text-lg">
        <Link to={`/businesses/${paper.business.id}`} className="font-semibold underline">
          {paper.business.name}
        </Link>{' '}
        ›{' '}
        <Link to={`/matters/${paper.matter.id}`} className="font-semibold underline">
          {paper.matter.title}
        </Link>
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-3">
        <h1 className="font-display text-4xl">{paper.title}</h1>
        <StateMark paper={paper} />
      </div>
      <p className="mt-2 text-lg text-muted">
        {paper.docTypeLabel} · a .{paper.ext} file · {sizeWords(paper.size)} · in{' '}
        {roomWords(paper.room)}
      </p>
      <p className="mt-1 text-base text-muted">{paper.text.says}</p>
      {paper.changedSinceStamp && current !== undefined && (
        <p className="mt-3 rounded-xl bg-amber-tint px-4 py-3 text-lg font-semibold text-amber">
          The working file has changed since Rev {current.label}. What went out is still Rev{' '}
          {current.label}, until it is marked Final again.
        </p>
      )}

      {paper.holders
        .filter((each) => each.behind)
        .map((each) => (
          <p
            key={each.receiver}
            className="mt-3 rounded-xl bg-red-tint px-4 py-3 text-lg font-semibold text-red"
          >
            {each.receiver} still holds Rev {each.holds}, sent on {officeDay(each.since)}. The
            current final has not gone to them.
          </p>
        ))}

      <div className="mt-6 grid gap-5 xl:grid-cols-2">
        <Card title={working ? 'The working file' : 'The file'}>
          <p className="text-base text-muted">
            {working
              ? 'One living file. Every save is a new version of it: never save a copy beside it.'
              : 'Kept as it came. It is not changed.'}
          </p>
          <button
            type="button"
            className={`${plain} flex items-center justify-center gap-3`}
            onClick={() => void savePaper(paper.id, paper.fileName)}
          >
            <Download className="size-6" aria-hidden="true" />
            Save a copy to this computer
          </button>
          {working && can('office.document.edit') && (
            <>
              <OpenToEdit paper={paper} onDone={again} />
              <NewVersion paper={paper} onDone={again} />
            </>
          )}
        </Card>

        {working && can('office.document.stamp') && (
          <MarkFinal paper={paper} hasFinal={current !== undefined} onDone={again} />
        )}
        <Tags paper={paper} editable={can('office.document.edit')} onDone={again} />
      </div>

      {working && (
        <section aria-label="Stamped copies" className="mt-10">
          <h2 className="text-2xl">Stamped copies</h2>
          <p className="text-base text-muted">
            Each stamp is a frozen copy in Records, newest first. Only the current one goes outside.
          </p>
          {paper.revisions.length === 0 && (
            <p className="mt-3 text-lg">This paper has not been marked Final yet.</p>
          )}
          <ul className="mt-3 flex flex-col gap-3">
            {paper.revisions.map((revision) => (
              <RevisionLine
                key={revision.id}
                me={me}
                revision={revision}
                title={paper.title}
                onDone={again}
              />
            ))}
          </ul>
        </section>
      )}

      <WhoChangedWhat paper={paper} />

      <section aria-label="Versions" className="mt-10">
        <h2 className="text-2xl">Versions</h2>
        <p className="text-base text-muted">Every saved state of this file, newest first.</p>
        <ul className="mt-3 flex flex-col gap-2">
          {paper.versions.map((version) => (
            <li
              key={version.n}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border-2 border-line bg-card px-4 py-3"
            >
              <span className="font-mono text-lg font-bold">v{version.n}</span>
              <span className="min-w-0 flex-1 basis-56 text-lg">
                {officeTime(version.savedAt)} ·{' '}
                {version.savedBy === null
                  ? 'saved in Word on the shared account'
                  : (version.savedBy.name ?? 'someone')}
                {version.note !== null && <span className="text-muted"> · {version.note}</span>}
                <span className="text-muted"> · {sizeWords(version.size)}</span>
              </span>
              <button
                type="button"
                className={plain}
                onClick={() => void savePaper(paper.id, paper.fileName, version.n)}
              >
                Save v{version.n}
              </button>
            </li>
          ))}
        </ul>
      </section>

      {working && paper.revisions.length === 0 && can('office.draft.delete') && (
        <DeleteDraft paper={paper} />
      )}
    </>
  );
}

function OpenToEdit({ paper, onDone }: { paper: PaperCard; onDone: () => void }) {
  const [opened, setOpened] = useState<string | null>(null);
  const open = useMutation({
    mutationFn: () => openForEdit(paper.id),
    onSuccess: (res) => {
      setOpened(res.openedAt);
      if (res.editLink !== null) window.open(res.editLink, '_blank', 'noopener,noreferrer');
      onDone();
    },
  });
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        className={plain}
        disabled={open.isPending}
        onClick={() => open.mutate()}
      >
        {open.isPending ? 'Recording edit session…' : 'Open to edit'}
      </button>
      {opened !== null && (
        <p role="status" className="text-base font-semibold text-green">
          Edit session recorded at {officeTime(opened)}.
        </p>
      )}
      <Said error={open.error} />
    </div>
  );
}

/** Shows Word tracked changes, editing sessions, and side-by-side / stacked version comparisons. */
function WhoChangedWhat({ paper }: { paper: PaperCard }) {
  const [authorFilter, setAuthorFilter] = useState<string>('all');
  const changes = useQuery({
    queryKey: ['paper-changes', paper.id],
    queryFn: () => fetchDocumentChanges(paper.id),
  });
  const options: { ref: string; label: string }[] = [
    ...paper.versions.map((v) => ({ ref: `v${v.n}`, label: `v${v.n}` })),
    ...paper.revisions
      .filter((r) => r.withdrawn === null)
      .map((r) => ({ ref: `rev:${r.id}`, label: `Rev ${r.label}` })),
    ...(paper.room === 'working' ? [{ ref: 'working', label: 'Working file' }] : []),
  ];
  const oldestRef = options[options.length - 1]?.ref ?? 'working';
  const newestRef = options[0]?.ref ?? 'working';
  const [fromRef, setFromRef] = useState(oldestRef);
  const [toRef, setToRef] = useState(newestRef);
  const compare = useQuery({
    queryKey: ['paper-compare', paper.id, fromRef, toRef],
    queryFn: () => compareDocumentVersions(paper.id, fromRef, toRef),
    enabled: paper.versions.length >= 2 || paper.revisions.length >= 1,
  });

  const tracked = changes.data?.tracked;
  const sessions = changes.data?.sessions.rows ?? [];

  return (
    <section aria-label="Who changed what" className="mt-10 flex flex-col gap-5">
      <div>
        <h2 className="font-display text-2xl">Who changed what</h2>
        <p className="text-base text-muted">
          Paragraph-level changes from Word and editing sessions recorded by the app.
        </p>
      </div>

      {tracked !== undefined && tracked.supported && (
        <Card title={`Word tracked changes (${tracked.totalChanges})`}>
          {tracked.totalChanges === 0 ? (
            <p className="text-base text-muted">
              No tracked insertions or deletions inside this file.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by person">
                <button
                  type="button"
                  className={authorFilter === 'all' ? strong : plain}
                  onClick={() => setAuthorFilter('all')}
                >
                  Everyone’s changes
                </button>
                {tracked.authors.map((a) => (
                  <button
                    key={a.author}
                    type="button"
                    className={authorFilter === a.author ? strong : plain}
                    onClick={() => setAuthorFilter(a.author)}
                  >
                    {a.author} ({a.count})
                  </button>
                ))}
                <button
                  type="button"
                  className={authorFilter === 'clean' ? strong : plain}
                  onClick={() => setAuthorFilter('clean')}
                >
                  As it will go out
                </button>
              </div>
              <ul className="mt-3 flex flex-col gap-3">
                {tracked.paragraphs
                  .filter(
                    (p) =>
                      authorFilter === 'all' ||
                      authorFilter === 'clean' ||
                      p.changes.some((c) => c.author === authorFilter),
                  )
                  .map((p) => (
                    <li
                      key={p.index}
                      className="rounded-xl border-2 border-line bg-paper p-4 text-base"
                    >
                      {authorFilter === 'clean' ? (
                        <p>{p.acceptedText}</p>
                      ) : (
                        <>
                          <p>{p.acceptedText}</p>
                          {p.changes
                            .filter((c) => authorFilter === 'all' || c.author === authorFilter)
                            .map((c, idx) => (
                              <p key={idx} className="mt-1 text-sm">
                                <span
                                  className={`mr-2 inline-block whitespace-nowrap rounded-md px-2 py-0.5 font-semibold ${c.kind === 'ins' ? 'bg-green-tint text-green' : 'bg-red-tint text-red'}`}
                                >
                                  {c.kind === 'ins' ? 'Added' : 'Deleted'} · {c.author}
                                </span>
                                {c.date !== null && (
                                  <span className="mr-2 text-muted">{officeTime(c.date)}</span>
                                )}
                                <span
                                  className={c.kind === 'del' ? 'line-through' : 'font-semibold'}
                                >
                                  {c.text}
                                </span>
                              </p>
                            ))}
                        </>
                      )}
                    </li>
                  ))}
              </ul>
            </>
          )}
        </Card>
      )}

      {options.length >= 2 && (
        <Card title="Compare two versions">
          <div className="grid gap-3 md:grid-cols-2">
            <label className="flex flex-col gap-1 text-lg font-semibold">
              From
              <select
                className={field}
                value={fromRef}
                onChange={(event) => setFromRef(event.target.value)}
              >
                {options.map((opt) => (
                  <option key={opt.ref} value={opt.ref}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-lg font-semibold">
              To
              <select
                className={field}
                value={toRef}
                onChange={(event) => setToRef(event.target.value)}
              >
                {options.map((opt) => (
                  <option key={opt.ref} value={opt.ref}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {compare.data !== undefined && (
            <div className="mt-3 flex flex-col gap-3">
              <p className="text-base text-muted">
                {compare.data.summary.changed} changed · {compare.data.summary.added} added ·{' '}
                {compare.data.summary.removed} removed · Editors:{' '}
                <span className="font-semibold text-ink">
                  {compare.data.sessionEditors.join(', ')}
                </span>
              </p>
              <ul className="flex flex-col gap-2">
                {compare.data.paragraphs.map((d) => (
                  <li
                    key={d.index}
                    className="rounded-xl border-2 border-line bg-paper p-4 text-base"
                  >
                    <p className="mb-1 text-sm font-bold uppercase tracking-wide text-muted">
                      Paragraph {d.index} · {d.kind}
                    </p>
                    {d.before !== null && d.kind !== 'same' && (
                      <p className="rounded-lg bg-red-tint px-3 py-2 text-red line-through">
                        {d.before}
                      </p>
                    )}
                    {d.after !== null && (
                      <p
                        className={
                          d.kind === 'same'
                            ? ''
                            : 'mt-1 rounded-lg bg-green-tint px-3 py-2 font-semibold text-green'
                        }
                      >
                        {d.after}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      )}

      {sessions.length > 0 && (
        <Card title="Recent editing sessions">
          <ul className="flex flex-col gap-2">
            {sessions.map((s) => (
              <li key={s.id} className="text-base">
                <span className="font-semibold">{s.user.name ?? 'Someone'}</span> ·{' '}
                {officeTime(s.openedAt)}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </section>
  );
}

function NewVersion({ paper, onDone }: { paper: PaperCard; onDone: () => void }) {
  const [note, setNote] = useState('');
  const save = useMutation({
    mutationFn: (file: File) => saveVersion(paper.id, file, note),
    onSuccess: () => {
      setNote('');
      onDone();
    },
  });
  return (
    <>
      <label className="flex flex-col gap-1 text-lg font-semibold">
        What did you change? (a short note, if you like)
        <input className={field} value={note} onChange={(event) => setNote(event.target.value)} />
      </label>
      <label
        className={`${strong} flex cursor-pointer items-center justify-center gap-3 ${save.isPending ? 'opacity-60' : ''}`}
      >
        <FileUp className="size-6" aria-hidden="true" />
        {save.isPending ? 'Saving the version…' : 'Save my work as the next version'}
        <input
          type="file"
          className="sr-only"
          disabled={save.isPending}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file !== undefined) save.mutate(file);
          }}
        />
      </label>
      {save.isSuccess && (
        <p role="status" className="text-lg font-semibold text-green">
          Saved as the next version.
        </p>
      )}
      <Said error={save.error} />
    </>
  );
}

/** The stamp. Two sizes of change, one press each, and a line on what changed every time. */
function MarkFinal(props: { paper: PaperCard; hasFinal: boolean; onDone: () => void }) {
  const { paper, hasFinal } = props;
  const [size, setSize] = useState<'revision' | 'correction'>('revision');
  const [changeNote, setChangeNote] = useState('');
  const [onWhoseWord, setOnWhoseWord] = useState('');
  const press = useMutation({
    mutationFn: () =>
      pressStamp(paper.id, {
        size: hasFinal ? size : 'revision',
        changeNote,
        onWhoseWord: onWhoseWord.trim() === '' ? null : onWhoseWord,
      }),
    onSuccess: () => {
      setChangeNote('');
      setOnWhoseWord('');
      props.onDone();
    },
  });

  return (
    <Card title="Mark Final">
      <p className="text-base text-muted">
        Whoever did the work marks it Final. A copy is frozen in Records; the working file stays,
        and the work goes on in it.
      </p>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          press.mutate();
        }}
      >
        {hasFinal && (
          <fieldset>
            <legend className="text-lg font-semibold">How big is the change?</legend>
            <div className="mt-2 grid gap-2">
              {(
                [
                  ['revision', 'A new revision', 'The content changed.'],
                  [
                    'correction',
                    'A small correction',
                    'A typo, a date, a name. The content is the same.',
                  ],
                ] as const
              ).map(([key, label, says]) => (
                <label
                  key={key}
                  className={`flex min-h-14 cursor-pointer items-start gap-3 rounded-xl border-2 px-4 py-3 ${size === key ? 'border-ink bg-paper' : 'border-line'}`}
                >
                  <input
                    type="radio"
                    name="size"
                    className="mt-1 size-5 shrink-0"
                    checked={size === key}
                    onChange={() => setSize(key)}
                  />
                  <span>
                    <span className="block text-lg font-semibold">{label}</span>
                    <span className="text-base text-muted">{says}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <label className="flex flex-col gap-1 text-lg font-semibold">
          What changed, in one line
          <input
            className={field}
            value={changeNote}
            onChange={(event) => setChangeNote(event.target.value)}
            maxLength={300}
          />
        </label>
        <label className="flex flex-col gap-1 text-lg font-semibold">
          On whose word (if someone asked for it)
          <input
            className={field}
            value={onWhoseWord}
            onChange={(event) => setOnWhoseWord(event.target.value)}
            maxLength={120}
          />
        </label>
        <Said error={press.error} />
        {codeOf(press.error) === 'NOTHING_CHANGED' && (
          <p className="text-base text-muted">
            If you changed the file in Word, press “Look in the shared account” in the Inbox first.
          </p>
        )}
        <button
          type="submit"
          className={`${stampButton} flex items-center justify-center gap-3`}
          disabled={press.isPending || changeNote.trim().length < 3}
        >
          <Stamp className="size-6" aria-hidden="true" />
          {press.isPending ? 'Stamping…' : 'Mark Final'}
        </button>
      </form>
    </Card>
  );
}

function RevisionLine(props: { me: Me; revision: Revision; title: string; onDone: () => void }) {
  const { me, revision } = props;
  const can = useCan(me);
  const [reason, setReason] = useState('');
  const [made, setMade] = useState<string | null>(null);
  const [printed, setPrinted] = useState<PrintRecord | null>(null);
  const withdraw = useMutation({
    mutationFn: () => withdrawRevision(revision.id, reason),
    onSuccess: props.onDone,
  });
  const copy = useMutation({
    mutationFn: () => makeOutwardCopy(revision.id, props.title),
    onSuccess: (name) => setMade(name),
  });
  const print = useMutation({
    mutationFn: async () => {
      const created = await printRevision(revision.id);
      await savePrintPdf(created.id, created.fileName);
      return created;
    },
    onSuccess: (created) => {
      setPrinted(created);
      props.onDone();
    },
  });
  const prints = revision.prints ?? [];
  const scans = revision.scans ?? [];
  const mine = revision.stampedBy.id === me.person.id;
  const mayWithdraw =
    revision.withdrawn === null &&
    ((mine && can('office.revision.withdraw')) || can('office.revision.withdrawany'));

  return (
    <li className="rounded-2xl border-2 border-line bg-card p-5">
      <div className="flex flex-wrap items-start gap-x-5 gap-y-3">
        <RevisionMark revision={revision} />
        <div className="min-w-0 flex-1 basis-64">
          <p className="text-lg font-semibold">{revisionWords(revision)}</p>
          <p className="text-lg">{revision.changeNote}</p>
          <p className="text-base text-muted">
            Stamped by {revision.stampedBy.name ?? 'someone'} · {officeTime(revision.stampedAt)}
            {revision.onWhoseWord !== null && ` · on the word of ${revision.onWhoseWord}`}
            {revision.fromVersion !== null && ` · from v${revision.fromVersion}`}
          </p>
          {revision.withdrawn !== null && (
            <p className="mt-1 text-base font-semibold text-red">
              Withdrawn {officeTime(revision.withdrawn.at)}: {revision.withdrawn.reason}
            </p>
          )}
        </div>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          className={plain}
          onClick={() => void saveStampedCopy(revision.id, revision.fileName)}
        >
          Save the office copy
        </button>
        {revision.withdrawn === null && can('office.print.make') && (
          <button
            type="button"
            className={`${plain} flex items-center justify-center gap-2`}
            disabled={print.isPending}
            onClick={() => print.mutate()}
          >
            <Printer className="size-5" aria-hidden="true" />
            {print.isPending ? 'Preparing print…' : 'Print with a code'}
          </button>
        )}
        {revision.current && can('office.copy.make') && (
          <button
            type="button"
            className={strong}
            disabled={copy.isPending}
            onClick={() => copy.mutate()}
          >
            Make a clean copy for outside
          </button>
        )}
      </div>
      {printed !== null && (
        <p role="status" className="mt-3 text-lg font-semibold text-green">
          Printed as “{printed.fileName}” ({printed.pageCount} page
          {printed.pageCount === 1 ? '' : 's'}) with code{' '}
          <span className="font-mono">{printed.code}</span>.
        </p>
      )}
      <Said error={print.error} />
      {made !== null && (
        <p role="status" className="mt-3 text-lg font-semibold text-green">
          Saved as “{made}”. Its name shows no revision, and the copy is written in the history.
        </p>
      )}
      <Said error={copy.error} />
      {(prints.length > 0 || scans.length > 0) && (
        <div className="mt-4 flex flex-col gap-3 rounded-xl border-2 border-line bg-paper p-4">
          {scans.length > 0 && (
            <div>
              <h3 className="text-lg font-bold">Signed and received scans</h3>
              <ul className="mt-2 flex flex-col gap-2">
                {scans.map((scan) => (
                  <li key={scan.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-base">
                      <span className="font-semibold text-green">Scan attached</span> ·{' '}
                      {officeTime(scan.scannedAt)} · {scan.scannedBy.name ?? 'someone'}
                      {scan.handChanges && (
                        <span className="ml-2 inline-block whitespace-nowrap rounded-lg bg-amber-tint px-2 py-0.5 text-sm font-semibold text-amber">
                          Changed by hand
                        </span>
                      )}
                      {scan.note !== null && <span className="text-muted"> · {scan.note}</span>}
                    </span>
                    <button
                      type="button"
                      className={plain}
                      onClick={() => void saveSignedScan(scan.id, scan.fileName)}
                    >
                      Open signed scan
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {prints.length > 0 && (
            <div>
              <h3 className="text-lg font-bold">Printed copies</h3>
              <ul className="mt-2 flex flex-col gap-2">
                {prints.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-base">
                      {officeTime(p.printedAt)} · {p.printedBy.name ?? 'someone'} · {p.pageCount}{' '}
                      page{p.pageCount === 1 ? '' : 's'} · code{' '}
                      <Link to={`/p/${p.code}`} className="font-mono font-semibold underline">
                        {p.code}
                      </Link>
                    </span>
                    <button
                      type="button"
                      className={plain}
                      onClick={() => void savePrintPdf(p.id, p.fileName)}
                    >
                      Save print PDF
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      {revision.withdrawn === null && (
        <div className="mt-4">
          <h3 className="text-lg font-bold">Where Rev {revision.label} went</h3>
          {revision.went.length === 0 && (
            <p className="text-base text-muted">Nothing is recorded yet.</p>
          )}
          <ul className="mt-2 flex flex-col gap-2" aria-label={`Where Rev ${revision.label} went`}>
            {revision.went.map((line) => (
              <Line key={line.id} me={me} line={line} onDone={props.onDone} short />
            ))}
          </ul>
          {can('office.submission.record') && (
            <RecordWent me={me} revision={revision} onDone={props.onDone} />
          )}
        </div>
      )}
      {mayWithdraw && revision.went.length === 0 && (
        <details className="mt-2">
          <summary className="min-h-14 cursor-pointer py-3 text-lg font-semibold">
            Withdraw this stamped copy
          </summary>
          <div className="flex flex-col gap-3">
            <p className="text-base text-muted">
              It stays in Records, marked withdrawn. Its number is never used again.
            </p>
            <label className="flex flex-col gap-1 text-lg font-semibold">
              Why is it being withdrawn?
              <input
                className={field}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
            <Said error={withdraw.error} />
            <button
              type="button"
              className={plain}
              disabled={withdraw.isPending || reason.trim().length < 3}
              onClick={() => withdraw.mutate()}
            >
              Withdraw Rev {revision.label}
            </button>
          </div>
        </details>
      )}
    </li>
  );
}

/** The tags of a paper: what it is called, what it is, who it is from or to, its date and its number. */
/** Record where a stamped copy went. The outward line of the register is written by the same act. */
function RecordWent(props: { me: Me; revision: Revision; onDone: () => void }) {
  const { revision } = props;
  const lists = useLists();
  const today = officeToday(props.me.time);
  const [receiver, setReceiver] = useState('');
  const [sentOn, setSentOn] = useState(today);
  const [mode, setMode] = useState('hand');
  const [takenBy, setTakenBy] = useState('');
  const [theirRef, setTheirRef] = useState('');
  const [proof, setProof] = useState('');
  const [written, setWritten] = useState<string | null>(null);
  const none = (typed: string) => (typed.trim() === '' ? null : typed);
  const record = useMutation({
    mutationFn: () =>
      recordWent(revision.id, {
        receiver,
        sentOn,
        mode,
        takenBy: none(takenBy),
        theirRef: none(theirRef),
        proof: none(proof),
      }),
    onSuccess: (line) => {
      setWritten(line.number);
      setReceiver('');
      setTakenBy('');
      setTheirRef('');
      setProof('');
      props.onDone();
    },
  });

  return (
    <details className="mt-1">
      <summary className="min-h-14 cursor-pointer py-3 text-lg font-semibold">
        Record where Rev {revision.label} went
      </summary>
      <form
        className="grid gap-3 md:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          record.mutate();
        }}
      >
        <label className="flex flex-col gap-1 text-lg font-semibold">
          Who received it
          <input
            className={field}
            value={receiver}
            onChange={(event) => setReceiver(event.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-lg font-semibold">
          The day it went
          <input
            type="date"
            className={field}
            max={today}
            value={sentOn}
            onChange={(event) => setSentOn(event.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-lg font-semibold">
          How it went
          <select className={field} value={mode} onChange={(event) => setMode(event.target.value)}>
            {(lists.data?.modes ?? []).map((each) => (
              <option key={each.key} value={each.key}>
                {each.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-lg font-semibold">
          Who took it, if by hand
          <input
            className={field}
            value={takenBy}
            onChange={(event) => setTakenBy(event.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-lg font-semibold">
          Their inward or tracking number, if known
          <input
            className={field}
            value={theirRef}
            onChange={(event) => setTheirRef(event.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-lg font-semibold">
          The proof, if any
          <input
            className={field}
            value={proof}
            onChange={(event) => setProof(event.target.value)}
          />
        </label>
        <div className="flex flex-col gap-3 md:col-span-2">
          <Said error={record.error} />
          {written !== null && (
            <p role="status" className="text-lg font-semibold text-green">
              Written in the outward register as {written}.
            </p>
          )}
          <button
            type="submit"
            className={strong}
            disabled={record.isPending || receiver.trim().length < 2}
          >
            Record it in the outward register
          </button>
        </div>
      </form>
    </details>
  );
}

function Tags(props: { paper: PaperCard; editable: boolean; onDone: () => void }) {
  const { paper } = props;
  const lists = useLists();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(paper.title);
  const [docType, setDocType] = useState(paper.docType);
  const [party, setParty] = useState(paper.party ?? '');
  const [docDate, setDocDate] = useState(paper.docDate ?? '');
  const [refNo, setRefNo] = useState(paper.refNo ?? '');
  const [summary, setSummary] = useState(paper.summary ?? '');
  const save = useMutation({
    mutationFn: () =>
      changeTags(paper.id, {
        title,
        docType,
        party: party === '' ? null : party,
        docDate: docDate === '' ? null : docDate,
        refNo: refNo === '' ? null : refNo,
        summary: summary === '' ? null : summary,
      }),
    onSuccess: () => {
      setEditing(false);
      props.onDone();
    },
  });
  const line = (name: string, value: string | null) => (
    <div className="flex flex-wrap gap-x-3">
      <dt className="w-40 shrink-0 text-base text-muted">{name}</dt>
      <dd className="text-lg">{value ?? <span className="text-muted">Not given</span>}</dd>
    </div>
  );

  if (!editing) {
    return (
      <Card title="Tags">
        <dl className="flex flex-col gap-2">
          {line('Kind of paper', paper.docTypeLabel)}
          {line('From or to', paper.party)}
          {line('Date of the paper', paper.docDate === null ? null : officeDay(paper.docDate))}
          {line('Reference number', paper.refNo)}
          {line('Summary', paper.summary)}
        </dl>
        {props.editable && (
          <button type="button" className={plain} onClick={() => setEditing(true)}>
            Change the title or the tags
          </button>
        )}
      </Card>
    );
  }
  return (
    <Card title="Tags">
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <label className="flex flex-col gap-1 text-lg font-semibold">
          Title of the paper
          <input
            className={field}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-lg font-semibold">
          Kind of paper
          <select
            className={field}
            value={docType}
            onChange={(event) => setDocType(event.target.value)}
          >
            {(lists.data?.docTypes ?? []).map((each) => (
              <option key={each.key} value={each.key}>
                {each.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-lg font-semibold">
          From or to (the party)
          <input
            className={field}
            value={party}
            onChange={(event) => setParty(event.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-lg font-semibold">
          Date of the paper
          <input
            type="date"
            className={field}
            value={docDate}
            onChange={(event) => setDocDate(event.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-lg font-semibold">
          Reference number
          <input
            className={field}
            value={refNo}
            onChange={(event) => setRefNo(event.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-lg font-semibold">
          Summary, in a line
          <input
            className={field}
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
          />
        </label>
        <Said error={save.error} />
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={strong} disabled={save.isPending || title.trim() === ''}>
            Save the tags
          </button>
          <button type="button" className={plain} onClick={() => setEditing(false)}>
            Leave them as they are
          </button>
        </div>
      </form>
    </Card>
  );
}

function DeleteDraft({ paper }: { paper: PaperCard }) {
  const navigate = useNavigate();
  const [reason, setReason] = useState('');
  const remove = useMutation({
    mutationFn: () => removeDraft(paper.id, reason),
    onSuccess: () => void navigate(`/matters/${paper.matter.id}`),
  });
  return (
    <details className="mt-10 max-w-2xl">
      <summary className="min-h-14 cursor-pointer py-3 text-lg font-semibold">
        Delete this draft
      </summary>
      <div className="flex flex-col gap-3">
        <p className="text-base text-muted">
          Only a draft that was never marked Final can be deleted, by whoever filed it or by the
          records owner.
        </p>
        <label className="flex flex-col gap-1 text-lg font-semibold">
          Why is it being deleted?
          <input
            className={field}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
        <Said error={remove.error} />
        <button
          type="button"
          className={plain}
          disabled={remove.isPending || reason.trim().length < 3}
          onClick={() => remove.mutate()}
        >
          Delete the draft
        </button>
      </div>
    </details>
  );
}
