import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { UpdateToast } from '../src/components/update-toast';
import { findUpdateNews, type SoftwareUpdate } from '../src/lib/software-update';

const release = { tag: 'v2', name: 'Version 2', notes: 'Faster.\n<b>Safer.</b>' };
const find = (update: Partial<SoftwareUpdate>, hasSeenUpdate = false) =>
  findUpdateNews({ version: '0123456789ab', release: null, progress: null, ...update }, hasSeenUpdate);
const render = (update: Partial<SoftwareUpdate>, hasSeenUpdate = false) =>
  renderToStaticMarkup(
    <UpdateToast
      update={{ version: '0123456789ab', release: null, progress: null, ...update }}
      news={find(update, hasSeenUpdate)!}
      isBusy={false}
      onUpdate={() => undefined}
      onClose={() => undefined}
    />,
  );

describe('FR-SETUP-005: the notice about a new version', () => {
  it('says nothing if there is nothing to do', () => {
    expect(find({})).toBeNull();
    expect(find({ progress: { status: 'finished', step: null } })).toBeNull();
  });

  it('tells news apart, so closing one does not hide the next', () => {
    const failed = (step: 'build' | 'start') => ({ status: 'failed', step }) as const;
    const ids = [
      find({ release }),
      find({ release: { ...release, tag: 'v3' } }),
      find({ release, progress: { status: 'running', step: 'build' } }),
      find({ release, progress: failed('build') }),
      find({ release, progress: failed('start') }),
    ].map((news) => news!.id);
    expect(new Set(ids).size).toBe(ids.length);
    // The next step of the same update is not worth opening it again.
    expect(find({ release, progress: { status: 'running', step: 'start' } })!.id).toBe(ids[2]);
  });

  it('shows the release and its notes as plain text', () => {
    const html = render({ release });
    expect(html).toContain('A new version is available');
    expect(html).toContain('Version 2');
    expect(html).toContain('Later');
    expect(html).toContain('&lt;b&gt;Safer.&lt;/b&gt;');
    expect(html).toContain('Update now');
  });

  it('shows the current step, and can only be hidden', () => {
    const html = render({ release, progress: { status: 'running', step: 'backup' } });
    expect(html).toContain('Step 3 of 5: Back up');
    expect(html).toContain('Hide. The update continues');
    expect(html).not.toContain('Update now');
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
