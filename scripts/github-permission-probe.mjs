// Show what a GitHub App installation token can learn about a user's repository access (OQ-01).
// Manual experiment against controlled repositories. It is not part of CI because it needs a real App key.
// It only reads GitHub data. The one POST request creates the short-lived installation token.
//
// Usage: node scripts/github-permission-probe.mjs <org> <user,user> <repo,repo>
// Environment: GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY_PATH
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';

const [org, userList, repoList] = process.argv.slice(2);
const { GITHUB_APP_ID: appId, GITHUB_APP_PRIVATE_KEY_PATH: keyPath } = process.env;
if (!org || !userList || !repoList || !appId || !keyPath) {
  console.error('Usage: GITHUB_APP_ID=... GITHUB_APP_PRIVATE_KEY_PATH=... node scripts/github-permission-probe.mjs <org> <user,user> <repo,repo>');
  process.exit(1);
}
const users = userList.split(',');
const repos = repoList.split(',');

// Each set is requested as a narrowed token, to find the smallest one that answers every question.
const permissionSets = [
  { metadata: 'read' },
  { metadata: 'read', members: 'read' },
  { metadata: 'read', administration: 'read' },
  { metadata: 'read', members: 'read', administration: 'read' },
];

function createAppJwt() {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  // Backdate iat by a minute to tolerate clock drift, as GitHub recommends.
  const body = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({ iat: now - 60, exp: now + 300, iss: appId })}`;
  const signature = sign('RSA-SHA256', Buffer.from(body), createPrivateKey(readFileSync(keyPath)));
  return `${body}.${signature.toString('base64url')}`;
}

async function github(token, path, init = {}) {
  const response = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'user-agent': 'slopslap-permission-probe',
      'x-github-api-version': '2022-11-28',
    },
  });
  // An incomplete list could hide a grant, so stop instead of reporting a partial answer.
  if (response.headers.get('link')?.includes('rel="next"')) throw new Error(`Paginated response: ${path}`);
  return { status: response.status, body: response.status === 204 ? null : await response.json() };
}

/** Return the described value, or the HTTP status when GitHub refuses the request. */
const describe = ({ status, body }, read) => (status === 200 ? read(body) : `HTTP ${status}`);

const jwt = createAppJwt();
const installation = await github(jwt, `/orgs/${org}/installation`);
if (installation.status !== 200) throw new Error(`Installation lookup failed: HTTP ${installation.status}`);

for (const permissions of permissionSets) {
  const created = await github(jwt, `/app/installations/${installation.body.id}/access_tokens`, {
    method: 'POST',
    body: JSON.stringify({ permissions, repositories: repos }),
  });
  if (created.status !== 201) throw new Error(`Token request failed: HTTP ${created.status}`);
  const token = created.body.token;
  console.log(`\nToken permissions: ${Object.keys(permissions).join(', ')}`);

  // Check repositories concurrently. Requests within one repository stay sequential to limit the load on GitHub.
  const rows = await Promise.all(repos.map(async (repo) => {
    const repoRows = [];
    const base = `/repos/${org}/${repo}`;
    const direct = await github(token, `${base}/collaborators?affiliation=direct&per_page=100`);
    const teams = await github(token, `${base}/teams?per_page=100`);
    for (const user of users) {
      const effective = await github(token, `${base}/collaborators/${user}/permission`);
      const viaTeams = [];
      for (const team of teams.status === 200 ? teams.body : []) {
        const membership = await github(token, `/orgs/${org}/teams/${team.slug}/memberships/${user}`);
        // Keep a 404 as is: GitHub returns it both for a non-member and for a token without members access.
        viaTeams.push(`${team.slug}=${team.permission} (${describe(membership, (m) => m.state)})`);
      }
      repoRows.push({
        repo,
        user,
        effective: describe(effective, (b) => b.role_name || b.permission),
        direct: describe(direct, (list) => list.find((c) => c.login === user)?.role_name ?? '-'),
        teams: describe(teams, () => viaTeams.join(', ') || '-'),
      });
    }
    return repoRows;
  }));
  console.table(rows.flat());
}
