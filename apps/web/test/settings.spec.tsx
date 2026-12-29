import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DomainSettings } from '../src/components/domain-settings';
import { OperatorList } from '../src/components/operator-settings';
import { SystemState } from '../src/components/system-settings';
import { formatSize, listHours, type Machine, readDomain } from '../src/lib/machine';

const machine: Machine = {
  isManaged: true,
  version: '0123456789ab',
  isWorkerRunning: true,
  diskFreeBytes: 40e9,
  localUrl: 'http://localhost:4400',
  domain: null,
  callbackUrl: null,
  backups: [],
  backupHour: null,
  logs: null,
  task: null,
};
const showDomain = (more: Partial<Machine>) =>
  renderToStaticMarkup(<DomainSettings apiUrl="" machine={{ ...machine, ...more }} onChanged={() => {}} />);
const task = { kind: 'domain', domain: 'a.example.com', status: 'running', step: 'certificate', detail: null } as const;

describe('FR-SETUP-006: the domain', () => {
  it('says what to do first', () => {
    const html = showDomain({});
    expect(html).toContain('add an A record');
    expect(html).toContain('ports 80 and 443');
    expect(html).toContain('Use this domain');
  });

  it('locks the form while the machine works, and shows the reason of a failure', () => {
    const running = showDomain({ task });
    expect(running).toContain('Asking for a certificate');
    expect(running).toMatch(/<button[^>]*disabled/);
    const failed = showDomain({ task: { ...task, status: 'failed', detail: '<b>Timeout</b>' } });
    expect(failed).toContain('Nothing was changed');
    expect(failed).toContain('&lt;b&gt;Timeout');
    expect(failed).toContain('value="a.example.com"');
  });

  it('names the address that GitHub needs', () => {
    const callbackUrl = 'https://a.example.com/backend/api/auth/callback/github';
    expect(showDomain({ domain: 'a.example.com', callbackUrl })).toContain(callbackUrl);
  });

  it.each([
    ['Slop.Example.com ', 'slop.example.com'],
    ['https://slop.example.com/setup?x=1', 'slop.example.com'],
    ['localhost', null],
    ['a b.com', null],
    ['10.0.0.1', null],
  ])('reads %j as %j', (text, domain) => expect(readDomain(text)).toBe(domain));
});

describe('FR-SETUP-006: the other settings', () => {
  it('only offers to remove operators who can be removed', () => {
    const operators = [
      { githubId: '1', name: 'Alice', isYou: true, canRemove: false },
      { githubId: '2', name: 'bob', isYou: false, canRemove: true },
      { githubId: '3', name: null, isYou: false, canRemove: false },
    ];
    const html = renderToStaticMarkup(<OperatorList operators={operators} isBusy={false} onRemove={() => {}} />);
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain('Remove bob');
    expect(html).toContain('GitHub user 3');
  });

  it('warns if the worker does not run or the disk is almost full', () => {
    const show = (more: Partial<Machine>) =>
      renderToStaticMarkup(<SystemState machine={{ ...machine, ...more }} release={null} />);
    expect(show({})).not.toContain('Not running');
    expect(show({ isWorkerRunning: false })).toContain('Not running');
    expect(show({ diskFreeBytes: 2e9 })).toContain('An update needs more');
  });

  it('formats sizes and offers every hour once', () => {
    expect([0, 999, 1500, 40e9].map(formatSize)).toEqual(['0 B', '999 B', '1.5 KB', '40 GB']);
    expect(new Set(listHours().map(({ label }) => label)).size).toBe(24);
  });
});
