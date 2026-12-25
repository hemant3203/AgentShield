/**
 * Layout: the app shell shared by every route.
 *
 * Desktop (lg and up): fixed-width white sidebar on the left, scrolling
 * content on the right, as in the wireframes.
 * Narrow screens: a top bar with the logo and a "Menu" button that shows
 * the same sidebar below it, so the dashboard is usable on a phone during
 * an incident.
 */
import { useState } from 'react';
import { Outlet } from 'react-router-dom';
import ShieldIcon from './ShieldIcon';
import Sidebar from './Sidebar';

export default function Layout() {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:p-2"
      >
        Skip to content
      </a>

      <header className="flex items-center justify-between border-b border-zinc-300 bg-white px-4 py-3 lg:hidden">
        <span className="flex items-center gap-2.5">
          <ShieldIcon />
          <span className="text-[17px] font-bold">AgentShield</span>
        </span>
        <button
          type="button"
          aria-expanded={menuOpen}
          aria-controls="main-nav"
          onClick={() => setMenuOpen((open) => !open)}
          className="min-h-touch rounded-md border border-zinc-400 px-4"
        >
          {menuOpen ? 'Close' : 'Menu'}
        </button>
      </header>

      <div
        id="main-nav"
        className={`${menuOpen ? 'block' : 'hidden'} border-b border-zinc-300 bg-white lg:sticky lg:top-0 lg:block lg:h-screen lg:w-60 lg:shrink-0 lg:overflow-y-auto lg:border-b-0 lg:border-r`}
      >
        <Sidebar onNavigate={() => setMenuOpen(false)} />
      </div>

      <main id="main" className="flex min-w-0 flex-1 flex-col gap-6 px-4 pb-10 pt-7 sm:px-8">
        <Outlet />
      </main>
    </div>
  );
}
