import InlineAlert from '@/components/kokonutui/inline-alert';
import ShapeHero, { type HeroShape } from '@/components/kokonutui/shape-hero';
import { SignInButton } from '@/components/sign-in-button';

const PILL = 'h-12 px-6 text-base font-medium tracking-tight';
const OUTLINE = 'border border-zinc-300 bg-white text-zinc-900';
const SOLID = 'bg-zinc-900 text-white';
const ACCENT = 'bg-orange-500 text-zinc-950';

const problem = (content: string, look: string): HeroShape => ({ id: content, content, className: `${PILL} ${look}` });
const dot = (id: string, look: string): HeroShape => ({ id, className: look });

/** Problems that a review looks for. */
const SHAPES: HeroShape[] = [
  problem('Race condition', SOLID),
  problem('Unchecked null', OUTLINE),
  dot('dot-1', `size-14 ${ACCENT}`),
  problem('Off by one', OUTLINE),
  problem('Data loss', ACCENT),
  problem('Swallowed error', OUTLINE),
  dot('dot-2', `size-12 ${SOLID}`),
  problem('Missing permission check', OUTLINE),
  problem('Divide by zero', SOLID),
  dot('dot-3', `size-16 ${OUTLINE}`),
  problem('Duplicate logic', OUTLINE),
  problem('Leaked secret', SOLID),
  dot('dot-4', `size-12 ${ACCENT}`),
  problem('Wrong rounding', OUTLINE),
  problem('Broken contract', OUTLINE),
];

export function SignInHero({ apiUrl, message }: { apiUrl: string; message: string }) {
  return (
    <ShapeHero
      className="min-h-[calc(100dvh-4rem)] pt-16 sm:pt-24"
      title="Slap the slop before you merge"
      description="AI reviews of your pull requests that show their evidence. You decide what to merge."
      shapes={SHAPES}
      actions={
        <div className="flex flex-col items-center gap-4">
          <SignInButton apiUrl={apiUrl} getReturnUrl={() => window.location.origin} />
          {message && (
            <InlineAlert role="alert" tone="error" title={message} className="text-left" />
          )}
        </div>
      }
    />
  );
}
