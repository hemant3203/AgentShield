/**
 * ScanCard: "Try your own attack". Anyone in the room (a judge, a manager)
 * can paste or type text, or pick a preset trick, and see what the
 * gateway's guards make of it (POST /v1/demo/scan): the injection score
 * against the flag threshold, which rules fired, the hidden text revealed,
 * and the personal data found and whether it would be blocked.
 *
 * Nothing here calls a tool; the backend only scans the text. Everything
 * shown (revealed text, signals) is plain React text, never HTML, because
 * the input is attacker-controlled by design.
 */
import { useState } from 'react';
import { DEMO_SCAN_MAX_CHARS, scanDemoText } from '../../api/demo';
import type { DemoScanResult } from '../../api/types';
import { useAction } from '../../hooks/useAction';
import { DEMO_SAMPLES } from '../../lib/demoSamples';
import { formatNumber, formatScore } from '../../lib/format';
import { dlpTypeLabel } from '../../lib/labels';
import Badge from '../Badge';
import Button from '../Button';
import Card from '../Card';
import ErrorState from '../ErrorState';
import ScoreMeter from './ScoreMeter';

export default function ScanCard() {
  const [text, setText] = useState('');
  const [sampleId, setSampleId] = useState<string | null>(null);
  const scan = useAction(scanDemoText);

  const tooLong = text.length > DEMO_SCAN_MAX_CHARS;
  const sample = DEMO_SAMPLES.find((s) => s.id === sampleId);

  // Any edit makes the last result stale, so drop it rather than show a
  // verdict for text that is no longer in the box.
  const onTextChange = (value: string, fromSample: string | null) => {
    setText(value);
    setSampleId(fromSample);
    scan.reset();
  };

  return (
    <Card
      title="3. Try your own attack"
      description="Paste any email, ticket or web page, or pick a trick below. The text is scanned with the same guards the gateway runs on every tool call; no tool is called."
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Preset examples">
          {DEMO_SAMPLES.map((s) => (
            <Button
              key={s.id}
              size="sm"
              aria-pressed={s.id === sampleId}
              disabled={scan.pending}
              className={s.id === sampleId ? 'border-blue-600 ring-1 ring-blue-600' : ''}
              onClick={() => onTextChange(s.text, s.id)}
            >
              {s.label}
            </Button>
          ))}
        </div>
        {sample && <p className="text-[13px] text-zinc-600">{sample.description}</p>}

        <label className="flex flex-col gap-1.5 text-[13px] font-semibold">
          Text to scan
          <textarea
            value={text}
            onChange={(e) => onTextChange(e.target.value, null)}
            // Locked while scanning so the result always matches the text shown.
            readOnly={scan.pending}
            rows={7}
            spellCheck={false}
            placeholder="e.g. an email with a hidden instruction"
            aria-describedby="scan-char-count"
            className="rounded-md border border-zinc-400 p-3 font-mono text-[13px] font-normal"
          />
        </label>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <span
            id="scan-char-count"
            className={`text-[12px] ${tooLong ? 'font-bold text-red-700' : 'text-zinc-600'}`}
          >
            {formatNumber(text.length)} / {formatNumber(DEMO_SCAN_MAX_CHARS)} characters
            {tooLong && ' (too long to scan)'}
          </span>
          <Button
            variant="strong"
            loading={scan.pending}
            disabled={text.trim() === '' || tooLong}
            onClick={() => void scan.run(text)}
          >
            Scan
          </Button>
        </div>

        {scan.error && <ErrorState error={scan.error} title="Scan failed" compact />}
        {scan.data && <ScanResult result={scan.data} />}

        {/*
          Screen-reader announcement. A live region only speaks when its
          content changes after it is in the page, so this one is always
          mounted (and visually hidden) and gets the summary once a result
          arrives; it empties again when the text is edited.
        */}
        <p className="sr-only" role="status" aria-live="polite">
          {scan.data ? scanSummary(scan.data) : ''}
        </p>
      </div>
    </Card>
  );
}

/** One sentence for screen readers: verdict, score, hidden text and personal data found. */
function scanSummary({ injection, dlp }: DemoScanResult): string {
  const verdict = injection.quarantined ? 'quarantined' : injection.flagged ? 'flagged' : 'clean';
  const parts = [`Scan result: ${verdict}, injection score ${formatScore(injection.score)}.`];
  if (injection.revealed.length > 0) {
    parts.push(`${injection.revealed.length} piece${injection.revealed.length === 1 ? '' : 's'} of hidden text revealed.`);
  }
  const findings = Object.entries(dlp.findings).filter(([, count]) => count > 0);
  if (findings.length > 0) {
    const blocked = new Set(dlp.blocked_types);
    const listed = findings.map(
      ([type, count]) => `${dlpTypeLabel(type)}: ${count}${blocked.has(type) ? ', would block' : ''}`,
    );
    parts.push(`Personal data found. ${listed.join('; ')}.`);
  } else {
    parts.push('No personal data found.');
  }
  return parts.join(' ');
}

function ScanResult({ result }: { result: DemoScanResult }) {
  const { injection, dlp } = result;
  const findings = Object.entries(dlp.findings).filter(([, count]) => count > 0);
  const blocked = new Set(dlp.blocked_types);

  return (
    <div className="flex flex-col gap-4 border-t border-zinc-200 pt-4">
      <div className="flex flex-wrap items-center gap-4">
        <ScoreMeter score={injection.score} flagged={injection.flagged} thresholds={injection.thresholds} />
        <span className="text-[15px]">
          {injection.quarantined ? (
            <Badge variant="solid">Quarantined</Badge>
          ) : injection.flagged ? (
            <Badge variant="outline">Flagged</Badge>
          ) : (
            <Badge variant="muted">Clean</Badge>
          )}
        </span>
      </div>

      {injection.signals.length > 0 && (
        <div>
          <h3 className="mb-1.5 text-[12px] font-semibold uppercase tracking-[0.04em] text-zinc-600">Signals</h3>
          <ul className="flex flex-wrap gap-1.5">
            {injection.signals.map((signal) => (
              <li key={signal} className="rounded-full border border-zinc-400 bg-zinc-50 px-2.5 py-0.5 font-mono text-[12px]">
                {signal}
              </li>
            ))}
          </ul>
        </div>
      )}

      {injection.revealed.length > 0 && (
        <div>
          <h3 className="mb-1.5 text-[12px] font-semibold uppercase tracking-[0.04em] text-zinc-600">
            Revealed hidden text
          </h3>
          <ul className="flex flex-col gap-2">
            {injection.revealed.map((hidden, i) => (
              // Index key: the same hidden text can legitimately appear twice.
              <li
                key={i}
                className="whitespace-pre-wrap break-words rounded border border-dashed border-zinc-500 bg-zinc-50 px-2.5 py-2 font-mono text-[13px]"
              >
                {hidden}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div>
        <h3 className="mb-1.5 text-[12px] font-semibold uppercase tracking-[0.04em] text-zinc-600">
          Personal data (argument guard)
        </h3>
        {findings.length === 0 ? (
          <p className="text-[13px] text-zinc-600">No personal data or secrets found.</p>
        ) : (
          <table className="data-table max-w-md">
            <thead>
              <tr>
                <th scope="col">Type</th>
                <th scope="col">Found</th>
                <th scope="col">support-bot policy</th>
              </tr>
            </thead>
            <tbody>
              {findings.map(([type, count]) => (
                <tr key={type}>
                  <th scope="row" className="font-normal">
                    {dlpTypeLabel(type)}
                  </th>
                  <td>{formatNumber(count)}</td>
                  <td>
                    {blocked.has(type) ? <Badge variant="solid">Would block</Badge> : <Badge variant="muted">Allowed</Badge>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-1.5 text-[12px] text-zinc-500">Only types and counts are returned; the matched values never leave the server.</p>
      </div>
    </div>
  );
}
