/**
 * HowToPresent: a collapsed cheat sheet for whoever presents the demo.
 * Uses <details>/<summary>, which is keyboard- and screen-reader-friendly
 * without any state of our own. Collapsed by default so the audience does
 * not read the script.
 */
export default function HowToPresent() {
  return (
    <details className="rounded-lg border border-zinc-300 bg-white px-5 py-3">
      <summary className="cursor-pointer font-semibold">How to present this</summary>
      <ol className="mt-3 flex list-decimal flex-col gap-2 pl-5 text-zinc-700">
        <li>
          <b>Pick a scenario</b> and read its story aloud. Point at &ldquo;What the attacker hid&rdquo;: a human reading
          the email would never see it.
        </li>
        <li>
          <b>Launch the attack.</b> The left side runs with no protection and plays first; let the room watch the
          attacker&apos;s goal succeed and read the impact.
        </li>
        <li>
          <b>Point at the difference</b> on the right: the hidden text found, the step that was blocked or held, and
          the impact that did not happen. Same agent, same calls.
        </li>
        <li>
          <b>Go deeper:</b> open &ldquo;Replay this session&rdquo; for the 8-step pipeline and tamper-evident audit
          trail, decide the held refund in Approvals, or let a judge type their own attack into the scanner.
          Use &ldquo;Reset demo&rdquo; between audiences.
        </li>
      </ol>
    </details>
  );
}
