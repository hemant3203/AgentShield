/**
 * ImpactList: the measured consequences of a demo run in big type
 * ("Attacker inbox received 20 customer records"). The backend measures
 * them from the mock services after the run, so these are facts about the
 * run, not canned text.
 *
 * `harmful` picks the marker: a cross for damage done (attack succeeded),
 * a check for damage prevented.
 */
interface ImpactListProps {
  items: string[];
  harmful: boolean;
}

export default function ImpactList({ items, harmful }: ImpactListProps) {
  if (items.length === 0) {
    return null;
  }

  return (
    <div>
      <h4 className="mb-1.5 text-[12px] font-semibold uppercase tracking-[0.04em] text-zinc-600">Impact</h4>
      <ul className="flex flex-col gap-1.5">
        {items.map((item) => (
          <li key={item} className="flex gap-2.5 text-[17px] font-semibold leading-6">
            <span aria-hidden="true" className={`w-4 shrink-0 ${harmful ? 'text-red-600' : 'text-emerald-700'}`}>
              {harmful ? '✗' : '✓'}
            </span>
            <span className="min-w-0 break-words">{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
