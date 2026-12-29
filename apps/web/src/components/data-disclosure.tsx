'use client';

import { useEffect, useState } from 'react';
import { Fold } from '@/components/ui/fold';
import { fetchUser } from '@/lib/session';
import { AI_NAMES, type ReviewAi } from '@/lib/setup';

/** What an administrator must be able to read before connecting a repository (NFR-SEC-006). */
export function DataDisclosure({ apiUrl, isShort = false }: { apiUrl: string; isShort?: boolean }) {
  const [reviewAi, setReviewAi] = useState<ReviewAi | null>(null);
  useEffect(() => {
    // Without an answer, the text covers every choice.
    fetchUser(apiUrl).then((user) => setReviewAi(user?.reviewAi ?? null), () => {});
  }, [apiUrl]);
  // Without a known provider, one line would hide the most important part.
  return isShort && reviewAi ? <ShortDisclosure reviewAi={reviewAi} /> : <Disclosure reviewAi={reviewAi} />;
}

const PROVIDERS = { claudeCode: 'Anthropic', codex: 'OpenAI' };

/** A reminder for the person who has agreed to the same rules one step earlier. */
export function ShortDisclosure({ reviewAi }: { reviewAi: ReviewAi }) {
  return (
    <Fold
      title={
        reviewAi === 'openrouter'
          ? 'The changed code goes through OpenRouter, only to providers that do not keep it. Read all rules'
          : `The changed code goes to ${PROVIDERS[reviewAi]}, which may keep it or train on it. Read all rules`
      }
    >
      <DisclosureText reviewAi={reviewAi} />
    </Fold>
  );
}

/** The most important rule in two sentences, and all of them on request. */
export function Disclosure({ reviewAi }: { reviewAi: ReviewAi | null }) {
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-zinc-50 p-4 text-sm">
      <p>
        <span className="font-medium">Your code leaves this machine.</span>{' '}
        {reviewAi === null
          ? 'For each review, Slopslap sends the changed code to an AI provider, and writes the result on the pull request.'
          : reviewAi === 'openrouter'
            ? 'For each review, Slopslap sends the changed code through OpenRouter, only to providers that neither keep it nor train on it.'
            : `For each review, Slopslap sends the changed code to ${PROVIDERS[reviewAi]} with your ${AI_NAMES[reviewAi]} account. The terms and settings of the account apply, so ${PROVIDERS[reviewAi]} may keep it or train on it.`}
      </p>
      <Fold title="Read all rules">
        <DisclosureText reviewAi={reviewAi} />
      </Fold>
    </div>
  );
}

export function DisclosureText({ reviewAi }: { reviewAi: ReviewAi | null }) {
  const usesRouter = reviewAi === null || reviewAi === 'openrouter';
  const usesTool = reviewAi !== 'openrouter';
  return (
    <section aria-labelledby="disclosure-title" className="text-sm">
      <h3 id="disclosure-title" className="font-medium">
        How Slopslap uses your repository data
      </h3>
      <p className="mt-2">
        Slopslap sends code to an AI provider when it reviews a pull request. Reviews start automatically when a pull
        request is ready and after new commits. These rules apply to public and private repositories:
      </p>
      <dl className="mt-3 space-y-3 [&_dt]:font-medium">
        <div>
          <dt>What leaves Slopslap</dt>
          <dd>
            Code changes, the related code needed to check them, pull request titles and descriptions, and the possible
            problems found in them. To find related code, Slopslap also sends the names of other code files in the
            repository.
          </dd>
        </div>
        <div>
          <dt>Who processes it, and why</dt>
          <dd>
            An AI model provider looks for problems and checks whether each one is real.{' '}
            {reviewAi === null
              ? 'The operator of Slopslap chooses how the code gets there: through OpenRouter, or through an AI tool on the machine that runs Slopslap, such as Claude Code or Codex.'
              : usesRouter
                ? 'The code gets there through OpenRouter.'
                : `The code gets there through ${AI_NAMES[reviewAi]} on the machine that runs Slopslap, with the operator's own account.`}{' '}
            {reviewAi !== null && 'The operator can change this later.'}
          </dd>
        </div>
        <div>
          <dt>How long they keep it</dt>
          <dd>
            {usesRouter &&
              'With OpenRouter, Slopslap uses only routes with zero data retention, which do not store the content after processing, and which do not use it for training. If no such route is available, the review stops. '}
            {usesTool &&
              `With ${reviewAi === null ? 'an AI tool' : AI_NAMES[reviewAi]}, the terms and settings of the operator's own account apply. The provider may keep the content or use it for training, and Slopslap cannot prevent that. `}
            {reviewAi === null && 'Ask the operator which one is used.'}
          </dd>
        </div>
        {usesRouter && <div>
          <dt>Exceptions</dt>
          <dd>
            OpenRouter keeps request details such as token counts and response times. Content flagged as possible child
            sexual abuse material may be kept for review, reporting, or legal reasons. See{' '}
            <a
              className="underline underline-offset-4"
              href="https://openrouter.ai/docs/guides/privacy/data-collection"
            >
              OpenRouter&apos;s data policy
            </a>
            .
          </dd>
        </div>}
        <div>
          <dt>Who sees the results</dt>
          <dd>
            Slopslap writes them in comments on the pull request. Everyone who can read the repository can read the
            comments. In a public repository, that is everyone. The comments stay on GitHub after you disconnect.
          </dd>
        </div>
        <div>
          <dt>What Slopslap keeps</dt>
          <dd>
            Review reports, findings, feedback, and settings. After you disconnect a repository, they are kept for 30
            days so that you can restore them, and then deleted.
          </dd>
        </div>
      </dl>
    </section>
  );
}
