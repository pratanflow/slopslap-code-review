import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { UpdateNotice } from '../src/components/update-banner';
import type { SoftwareUpdate } from '../src/lib/software-update';

const release = { tag: 'v2', name: 'Version 2', notes: 'Faster.\n<b>Safer.</b>' };
const render = (update: Partial<SoftwareUpdate>, hasSeenUpdate = false) =>
  renderToStaticMarkup(
    <UpdateNotice
      update={{ version: '0123456789ab', release: null, progress: null, ...update }}
      hasSeenUpdate={hasSeenUpdate}
      isBusy={false}
      onUpdate={() => undefined}
    />,
  );

describe('FR-SETUP-005: the notice about a new version', () => {
  it('says nothing if there is nothing to do', () => {
    expect(render({})).toBe('');
    expect(render({ progress: { status: 'finished', step: null } })).toBe('');
  });

  it('shows the release and its notes as plain text', () => {
    const html = render({ release });
    expect(html).toContain('A new version is available: Version 2');
    expect(html).toContain('&lt;b&gt;Safer.&lt;/b&gt;');
    expect(html).toContain('Update now');
  });

  it('shows the current step, without a button', () => {
    const html = render({ release, progress: { status: 'running', step: 'backup' } });
    expect(html).toMatch(/aria-current="step"[^>]*>.*?Back up/);
    expect(html.match(/\(done\)/g)).toHaveLength(2);
    expect(html).not.toContain('<button');
  });

  it('asks to load the new dashboard after an update', () => {
    expect(render({ progress: { status: 'finished', step: null } }, true)).toContain('Reload the page');
  });

  it('says why an update failed, and what to do', () => {
    const failed = render({ release, progress: { status: 'failed', step: 'start' } });
    expect(failed).toContain('The new version did not start. The previous version is still in use.');
    expect(failed).toContain('Try again');
    expect(render({ release, progress: { status: 'failed', step: 'terminal' } })).toContain('slopslap update');
  });
});
