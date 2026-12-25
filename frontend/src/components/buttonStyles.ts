/**
 * Class names for the dashboard's button styles, shared by <Button> and by
 * links that should look like buttons (<ButtonLink>). Kept in a .ts file so
 * component files only export components (needed for fast refresh).
 *
 * Variants follow the wireframes:
 * - primary:   blue-600 fill, the one main action on a screen
 * - secondary: white with a zinc-400 border
 * - strong:    white with a 2px zinc-900 border, for consequential actions
 *              that are not the default (Deny, Freeze all agents)
 * - dark:      zinc-900 fill, for the kill switch
 */
export type ButtonVariant = 'primary' | 'secondary' | 'strong' | 'dark';
export type ButtonSize = 'md' | 'sm';

const BASE =
  'inline-flex items-center justify-center gap-2 rounded-md font-medium no-underline transition-colors ' +
  'disabled:cursor-not-allowed disabled:opacity-50';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-blue-600 font-semibold text-white hover:bg-blue-700 hover:text-white',
  secondary: 'border border-zinc-400 bg-white text-zinc-900 hover:bg-zinc-50 hover:text-zinc-900',
  strong: 'border-2 border-zinc-900 bg-white font-semibold text-zinc-900 hover:bg-zinc-100 hover:text-zinc-900',
  dark: 'bg-zinc-900 font-semibold text-white hover:bg-zinc-700 hover:text-white',
};

const SIZES: Record<ButtonSize, string> = {
  // 44px is the minimum touch-target size used across the wireframes.
  md: 'min-h-touch px-4',
  sm: 'min-h-[40px] px-3',
};

export function buttonClasses(variant: ButtonVariant = 'secondary', size: ButtonSize = 'md'): string {
  return `${BASE} ${VARIANTS[variant]} ${SIZES[size]}`;
}
