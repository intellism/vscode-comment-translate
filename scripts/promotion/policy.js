'use strict';
// A dispatch selects expected bytes. Git, GitHub and the archive must independently agree.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { matrix } = require('../release-prepare');
const repo = 'intellism/vscode-comment-translate';
const owner = 442894;
const repository = 153733322;
const workflow = 463591021;
const sourcePath = '.github/workflows/pr.yml';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const version = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;
const suites = Object.entries(matrix).flatMap(([os, tests]) =>
    tests.map(test => [test, os === 'linux' ? 'ubuntu-latest' : 'windows-latest']));

function checkPins(p) {
    for (const key of ['revision', 'tree', 'driver', 'base', 'previousCommit']) assert.match(p[key], /^[a-f0-9]{40}$/);
    for (const key of ['archive', 'sha256', 'notesSha256', 'entrySha256']) assert.match(p[key], /^[a-f0-9]{64}$/);
    for (const key of ['run', 'artifact']) assert.match(p[key], /^[1-9]\d{0,14}$/);
    for (const key of ['version', 'marketplace']) assert.match(p[key], version);
    assert.equal(p.previousTag, 'v' + p.marketplace);
    assert.ok(['master', 'codex/release-preparation'].includes(p.driverRef));
}

function checkSource(pin, { project, definition, run, jobs, artifact }, phase) {
    // The frozen preparation run predates the introduction of the rehearse job.
    // Neither the response length nor any dispatch field selects the older layout.
    const historical = phase === 'rehearse';
    if (historical) assert.deepEqual(pin, require('./accepted.json'), 'historical source');
    else assert.equal(pin.driverRef, 'master', 'master source required');
    assert.ok(project.id === repository && project.full_name === repo && project.owner.id === owner &&
        project.default_branch === 'master' && project.fork === false && project.visibility === 'public', 'wrong repository');
    assert.ok(definition.id === workflow && definition.path === sourcePath && definition.state === 'active', 'workflow identity');
    assert.ok(run.repository.id === repository && run.head_repository.id === repository &&
        run.repository.full_name === repo && run.head_repository.full_name === repo, 'source repository');
    assert.ok(String(run.id) === pin.run && run.workflow_id === workflow && run.path === sourcePath &&
        run.event === 'workflow_dispatch' && run.display_title === 'VSIX release · ' + pin.revision, 'source run');
    assert.ok(run.head_branch === pin.driverRef && run.head_sha === pin.driver, 'source driver');
    assert.deepEqual(run.referenced_workflows, [{
        path: repo + '/.github/workflows/release-prepare.yml@' + pin.driver,
        ref: 'refs/heads/' + pin.driverRef, sha: pin.driver
    }], 'assembly driver');
    assert.ok(run.actor.id === owner && run.triggering_actor.id === owner, 'source actor');
    assert.equal(run.run_attempt, 1, 'source attempt');
    assert.ok(run.status === 'completed' && run.conclusion === 'success', 'source conclusion');
    const required = ['Comment Translate / build', 'Comment Translate / verify',
        'release / Verify release evidence and preserve the original package',
        ...suites.map(([test, os]) => 'VS Code / ' + test + ' / ' + os)];
    if (!historical) required.push('rehearse');
    assert.equal(jobs.total_count, required.length, 'job count');
    assert.ok(Array.isArray(jobs.jobs) && jobs.jobs.length === required.length, 'job array length');
    assert.deepEqual(jobs.jobs.map(job => job.name).sort(), required.sort(), 'source jobs');
    for (const job of jobs.jobs) {
        assert.ok(job.run_id === run.id && job.head_sha === pin.driver && job.run_attempt === 1, 'source job identity');
        assert.equal(job.status, 'completed', 'source job status');
        assert.equal(job.conclusion, job.name === 'rehearse' ? 'skipped' : 'success', 'incomplete source job');
    }
    assert.ok(String(artifact.id) === pin.artifact && artifact.name === 'release-candidate', 'artifact ID');
    assert.deepEqual(artifact.workflow_run, { id: run.id, repository_id: repository, head_repository_id: repository,
        head_branch: pin.driverRef, head_sha: pin.driver }, 'artifact provenance');
    assert.ok(artifact.expired === false && Date.parse(artifact.expires_at) > Date.now(), 'expired artifact');
    assert.equal(artifact.digest, 'sha256:' + pin.archive, 'artifact digest');
}

function checkCommit(pin, tree, parents) {
    assert.equal(tree, pin.tree, 'candidate tree');
    assert.deepEqual(parents, [pin.base], 'candidate parent');
}

function checkMarket(pin, market, phase) {
    assert.ok(market?.MoreInfo && Array.isArray(market.Versions) &&
        market.Versions.every(v => typeof v?.version === 'string'), 'invalid Marketplace listing');
    const target = pin.version;
    const expected = phase === 'after-market' ? target : pin.marketplace;
    assert.equal(market.MoreInfo.UniqueIdentifierValue, 'intellsmi.comment-translate', 'Marketplace ID');
    assert.equal(market.MoreInfo.VersionValue, expected, 'Marketplace version');
    const versions = market.Versions.map(v => v.version);
    assert.ok(versions.includes(expected), 'missing store baseline');
    for (const item of versions) {
        assert.match(item, version, 'unknown store version');
        const cmp = (a, b) => a.localeCompare(b, 'en', { numeric: true });
        assert.ok(cmp(item, expected) <= 0 && (item === target ? expected === target : cmp(item, target) < 0),
            'duplicate or newer store version');
    }
    if (phase === 'after-market') {
        assert.equal(versions.filter(v => v === target).length, 1, 'duplicate store receipt');
        assert.equal(market.ExtensionProperties?.['Microsoft.VisualStudio.Services.VsixSha256'], pin.sha256,
            'Marketplace VSIX digest');
    }
}

function checkGitHub(pin, tags, releases, latest) {
    assert.equal(latest.tag_name, pin.previousTag, 'GitHub baseline');
    assert.ok(Array.isArray(releases) && releases.length > 0 && releases.length < 100 &&
        releases.some(r => r.id === latest.id && r.tag_name === pin.previousTag), 'incomplete release list');
    const expected = 'v' + pin.version;
    for (const release of releases) {
        assert.ok(release.draft === false && release.prerelease === false &&
            typeof release.tag_name === 'string' && ![expected, pin.version].includes(release.tag_name), 'existing or pending release');
    }
    assert.ok(tags.includes(pin.previousCommit + '\trefs/tags/' + pin.previousTag), 'previous tag moved');
    assert.ok(!tags.some(line => [expected, pin.version].some(tag => line.endsWith('refs/tags/' + tag))), 'existing tag');
}

function authorize(ctx, branch, env, policies, runs) {
    assert.ok(ctx.GITHUB_REPOSITORY === repo && ctx.GITHUB_REPOSITORY_ID === String(repository) &&
        ctx.GITHUB_REPOSITORY_OWNER_ID === String(owner) && ctx.GITHUB_ACTOR_ID === String(owner) &&
        ctx.GITHUB_ACTOR === 'intellism' && ctx.GITHUB_TRIGGERING_ACTOR === 'intellism', 'owner dispatch only');
    assert.ok(ctx.GITHUB_EVENT_NAME === 'workflow_dispatch' && ctx.GITHUB_REF === 'refs/heads/master' &&
        ctx.GITHUB_WORKFLOW_REF === repo + '/.github/workflows/publish.yml@refs/heads/master' &&
        ctx.GITHUB_WORKFLOW_SHA === ctx.GITHUB_SHA && branch.commit.sha === ctx.GITHUB_SHA, 'workflow or master drift');
    assert.ok(branch.protected === true && ctx.GITHUB_REF_PROTECTED === 'true', 'unprotected master');
    assert.ok(ctx.GITHUB_RUN_ATTEMPT === '1' && runs.total_count === 1 && runs.workflow_runs.length === 1 &&
        String(runs.workflow_runs[0].id) === ctx.GITHUB_RUN_ID, 'replay or rerun');
    const current = runs.workflow_runs[0];
    assert.ok(current.run_attempt === 1 && current.actor.id === owner && current.triggering_actor.id === owner &&
        current.event === 'workflow_dispatch' && current.path === '.github/workflows/publish.yml' &&
        current.head_sha === ctx.GITHUB_SHA && current.head_branch === 'master' &&
        current.repository.id === repository && current.head_repository.id === repository, 'actual dispatch identity');
    assert.ok(env.name === 'production' && Number.isSafeInteger(env.id) && env.id > 0 &&
        env.deployment_branch_policy?.custom_branch_policies === true &&
        env.deployment_branch_policy.protected_branches === false, 'production protection');
    assert.ok(policies.total_count === 1 && policies.branch_policies.length === 1 &&
        policies.branch_policies[0].type === 'branch' && policies.branch_policies[0].name === 'master', 'deployment branches');
    const reviewers = env.protection_rules.filter(r => r.type === 'required_reviewers');
    assert.ok(reviewers.length === 1 && reviewers[0].prevent_self_review === false &&
        reviewers[0].reviewers.length === 1 && reviewers[0].reviewers[0].type === 'User' &&
        reviewers[0].reviewers[0].reviewer.id === owner, 'owner review required');
}

function checkApproval(approvals, id) {
    const applicable = approvals.filter(review => review.environments.some(e => e.id === id && e.name === 'production'));
    assert.ok(applicable.length > 0 && applicable.every(review =>
        review.state === 'approved' && review.user.id === owner), 'missing production approval');
}

module.exports = { repo, suites, sha, checkPins, checkSource, checkCommit, checkMarket, checkGitHub,
    authorize, checkApproval };
