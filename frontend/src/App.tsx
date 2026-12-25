/**
 * Root component. For now it only proves the toolchain works (React renders
 * and Tailwind classes apply); routing and the real screens arrive in the
 * following commits.
 */
export default function App() {
  return (
    <main className="flex min-h-screen items-center justify-center p-8">
      <div className="rounded-lg border border-zinc-300 bg-white p-6">
        <h1 className="text-2xl font-bold">AgentShield</h1>
        <p className="mt-1 text-zinc-600">Dashboard scaffold is running.</p>
      </div>
    </main>
  );
}
