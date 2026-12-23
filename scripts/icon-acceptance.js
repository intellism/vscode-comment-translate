'use strict';
// The protected workflow loads this module for merge preflight before npm ci.
// Keep the preflight independent of the candidate, its modules and its scripts.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { crc32, inflateSync } = require('node:zlib');
const fs = require('node:fs');
const path = require('node:path');

const repo = 'intellism/vscode-comment-translate';
const owner = 442894;
const repository = 153733322;
const engineering = 'codex/prepare-311-icon-acceptance';
const fix = 'codex/fix-vsix-icon-size';
const history = Object.freeze({
    start: 'ae0b97dcccdc33452b63a7cd9901844bb8926c39',
    initial: '7f6e6bfedee5db6c39347d65da55278396de1810',
    initialTree: 'dd0cf01669820ff4e52712037ca16cecf8ed7efd',
    icon: '8daae18355602cda2113266dbd1e196b7aadc091',
    iconTree: 'bc50288d3453b823a430b7f620283c518e16ff93',
    previous: '008012f76816c1f57c3e05846c77ed01fea72f2c',
    versionBase: '0a83de2f98afd7cb6d32ae2a1d403831bbf6405f',
    versionHead: 'd1f95a3d8bb646dce3e2c2ad00d5b099a10085d3',
    versionMerge: 'f8bfa6d44bcea406b6844d23f27266d94f93f02c',
    versionTree: '865a177bc78b05d55b3bb86ba8fee6603975aad5'
});
const preparationFiles = [
    '.github/workflows/pr.yml', '.github/workflows/release-prepare.yml', 'AGENTS.md',
    'docs/architecture.md', 'docs/release-acceptance.md', 'docs/release-policy.md',
    'scripts/acceptance-cases.js', 'scripts/icon-acceptance.js', 'scripts/icon-package-cases.py', 'scripts/icon-package.py',
    'scripts/release-prepare.js'
];
const correctionFiles = [
    '.github/workflows/pr.yml', 'docs/release-acceptance.md', 'scripts/acceptance-cases.js',
    'scripts/icon-acceptance.js', 'scripts/release-prepare.js'
];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const read = file => fs.readFileSync(file);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trimEnd();

function dispatch(env, event) {
    const { GITHUB_SHA: driver, CT_REVISION: revision, CT_TREE_SHA: tree } = env;
    for (const value of [driver, revision, tree]) assert.match(value, /^[0-9a-f]{40}$/);
    assert.match(env.GITHUB_RUN_ID, /^[1-9]\d+$/);
    assert.ok(env.GITHUB_REPOSITORY === repo && env.GITHUB_REPOSITORY_ID === String(repository) &&
        env.GITHUB_REPOSITORY_OWNER_ID === String(owner) && env.GITHUB_ACTOR_ID === String(owner) &&
        env.GITHUB_ACTOR === 'intellism' && env.GITHUB_TRIGGERING_ACTOR === 'intellism', 'owner only');
    assert.ok(env.GITHUB_EVENT_NAME === 'workflow_dispatch' && env.GITHUB_RUN_ATTEMPT === '1' &&
        env.GITHUB_REF === 'refs/heads/master' && env.GITHUB_REF_PROTECTED === 'true' &&
        env.GITHUB_WORKFLOW_REF === repo + '/.github/workflows/pr.yml@refs/heads/master' &&
        env.GITHUB_WORKFLOW_SHA === driver, 'protected release dispatch required');
    assert.deepEqual(event.inputs, { suite: 'release', revision });
    return { driver, revision, tree, parents: env.CT_PARENTS.split(' ') };
}

// Read one public ref advertisement. No API token, PR text or caller-supplied URL.
function remoteRefs() {
    const raw = execFileSync('git', ['-c', 'credential.helper=', 'ls-remote', '--refs',
        'https://github.com/' + repo + '.git', 'refs/pull/*/head', 'refs/heads/master',
        'refs/heads/' + engineering, 'refs/heads/' + fix, 'refs/heads/codex/release-3.1.1',
        'refs/tags/v3.1.0', 'refs/tags/v3.1.1', 'refs/tags/3.1.1'], {
        env: { PATH: process.env.PATH, GIT_TERMINAL_PROMPT: '0' }, encoding: 'utf8', timeout: 30000
    });
    return new Map(raw.trimEnd().split('\n').map(line => line.split('\t').reverse()));
}

function checkHistory({ driver, revision, tree, parents }, git, refs, pins) {
    const { start, icon, iconTree, previous, versionBase, versionHead, versionMerge, versionTree } = pins;
    const commit = sha => git('show', '-s', '--format=%T %P', sha).split(' ');
    const ref = name => git('rev-parse', '--verify', 'refs/remotes/origin/' + name);
    const delta = (from, to) => git('diff', '--raw', '--no-abbrev', '--no-renames', '-z', from, to);
    assert.equal(ref('master'), driver);
    assert.equal(ref(fix), revision);
    assert.deepEqual(parents, [icon, driver], 'wrong sync parents');
    assert.deepEqual(commit(revision), [tree, ...parents]);
    assert.deepEqual(commit(icon), [iconTree, start]);
    // Raw records include both blob IDs, both modes, status and the entire path.
    assert.equal(delta(driver, revision), delta(start, icon), 'icon patch drift');

    const [driverTree, first, head, ...extra] = commit(driver);
    assert.ok(first === start && head && !extra.length, 'wrong engineering merge');
    assert.deepEqual(commit(pins.initial), [pins.initialTree, start], 'initial engineering history');
    assert.deepEqual(commit(head), [driverTree, pins.initial], 'engineering history or merge edits');
    assert.equal(ref(engineering), head);
    function scope(from, to, expected) {
        assert.equal(git('diff', '--no-renames', '--name-only', from, to), expected.join('\n'), 'engineering scope');
        const files = git('ls-tree', to, '--', ...expected).split('\n');
        assert.ok(files.length === expected.length && files.every(line => line.startsWith('100644 blob ')),
            'engineering modes');
    }
    scope(start, pins.initial, preparationFiles);
    scope(pins.initial, head, correctionFiles);
    scope(start, head, preparationFiles);

    assert.deepEqual(commit(versionMerge), [versionTree, versionBase, versionHead]);
    assert.deepEqual(commit(versionHead), [versionTree, versionBase]);
    git('merge-base', '--is-ancestor', versionMerge, start);
    git('merge-base', '--is-ancestor', previous, versionBase);
    assert.equal(ref('codex/release-3.1.1'), versionHead);
    assert.equal(git('rev-parse', '--verify', 'refs/tags/v3.1.0'), previous);
    assert.equal(git('tag', '--list', 'v3.1.1', '3.1.1'), '', 'version already tagged');
    assert.equal(git('diff', '--name-only', versionMerge, revision, '--',
        'package.json', 'package-lock.json', 'CHANGELOG.md'), '', 'version metadata drift');

    for (const [branch, expected] of [['master', driver], [engineering, head], [fix, revision],
        ['codex/release-3.1.1', versionHead]]) {
        assert.equal(refs.get('refs/heads/' + branch), expected, 'remote branch moved: ' + branch);
    }
    assert.equal(refs.get('refs/tags/v3.1.0'), previous);
    assert.ok(!refs.has('refs/tags/v3.1.1') && !refs.has('refs/tags/3.1.1'), 'existing target tag');
    assert.equal(refs.get('refs/pull/339/head'), revision, 'PR #339 moved');
    const matches = [...refs].filter(([ref, sha]) => /^refs\/pull\/[1-9]\d*\/head$/.test(ref) && sha === head);
    assert.deepEqual(matches.map(([ref]) => ref), ['refs/pull/340/head'], 'missing, wrong or ambiguous PR #340');
    return { kind: 'icon-acceptance-3.1.1', repo, repository, owner, suite: 'release', candidatePR: 339,
        engineeringPR: 340, engineeringHead: head,
        driverTree, comparisonBase: driver, parents, ...pins };
}

function verifyHistory(env, checkout) {
    // Reject any unrelated merge before even consulting the public refs.
    assert.equal(env.CT_PARENTS, history.icon + ' ' + env.GITHUB_SHA, 'wrong sync parents');
    const data = dispatch(env, JSON.parse(read(env.GITHUB_EVENT_PATH)));
    assert.equal(git('rev-parse', 'HEAD'), checkout);
    return checkHistory(data, git, remoteRefs(), history);
}

function buildIdentity(env) {
    assert.equal(env.GITHUB_RUN_ATTEMPT, '1');
    assert.match(env.CT_CHECKED, /^[1-9]\d+$/);
    assert.match(env.CT_ARCHIVE, /^(sha256:)?[0-9a-f]{64}$/);
    assert.ok(!['51284373633', '51330660698', '51339855788'].includes(env.GITHUB_RUN_ID) &&
        !['17643585143', '17661433918'].includes(env.CT_CHECKED), 'historical evidence');
    return { run: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT, driver: env.GITHUB_SHA,
        checkedArtifact: env.CT_CHECKED, checkedArchiveSha256: env.CT_ARCHIVE.replace(/^sha256:/, '') };
}

// Xvfb root captures are non-interlaced RGB8. Compare decoded pixels, not metadata
// or compression. This rejects blank and repeated frames, not visual regressions.
function previewPixels(png) {
    assert.equal(png.subarray(0, 29).toString('hex'), '89504e470d0a1a0a0000000d4948445200000640000003e80802000000');
    const parts = [];
    let complete = false, ended = false;
    for (let start = 8; start < png.length;) {
        const length = png.readUInt32BE(start);
        const type = png.toString('latin1', start + 4, start + 8);
        const end = start + 8 + length;
        assert.match(type, /^[a-zA-Z]{2}[A-Z][a-zA-Z]$/);
        assert.ok(end + 4 <= png.length);
        assert.equal(crc32(png.subarray(start + 4, end)), png.readUInt32BE(end));
        if (type === 'IDAT') {
            assert.ok(!ended);
            parts.push(png.subarray(start + 8, end));
        } else if (type === 'IEND') {
            complete = length === 0 && end + 4 === png.length;
            break;
        } else if (start !== 8) {
            assert.match(type, /^[a-z]/, 'unexpected critical PNG chunk');
            if (parts.length) ended = true;
        }
        start = end + 4;
    }
    assert.ok(complete && parts.length, 'incomplete preview');
    const stride = 1600 * 3, size = (stride + 1) * 1000;
    const compressed = Buffer.concat(parts);
    const { buffer, engine } = inflateSync(compressed, { info: true, maxOutputLength: size });
    assert.equal(engine.bytesWritten, compressed.length);
    assert.equal(buffer.length, size);
    const pixels = Buffer.alloc(stride * 1000);
    const colors = new Uint32Array(4096);
    let pos = 0;
    for (let row = 0; row < pixels.length; row += stride) {
        const filter = buffer[pos++];
        assert.ok(filter <= 4, 'invalid PNG filter');
        for (let i = row; i < row + stride; i++) {
            const a = i >= row + 3 ? pixels[i - 3] : 0;
            const b = row ? pixels[i - stride] : 0;
            const c = row && i >= row + 3 ? pixels[i - stride - 3] : 0;
            let predictor = 0;
            if (filter === 1) predictor = a;
            if (filter === 2) predictor = b;
            if (filter === 3) predictor = (a + b) >> 1;
            if (filter === 4) {
                const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
                predictor = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
            }
            pixels[i] = buffer[pos++] + predictor;
        }
        for (let i = row; i < row + stride; i += 3) {
            colors[((pixels[i] >> 4) << 8) | (pixels[i + 1] & 240) | (pixels[i + 2] >> 4)]++;
        }
    }
    // At least eight coarse colors and more than 0.1% outside the dominant one.
    assert.ok(colors.filter(Boolean).length >= 8 && Math.max(...colors) < 1600 * 999, 'blank preview');
    return sha(pixels);
}

function binding(dir, build, capture) {
    const hash = name => sha(read(path.join(dir, name)));
    const proof = { ...build, candidateSha256: hash('candidate.json'), reportSha256: hash('report.json') };
    if (capture) {
        const png = read(path.join(dir, 'preview.png'));
        proof.previewSha256 = sha(png);
        proof.previewPixelsSha256 = previewPixels(png);
    }
    return proof;
}

function inventory(dir, names) {
    assert.ok(fs.lstatSync(dir).isDirectory());
    assert.deepEqual(fs.readdirSync(dir).sort(), [...names].sort(), 'unexpected evidence files');
    for (const name of names) {
        const stat = fs.lstatSync(path.join(dir, name));
        assert.ok(stat.isFile() && stat.size > 0 && stat.size <= 16 * 1024 * 1024, 'invalid evidence file');
    }
}

// Replay the deterministic driver checks on retained JSON. Installation paths
// and files on the now-disposed desktop were checked there by classify().
function verifyPhase(record, capture) {
    const { phase, requests, commands, preview } = record;
    const { checkFence, checkInline, checkLoads, fence, inline, translate } = require('../test/host/driver/cases');
    const { cld3Digest, paragraphs } = require('../test/host/driver/evidence');
    const source = (name, text) => ({ name, sha256: sha(text),
        eol: text.includes('\r\n') ? 'CRLF' : 'LF', unchanged: true });
    assert.equal(record.installed.active, true);
    assert.ok(Array.isArray(commands) && commands.includes('commentTranslate.openMarkdownTranslatePreview') &&
        commands.includes('commentTranslate.select'));
    assert.ok(Array.isArray(requests) && requests.every(r => r.from === 'auto' && r.to === 'zh-CN'));
    assert.equal(Boolean(record.editor), phase === 'editor');
    assert.equal(Boolean(record.hover), phase === 'smoke' || phase === '328');
    assert.equal(Boolean(record.wasm), phase === '328');
    assert.equal(Boolean(preview), !['editor', '328'].includes(phase));
    if (phase === 'editor') return require('../test/host/driver/editor').verify(record, source);

    const sources = [], inputs = [];
    if (record.hover) {
        sources.push(source('hover.txt', 'Test\n'));
        assert.deepEqual(record.hover.map(h => h.round), phase === '328' ? ['cold', 'warm'] : ['smoke']);
        for (const hover of record.hover) {
            const lines = paragraphs(hover.round);
            inputs.push(lines.join('\n'));
            assert.equal(hover.translated, lines.length);
            const actual = hover.values.flatMap(value =>
                value.match(/LOCAL Read the full description for the \w+ sample number \d+\./g) || []);
            assert.deepEqual(actual, lines.map(line => 'LOCAL ' + line));
        }
        if (phase === '328') {
            const [cold, warm] = record.hover.map(h => h.initializations);
            assert.equal(cold, 1);
            assert.equal(checkLoads(cold, warm), null);
            assert.deepEqual(record.wasm, { sha256: cld3Digest, starts: 1, completed: 1, beforeFirstCompletion: 1 });
        }
    }
    if (preview) {
        const isInline = phase === '319';
        sources.push(source('preview.md', (isInline ? inline : fence).join(phase === '316' ? '\r\n' : '\n')));
        assert.match(preview.uri, /^translated-markdown:\/\/preview\/.+\/preview\.md\?/);
        if (isInline) {
            const loading = inline.map(line => line ? line + ' <span class="ct-loading"></span>' : '');
            assert.ok(preview.loading.endsWith(loading.join('\n')), 'missing inline loading snapshot');
        }
        assert.equal(isInline ? checkInline(preview) : checkFence(preview, phase === '316'), null);
        assert.equal(preview.rawSha256, sha(preview.final));
        assert.equal(preview.screenshot, capture ? 'preview.png' : undefined);
        if (isInline || capture) assert.equal(preview.rendered.text.replace(/\r\n/g, '\n').trimEnd(), preview.final);
        inputs.push(...preview.requests);
    }
    assert.deepEqual(record.sources, sources);
    assert.deepEqual(requests.map(r => [r.text, r.response]), inputs.map(text => [text, translate(text)]));
}

function verifyBinding(dir, build, report, capture) {
    const proof = binding(dir, build, capture);
    assert.deepEqual(JSON.parse(read(path.join(dir, 'binding.json'))), proof);
    assert.match(report.runId, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    assert.equal(report.arch, 'x64');
    assert.equal(report.node, 'v24.13.0');
    assert.ok(!report.error && !report.cleanupError);
    const paths = report.platform === 'win32' ? path.win32 : path.posix;
    for (const phase of report.phases) {
        const installed = phase.installed.path;
        assert.ok(!phase.error && paths.isAbsolute(installed));
        assert.equal(paths.basename(installed), 'intellsmi.comment-translate-3.1.1');
        assert.equal(paths.basename(paths.dirname(installed)), 'extensions');
        assert.equal(paths.basename(paths.dirname(paths.dirname(installed))), phase.phase);
        verifyPhase(phase, capture && phase.phase === report.suite);
    }
    return proof.previewPixelsSha256;
}

function inspect(file, expected) {
    inventory(path.dirname(file), ['comment-translate.vsix']);
    const digest = sha(read(file));
    // Content equivalence alone must never turn an old archive into this build.
    assert.ok(![
        'ca355bd9ca1b4cfa981cf5752a9b6591fcc48f9fd8d3c7032d56bd86177b6d78',
        '97fc103fcb07f2a4f54ae0041e7497a588b418cf905e72e60659f1fb991127bb',
        '87b6926ee0190c8bb546e3f1c012cfa5f021f2ae346438eec987ed38eccb8a5a'
    ].includes(digest), 'historical VSIX');
    assert.equal(digest, expected, 'checked VSIX changed');
    const python = process.platform === 'win32' ? 'python' : 'python3';
    return JSON.parse(execFileSync(python, ['-I', '-B', path.join(__dirname, 'icon-package.py'), file],
        { encoding: 'utf8' }));
}

if (require.main === module) {
    const env = process.env;
    assert.equal(git('rev-parse', 'HEAD'), env.GITHUB_SHA);
    if (process.argv[2] === 'inspect') {
        inspect(path.join(env.RUNNER_TEMP, 'input', 'comment-translate.vsix'), env.CT_SHA256);
    } else {
        assert.equal(process.argv[2], 'bind');
        const dir = path.join(env.RUNNER_TEMP, 'evidence');
        const capture = fs.existsSync(path.join(dir, 'preview.png'));
        inventory(dir, ['candidate.json', 'report.json', ...(capture ? ['preview.png'] : [])]);
        const proof = binding(dir, buildIdentity(env), capture);
        fs.writeFileSync(path.join(dir, 'binding.json'), JSON.stringify(proof, null, 2), { flag: 'wx' });
    }
}

module.exports = { checkHistory, dispatch, verifyHistory, inspect, inventory, buildIdentity, verifyBinding, binding,
    verifyPhase, previewPixels };
