import { useCallback, useMemo, useRef, useState } from 'react';
import { useClient } from 'sanity';
import { IntentLink, useRouter } from 'sanity/router';
import type { Tool } from 'sanity';
import { buildSlug } from '@lanier/shared/results';
import { parseTournamentPdf, type ParseResult } from '../lib/parse-tournament-pdf';
import { readResultsPdfFromFile } from '../lib/read-pdf';
import {
  createPdfDraft,
  createSanityDraftRepository,
  reviewFromCandidate,
  todayInChicago,
  type CreateDraftOutcome,
  type ReviewedResult,
} from '../lib/pdf-drafts';

type Stage = 'idle' | 'reading' | 'review' | 'saving' | 'error';

const STYLES = `
.lanier-pdf-tool { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; color: #201b27; max-width: 980px; margin: 0 auto; padding: 1.5rem 1rem 4rem; line-height: 1.45; }
.lanier-pdf-tool h1 { font-size: 1.75rem; margin: 0 0 0.5rem; color: #2e1653; }
.lanier-pdf-tool h2 { font-size: 1.2rem; margin: 1.75rem 0 0.5rem; color: #2e1653; }
.lanier-pdf-tool h3 { font-size: 1rem; margin: 0 0 0.25rem; }
.lanier-pdf-tool p { margin: 0.35rem 0; }
.lanier-pdf-tool .drop { border: 2px dashed #5f378d; border-radius: 8px; padding: 1.25rem; background: #faf8fc; margin: 1rem 0; }
.lanier-pdf-tool .drop.over { background: #d8cfe1; }
.lanier-pdf-tool .row { display: flex; flex-wrap: wrap; gap: 0.75rem 1rem; align-items: flex-end; margin: 0.5rem 0; }
.lanier-pdf-tool label.field { display: flex; flex-direction: column; gap: 0.2rem; font-weight: 600; font-size: 0.9rem; }
.lanier-pdf-tool input, .lanier-pdf-tool select, .lanier-pdf-tool textarea { font: inherit; padding: 0.4rem 0.5rem; border: 1px solid #6f6380; border-radius: 4px; background: #fff; color: #201b27; max-width: 100%; }
.lanier-pdf-tool input[type="checkbox"] { width: 1.1rem; height: 1.1rem; }
.lanier-pdf-tool button, .lanier-pdf-tool .button-link { font: inherit; font-weight: 600; padding: 0.55rem 0.9rem; border-radius: 6px; border: 1px solid #2e1653; cursor: pointer; text-decoration: none; display: inline-block; }
.lanier-pdf-tool button.primary, .lanier-pdf-tool .button-link.primary { background: #2e1653; color: #fff; }
.lanier-pdf-tool button.secondary, .lanier-pdf-tool .button-link { background: #fff; color: #2e1653; }
.lanier-pdf-tool button:disabled { opacity: 0.55; cursor: not-allowed; }
.lanier-pdf-tool :focus-visible { outline: 3px solid #5f378d; outline-offset: 2px; }
.lanier-pdf-tool .status { padding: 0.6rem 0.75rem; border-radius: 6px; background: #faf8fc; border: 1px solid #d8cfe1; margin: 0.75rem 0; }
.lanier-pdf-tool .alert { padding: 0.6rem 0.75rem; border-radius: 6px; background: #fdf1f1; border: 1px solid #a33; margin: 0.75rem 0; }
.lanier-pdf-tool .issues { background: #fff8e6; border: 1px solid #b58b00; border-radius: 6px; padding: 0.6rem 0.9rem; margin: 0.75rem 0; }
.lanier-pdf-tool .issues ul { margin: 0.35rem 0 0; padding-left: 1.2rem; }
.lanier-pdf-tool fieldset { border: 1px solid #cfc5da; border-radius: 6px; padding: 0.6rem 0.75rem; margin: 0.6rem 0; }
.lanier-pdf-tool legend { font-weight: 700; padding: 0 0.3rem; }
.lanier-pdf-tool .placement { border-top: 1px solid #e6deee; padding: 0.5rem 0; }
.lanier-pdf-tool .placement:first-of-type { border-top: 0; }
.lanier-pdf-tool .small { font-size: 0.85rem; color: #4a4157; }
.lanier-pdf-tool .inline { display: inline-flex; align-items: center; gap: 0.35rem; font-weight: 600; font-size: 0.9rem; }
.lanier-pdf-tool .actions { display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: center; margin-top: 1rem; }
.lanier-pdf-tool .visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
`;

function UploadResultsPdfTool() {
  const client = useClient({ apiVersion: '2025-02-19' });
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const requestRef = useRef(0);

  const [stage, setStage] = useState<Stage>('idle');
  const [status, setStatus] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<'file' | 'save' | null>(null);
  const [parseResult, setParseResult] = useState<ParseResult | null>(null);
  const [review, setReview] = useState<ReviewedResult | null>(null);
  const [outcome, setOutcome] = useState<CreateDraftOutcome | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const blockingIssues = useMemo(
    () => (parseResult?.issues ?? []).filter((issue) => issue.severity === 'error'),
    [parseResult],
  );
  const warningIssues = useMemo(
    () => (parseResult?.issues ?? []).filter((issue) => issue.severity === 'warning'),
    [parseResult],
  );

  const resetMessages = () => {
    setErrorMessage(null);
    setErrorKind(null);
    setOutcome(null);
  };

  const chooseAnother = () => {
    requestRef.current += 1;
    resetMessages();
    setStage('idle');
    setStatus('');
    setParseResult(null);
    setReview(null);
    if (inputRef.current) {
      inputRef.current.value = '';
      inputRef.current.focus();
    }
  };

  const handleFile = useCallback(async (file: File) => {
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setReview(null);
    setParseResult(null);
    setOutcome(null);
    setErrorMessage(null);
    setErrorKind(null);
    setStage('reading');
    setStatus(`Reading ${file.name} in your browser. Nothing is uploaded.`);

    const extraction = await readResultsPdfFromFile({
      name: file.name,
      size: file.size,
      arrayBuffer: () => file.arrayBuffer(),
    });
    if (requestId !== requestRef.current) return;
    if (!extraction.ok) {
      setStage('error');
      setErrorKind('file');
      setErrorMessage(extraction.message);
      setStatus('The PDF could not be read.');
      return;
    }
    const parsed = parseTournamentPdf(extraction.pages);
    if (requestId !== requestRef.current) return;
    setParseResult(parsed);
    setReview(reviewFromCandidate(parsed.candidate));
    setStage('review');
    setStatus(
      `PDF read in the browser. Found ${parsed.counts.groups} event groups, ${parsed.counts.placements} placement rows and ${parsed.counts.teamAwards} team awards.`,
    );
  }, []);

  const updateReview = (updater: (current: ReviewedResult) => ReviewedResult) => {
    setReview((current) => (current ? updater(current) : current));
  };

  const createDraft = async () => {
    if (!review || stage === 'saving') return;
    setStage('saving');
    setErrorMessage(null);
    setErrorKind(null);
    setStatus('Saving the reviewed draft...');
    try {
      const repository = createSanityDraftRepository(client);
      const result = await createPdfDraft(repository, { ...review, postedOn: review.postedOn ?? todayInChicago() });
      setOutcome(result.outcome);
      setStage('review');
      setStatus(
        result.outcome.status === 'existing'
          ? 'This report matches an existing result. Opening the existing document without changing it.'
          : 'Draft created. Opening the editor so you can check it and publish.',
      );
      const href = router.resolveIntentLink('edit', { id: result.outcome.documentId, type: 'tournamentResult' });
      router.navigateUrl({ path: href });
    } catch (error) {
      setStage('review');
      setErrorKind('save');
      const detail = error instanceof Error ? error.message : 'Unknown error';
      setErrorMessage(`The draft could not be saved (${detail}). Your review is still on screen. Try Create draft again.`);
      setStatus('Save failed.');
    }
  };

  const slugPreview = review ? review.slugOverride?.trim() || buildSlug(review.archiveYear, review.title || 'tournament') : '';
  const canCreate = Boolean(review && review.title.trim() && blockingIssues.length === 0 && stage !== 'saving' && !outcome);
  const editHref = outcome ? router.resolveIntentLink('edit', { id: outcome.documentId, type: 'tournamentResult' }) : null;

  return (
    <div className="lanier-pdf-tool">
      <style>{STYLES}</style>
      <h1>Upload results PDF</h1>
      <p>
        Drop in a tournament results report. The Studio reads it on this device and fills out the result for review. You
        only send the reviewed fields to the CMS; the PDF and its raw text stay in this browser tab. Manual entry stays
        available for a report that cannot be read.
      </p>

      <div
        className={`drop${dragOver ? ' over' : ''}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragOver(false);
          const file = event.dataTransfer.files?.[0];
          if (file) void handleFile(file);
        }}
      >
        <label className="field" htmlFor="lanier-pdf-file">
          Choose PDF report (.pdf, up to 15 MiB and 40 pages)
          <input
            id="lanier-pdf-file"
            ref={inputRef}
            type="file"
            accept=".pdf,application/pdf"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void handleFile(file);
            }}
          />
        </label>
        <p className="small">Or drop the report onto this box. The file is read in the browser and is never uploaded.</p>
      </div>

      <p className="status" role="status" aria-live="polite">
        {status || 'No report selected yet.'}
      </p>

      {errorMessage ? (
        <div className="alert" role="alert">
          <p>{errorMessage}</p>
          {errorKind === 'file' ? (
            <p className="small">
              Choose another PDF above, or{' '}
              <IntentLink className="button-link" intent="create" params={{ type: 'tournamentResult' }}>
                enter the result manually
              </IntentLink>
              .
            </p>
          ) : null}
        </div>
      ) : null}

      {stage === 'idle' ? (
        <p className="small">
          Need to add a result without a PDF?{' '}
          <IntentLink className="button-link" intent="create" params={{ type: 'tournamentResult' }}>
            Enter a result manually
          </IntentLink>
          .
        </p>
      ) : null}

      {review && parseResult ? (
        <>
          <h2>Review the extracted result</h2>
          <p>
            <strong>Extracted:</strong> {parseResult.counts.groups} event groups, {parseResult.counts.placements}{' '}
            placement rows, {parseResult.counts.teamAwards} team awards across {parseResult.counts.pages}{' '}
            {parseResult.counts.pages === 1 ? 'page' : 'pages'}. Automatic extraction never publishes a result.
          </p>

          {warningIssues.length > 0 || blockingIssues.length > 0 ? (
            <div className="issues">
              <strong>Needs review ({parseResult.issues.length})</strong>
              <ul>
                {parseResult.issues.map((issue) => (
                  <li key={issue.id}>
                    <strong>{issue.type.replace(/-/gu, ' ')}:</strong> {issue.message}
                    {issue.page ? ` (page ${issue.page})` : ''}
                    {issue.event ? ` Event: ${issue.event}.` : ''}
                    {issue.text ? ` Source text: “${issue.text}”` : ''}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="row">
            <label className="field" htmlFor="lanier-title">
              Tournament title
              <input
                id="lanier-title"
                value={review.title}
                maxLength={140}
                onChange={(event) => updateReview((current) => ({ ...current, title: event.target.value }))}
              />
            </label>
            <label className="field" htmlFor="lanier-precision">
              Date precision
              <select
                id="lanier-precision"
                value={review.datePrecision}
                onChange={(event) =>
                  updateReview((current) => ({
                    ...current,
                    datePrecision: event.target.value as ReviewedResult['datePrecision'],
                  }))
                }
              >
                <option value="exact">Exact date</option>
                <option value="month">Month only</option>
                <option value="year">Year only</option>
                <option value="unknown">Date unknown</option>
              </select>
            </label>
            {review.datePrecision === 'exact' ? (
              <>
                <label className="field" htmlFor="lanier-start-date">
                  Tournament date
                  <input
                    id="lanier-start-date"
                    type="date"
                    value={review.startDate ?? ''}
                    onChange={(event) =>
                      updateReview((current) => ({ ...current, startDate: event.target.value || null }))
                    }
                  />
                </label>
                <label className="field" htmlFor="lanier-end-date">
                  End date (optional)
                  <input
                    id="lanier-end-date"
                    type="date"
                    value={review.endDate ?? ''}
                    onChange={(event) => updateReview((current) => ({ ...current, endDate: event.target.value || null }))}
                  />
                </label>
              </>
            ) : null}
            {review.datePrecision === 'month' ? (
              <label className="field" htmlFor="lanier-event-month">
                Event month
                <input
                  id="lanier-event-month"
                  type="month"
                  value={review.eventMonth ?? ''}
                  onChange={(event) =>
                    updateReview((current) => ({ ...current, eventMonth: event.target.value || null }))
                  }
                />
              </label>
            ) : null}
            <label className="field" htmlFor="lanier-archive-year">
              Archive year
              <input
                id="lanier-archive-year"
                type="number"
                min={2015}
                value={review.archiveYear}
                onChange={(event) =>
                  updateReview((current) => ({ ...current, archiveYear: Number(event.target.value) || current.archiveYear }))
                }
              />
            </label>
            <label className="field" htmlFor="lanier-posted-on">
              Posted date (America/Chicago)
              <input
                id="lanier-posted-on"
                type="date"
                value={review.postedOn ?? ''}
                onChange={(event) => updateReview((current) => ({ ...current, postedOn: event.target.value || null }))}
              />
            </label>
          </div>

          <h2>Team awards</h2>
          {review.teamAwards.length === 0 ? <p className="small">No team awards were extracted.</p> : null}
          {review.teamAwards.map((award, awardIndex) => (
            <div className="row" key={`award-${awardIndex}`}>
              <label className="field" htmlFor={`award-label-${awardIndex}`}>
                Award label
                <input
                  id={`award-label-${awardIndex}`}
                  value={award.label}
                  onChange={(event) =>
                    updateReview((current) => ({
                      ...current,
                      teamAwards: current.teamAwards.map((item, index) =>
                        index === awardIndex ? { ...item, label: event.target.value } : item,
                      ),
                    }))
                  }
                />
              </label>
              <label className="field" htmlFor={`award-placement-${awardIndex}`}>
                Placement
                <input
                  id={`award-placement-${awardIndex}`}
                  value={award.placement ?? ''}
                  onChange={(event) =>
                    updateReview((current) => ({
                      ...current,
                      teamAwards: current.teamAwards.map((item, index) =>
                        index === awardIndex ? { ...item, placement: event.target.value || null } : item,
                      ),
                    }))
                  }
                />
              </label>
              <button
                type="button"
                className="secondary"
                onClick={() =>
                  updateReview((current) => ({
                    ...current,
                    teamAwards: current.teamAwards.filter((_, index) => index !== awardIndex),
                  }))
                }
              >
                Remove award
              </button>
            </div>
          ))}
          <button
            type="button"
            className="secondary"
            onClick={() =>
              updateReview((current) => ({
                ...current,
                teamAwards: [...current.teamAwards, { label: 'Overall', placement: null, note: null }],
              }))
            }
          >
            Add team award
          </button>

          <h2>Event placements ({review.eventGroups.length} groups)</h2>
          <p className="small">
            Outcomes are public without names. Tick “Approve display name” only for names the school or coach has approved
            for the public site. Unticked names are left out of the CMS write completely.
          </p>
          {review.eventGroups.map((group, groupIndex) => (
            <fieldset key={`group-${groupIndex}`}>
              <legend>{group.event || 'Event'}</legend>
              <div className="row">
                <label className="field" htmlFor={`group-event-${groupIndex}`}>
                  Event name
                  <input
                    id={`group-event-${groupIndex}`}
                    value={group.event}
                    onChange={(event) =>
                      updateReview((current) => ({
                        ...current,
                        eventGroups: current.eventGroups.map((item, index) =>
                          index === groupIndex ? { ...item, event: event.target.value } : item,
                        ),
                      }))
                    }
                  />
                </label>
                <label className="inline" htmlFor={`group-omit-${groupIndex}`}>
                  <input
                    id={`group-omit-${groupIndex}`}
                    type="checkbox"
                    checked={Boolean(group.omit)}
                    onChange={(event) =>
                      updateReview((current) => ({
                        ...current,
                        eventGroups: current.eventGroups.map((item, index) =>
                          index === groupIndex ? { ...item, omit: event.target.checked } : item,
                        ),
                      }))
                    }
                  />
                  Omit this event group
                </label>
              </div>
              {group.placements.map((placement, placementIndex) => {
                const baseId = `group-${groupIndex}-placement-${placementIndex}`;
                return (
                  <div className="placement" key={baseId}>
                    <div className="row">
                      <label className="field" htmlFor={`${baseId}-outcome`}>
                        Outcome
                        <input
                          id={`${baseId}-outcome`}
                          value={placement.outcome}
                          onChange={(event) =>
                            updateReview((current) => ({
                              ...current,
                              eventGroups: current.eventGroups.map((item, index) =>
                                index === groupIndex
                                  ? {
                                      ...item,
                                      placements: item.placements.map((row, rowIndex) =>
                                        rowIndex === placementIndex ? { ...row, outcome: event.target.value } : row,
                                      ),
                                    }
                                  : item,
                              ),
                            }))
                          }
                        />
                      </label>
                      <label className="inline" htmlFor={`${baseId}-approve`}>
                        <input
                          id={`${baseId}-approve`}
                          type="checkbox"
                          disabled={!placement.sourceEntrantLabel}
                          checked={placement.approved}
                          onChange={(event) =>
                            updateReview((current) => ({
                              ...current,
                              eventGroups: current.eventGroups.map((item, index) =>
                                index === groupIndex
                                  ? {
                                      ...item,
                                      placements: item.placements.map((row, rowIndex) =>
                                        rowIndex === placementIndex
                                          ? {
                                              ...row,
                                              approved: event.target.checked,
                                              entrantDisplay: event.target.checked
                                                ? row.entrantDisplay ?? row.sourceEntrantLabel
                                                : null,
                                            }
                                          : row,
                                      ),
                                    }
                                  : item,
                              ),
                            }))
                          }
                        />
                        Approve display name
                      </label>
                      <label className="field" htmlFor={`${baseId}-display`}>
                        Public display name
                        <input
                          id={`${baseId}-display`}
                          value={placement.entrantDisplay ?? ''}
                          placeholder={placement.sourceEntrantLabel ?? 'No entrant label in report'}
                          disabled={!placement.approved}
                          onChange={(event) =>
                            updateReview((current) => ({
                              ...current,
                              eventGroups: current.eventGroups.map((item, index) =>
                                index === groupIndex
                                  ? {
                                      ...item,
                                      placements: item.placements.map((row, rowIndex) =>
                                        rowIndex === placementIndex
                                          ? { ...row, entrantDisplay: event.target.value }
                                          : row,
                                      ),
                                    }
                                  : item,
                              ),
                            }))
                          }
                        />
                      </label>
                      <label className="field" htmlFor={`${baseId}-note`}>
                        Note (optional)
                        <input
                          id={`${baseId}-note`}
                          value={placement.note ?? ''}
                          onChange={(event) =>
                            updateReview((current) => ({
                              ...current,
                              eventGroups: current.eventGroups.map((item, index) =>
                                index === groupIndex
                                  ? {
                                      ...item,
                                      placements: item.placements.map((row, rowIndex) =>
                                        rowIndex === placementIndex
                                          ? { ...row, note: event.target.value || null }
                                          : row,
                                      ),
                                    }
                                  : item,
                              ),
                            }))
                          }
                        />
                      </label>
                      <label className="inline" htmlFor={`${baseId}-omit`}>
                        <input
                          id={`${baseId}-omit`}
                          type="checkbox"
                          checked={Boolean(placement.omit)}
                          onChange={(event) =>
                            updateReview((current) => ({
                              ...current,
                              eventGroups: current.eventGroups.map((item, index) =>
                                index === groupIndex
                                  ? {
                                      ...item,
                                      placements: item.placements.map((row, rowIndex) =>
                                        rowIndex === placementIndex ? { ...row, omit: event.target.checked } : row,
                                      ),
                                    }
                                  : item,
                              ),
                            }))
                          }
                        />
                        Omit this row
                      </label>
                    </div>
                    <p className="small">
                      Printed label: {placement.sourceEntrantLabel ?? 'none'}
                      {placement.approved
                        ? ' - approved display name will be sent to the CMS.'
                        : ' - not approved; name will be omitted from the CMS write.'}
                    </p>
                  </div>
                );
              })}
            </fieldset>
          ))}

          <div className="row">
            <label className="field" htmlFor="lanier-summary">
              Public summary (optional)
              <textarea
                id="lanier-summary"
                rows={3}
                maxLength={600}
                value={review.summary}
                onChange={(event) => updateReview((current) => ({ ...current, summary: event.target.value }))}
              />
            </label>
            <label className="field" htmlFor="lanier-completeness">
              Completeness
              <select
                id="lanier-completeness"
                value={review.completeness}
                onChange={(event) =>
                  updateReview((current) => ({
                    ...current,
                    completeness: event.target.value as ReviewedResult['completeness'],
                  }))
                }
              >
                <option value="complete">Complete - all intended rows confirmed</option>
                <option value="partial">Partial - some rows omitted or unclear</option>
              </select>
            </label>
          </div>
          <div className="row">
            <label className="field" htmlFor="lanier-slug">
              Public URL slug
              <input
                id="lanier-slug"
                value={review.slugOverride ?? slugPreview}
                onChange={(event) => updateReview((current) => ({ ...current, slugOverride: event.target.value }))}
              />
            </label>
          </div>
          <p className="small">
            Public path: <code>/results/{slugPreview}/</code>. Keep the slug stable for corrections. Re-uploading the same
            report opens the existing result instead of making a duplicate.
          </p>

          {outcome && editHref ? (
            <div className="status">
              <p>
                {outcome.status === 'existing'
                  ? 'An existing result already matches this report. It was opened without changing it.'
                  : 'Draft saved. The editor opens automatically.'}
              </p>
              <a className="button-link primary" href={editHref}>
                {outcome.status === 'existing' ? 'Open existing result' : 'Open draft in Studio'}
              </a>
            </div>
          ) : null}

          <div className="actions">
            <button type="button" className="primary" onClick={() => void createDraft()} disabled={!canCreate}>
              {stage === 'saving' ? 'Saving...' : 'Create draft'}
            </button>
            <button type="button" className="secondary" onClick={chooseAnother} disabled={stage === 'saving'}>
              Choose another PDF
            </button>
            <IntentLink className="button-link" intent="create" params={{ type: 'tournamentResult' }}>
              Enter result manually
            </IntentLink>
          </div>
          <p className="small">
            After the draft opens in the editor, check the content and tick “Approved for the public site”, then select
            Publish. Automatic extraction never publishes.
          </p>
        </>
      ) : null}
    </div>
  );
}

export const uploadResultsPdfTool: Tool = {
  name: 'upload-results-pdf',
  title: 'Upload results PDF',
  component: UploadResultsPdfTool,
};

export default UploadResultsPdfTool;
