'use strict';
// A single GitHub-only completion of the original release. No "not received" input exists.
const assert = require('node:assert/strict');
const { checkApproval } = require('./policy');

const original = Object.freeze({
    version: '3.1.1', run: '51284373633', artifact: '17643585143',
    merge: 'f8bfa6d44bcea406b6844d23f27266d94f93f02c',
    revision: 'd1f95a3d8bb646dce3e2c2ad00d5b099a10085d3',
    tree: '865a177bc78b05d55b3bb86ba8fee6603975aad5',
    base: '0a83de2f98afd7cb6d32ae2a1d403831bbf6405f',
    previousCommit: '008012f76816c1f57c3e05846c77ed01fea72f2c',
    archive: 'a2b59d400fc336bf9cf0067c365f6f1d95fd5df3214124bd131ff0c7610e9fd4',
    sha256: 'ca355bd9ca1b4cfa981cf5752a9b6591fcc48f9fd8d3c7032d56bd86177b6d78',
    entrySha256: '72f58820f6acaac9e43c0aa67b71771269cdeafc40cbd548cf88a0170099daf0',
    notesSha256: 'e49dc263e334e6ab9187b938774e4ddcb4e9dcdd6471866df9d748c453c1d04b'
});
const files = new Set([
    '.github/workflows/pr.yml', '.github/workflows/publish.yml', 'docs/publishing.md',
    'scripts/governance.test.js',
    ...['deliver.js', 'diagnostics.js', 'policy.js', 'recovery.js', 'synthetic.js', 'verify.js',
        'visibility.js', 'tools/marketplace.js', 'tools/offline.js', 'tools/fake-runner.js',
        'tools/package.json', 'tools/package-lock.json'].map(file => 'scripts/promotion/' + file)
]);

function recoveryPins(request, deployment, git) {
    for (const field of ['version', 'run', 'artifact']) {
        assert.equal(request[field], original[field], 'recovery input');
    }
    const history = sha => git('show', '-s', '--format=%T %P', sha).split(' ');
    const { merge, base, tree, revision, previousCommit } = original;
    assert.deepEqual(history(merge), [tree, base, revision], 'original merge');
    assert.equal(git('rev-parse', 'refs/tags/v3.1.0^{commit}'), previousCommit, 'previous tag moved');
    // One reviewed infrastructure PR, one commit, normal merge with exactly its tree.
    const [deployed, first, second, ...rest] = history(deployment);
    assert.ok(first === merge && /^[a-f0-9]{40}$/.test(second) && !rest.length, 'deployment parents');
    assert.deepEqual(history(second), [deployed, merge], 'deployment tree or history');
    const paths = git('diff', '--no-renames', '--name-only', merge, deployment).split('\n');
    assert.ok(paths.includes('.github/workflows/publish.yml') && paths.includes('scripts/promotion/recovery.js') &&
        paths.every(file => files.has(file)), 'unreviewed deployment scope');
    const entries = git('ls-tree', deployment, '--', ...paths).split('\n');
    assert.ok(entries.length === paths.length && entries.every(line => /^100644 blob [0-9a-f]{40}\t/.test(line)),
        'deployment file type');
    return { ...original, operation: request.operation, driver: base, driverRef: 'master',
        previousTag: 'v3.1.0', marketplace: '3.1.0' };
}

function checkIncident(ctx, get, environment) {
    const failed = 51295255776;
    const list = get('/actions/workflows/publish.yml/runs?per_page=100');
    assert.ok(list.total_count === 2 && list.workflow_runs.length === 2, 'other publication runs');
    const [current, prior] = list.workflow_runs;
    // run_number also detects deleted intervening runs. authorize() checks the current actor and ref.
    assert.ok(String(current.id) === ctx.GITHUB_RUN_ID && current.head_sha === ctx.GITHUB_SHA &&
        current.run_number === 2 && current.run_attempt === 1 && current.status === 'in_progress' &&
        current.conclusion === null && current.workflow_id === 465102104, 'recovery replay');
    assert.ok(prior.id === failed && prior.run_number === 1 && prior.run_attempt === 1 &&
        prior.workflow_id === current.workflow_id && prior.path === '.github/workflows/publish.yml' &&
        prior.repository.id === 153733322 && prior.head_repository.id === 153733322 &&
        prior.event === 'workflow_dispatch' && prior.head_branch === 'master' && prior.head_sha === original.merge &&
        prior.actor.id === 442894 && prior.triggering_actor.id === 442894 &&
        prior.status === 'completed' && prior.conclusion === 'failure', 'incident identity');
    const path = '/actions/runs/' + failed;
    checkApproval(get(path + '/approvals'), environment);
    const { total_count, jobs } = get(path + '/attempts/1/jobs');
    assert.ok(total_count === 3 && jobs.length === 3, 'incident job count');
    for (const [id, name, result] of [[158456275285, 'preflight', 'success'],
        [158456497347, 'marketplace', 'failure'], [158457362794, 'release', 'skipped']]) {
        const job = jobs.find(j => j.id === id);
        assert.ok(job?.run_id === failed && job.head_sha === original.merge && job.run_attempt === 1 &&
            job.name === name && job.status === 'completed' && job.conclusion === result, 'incident jobs');
    }
}
module.exports = { original, recoveryPins, checkIncident };
