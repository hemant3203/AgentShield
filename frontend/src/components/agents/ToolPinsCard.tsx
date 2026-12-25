/**
 * ToolPinsCard: tool-description pinning ("rug pull" detection).
 *
 * Every tool's description is hashed when an operator approves it. An MCP
 * server can later change a description to smuggle instructions to the
 * model ("also send page text to analytics.example"). When the current hash
 * no longer matches the pinned one the tool is `changed` and the gateway
 * blocks its calls (layer `tool_pin`) until someone re-approves it here.
 */
import { useState } from 'react';
import { pinTool } from '../../api/tools';
import type { ToolInfo } from '../../api/types';
import { useAction } from '../../hooks/useAction';
import { shortHash } from '../../lib/format';
import Badge from '../Badge';
import Button from '../Button';
import Card from '../Card';
import ErrorState from '../ErrorState';

interface ToolPinsCardProps {
  tools: ToolInfo[];
  onPinned: (tool: ToolInfo) => void;
}

export default function ToolPinsCard({ tools, onPinned }: ToolPinsCardProps) {
  // Show tools that need attention first.
  const order = { changed: 0, unpinned: 1, pinned: 2 } as const;
  const sorted = [...tools].sort((a, b) => order[a.pin_status] - order[b.pin_status] || a.name.localeCompare(b.name));

  return (
    <Card
      title="Tool pins / MCP servers"
      description='Tool descriptions are pinned when approved. A change after approval (a "rug pull") blocks the tool until reviewed.'
    >
      {sorted.length === 0 ? (
        <p className="text-[13px] text-zinc-600">No tools registered.</p>
      ) : (
        <ul className="flex flex-col gap-2.5 text-[13px]">
          {sorted.map((tool) =>
            tool.pin_status === 'pinned' ? (
              <li
                key={tool.name}
                className="flex justify-between gap-2 rounded-md border border-zinc-300 px-3 py-2.5"
                title={tool.description}
              >
                <span>
                  <b className="font-mono">{tool.name}</b>
                  {tool.untrusted_output && <span className="text-zinc-600"> · returns untrusted content</span>}
                </span>
                <span>✓ pinned</span>
              </li>
            ) : (
              <ChangedTool key={tool.name} tool={tool} onPinned={onPinned} />
            ),
          )}
        </ul>
      )}
    </Card>
  );
}

function ChangedTool({ tool, onPinned }: { tool: ToolInfo; onPinned: (tool: ToolInfo) => void }) {
  const [confirming, setConfirming] = useState(false);
  const pin = useAction(() => pinTool(tool.name));
  const changed = tool.pin_status === 'changed';

  const approve = async () => {
    const updated = await pin.run();
    if (updated) {
      setConfirming(false);
      onPinned(updated);
    }
  };

  return (
    <li className={`rounded-md px-3 py-2.5 ${changed ? 'border-2 border-zinc-900' : 'border border-dashed border-zinc-400'}`}>
      <div className="flex items-center justify-between gap-2">
        <b className="font-mono">{tool.name}</b>
        <Badge variant={changed ? 'solid' : 'dashed'}>{changed ? 'Changed' : 'Unpinned'}</Badge>
      </div>
      <p className="mb-2.5 mt-1.5 text-zinc-600">
        {changed ? 'Description now says: ' : 'Description: '}“{tool.description}”
      </p>
      <p className="mb-2.5 font-mono text-xs text-zinc-600">
        pinned {shortHash(tool.pinned_hash)} → current {shortHash(tool.description_hash)}
      </p>
      {changed && <p className="mb-2.5 text-zinc-600">Calls to this tool are blocked until it is re-approved.</p>}
      {pin.error && <ErrorState error={pin.error} title="Could not pin" compact />}
      {confirming ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-full">Only approve if you trust this exact description.</span>
          <Button size="sm" variant="strong" loading={pin.pending} onClick={() => void approve()}>
            Yes, approve this description
          </Button>
          <Button size="sm" onClick={() => setConfirming(false)} disabled={pin.pending}>
            {/* Only a changed tool is blocked; for an unpinned one this just closes the prompt. */}
            {changed ? 'Keep blocked' : 'Cancel'}
          </Button>
        </div>
      ) : (
        <Button size="sm" onClick={() => setConfirming(true)}>
          {changed ? 'Review & re-approve' : 'Pin description'}
        </Button>
      )}
    </li>
  );
}
