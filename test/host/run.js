'use strict';
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { randomUUID, createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseArgs } = require('node:util');

const id = 'intellsmi.comment-translate';
const source = 'ct-acceptance.host-driver-local';
const regressions = {
    '316': 'REGRESSION_316_CRLF_FENCE',
    '319': 'REGRESSION_319_INLINE',
    '328': 'REGRESSION_328_INIT'
};
const sha256 = data => createHash('sha256').update(data).digest('hex');
const write = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });

async function inspect(file) {
    const data = fs.readFileSync(file);
    const archive = await require('jszip').loadAsync(data);
    const manifest = JSON.parse(await archive.file('extension/package.json').async('string'));
    assert.equal(manifest.publisher + '.' + manifest.name, id);
    assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
    assert.match(manifest.main, /^\.\/dist\/extension(?:\.js)?$/);
    assert.ok(!manifest.extensionDependencies?.length && !manifest.extensionPack?.length);
    const entry = await archive.file('extension/dist/extension.js').async('nodebuffer');
    return { id, version: manifest.version, vsixSha256: sha256(data), entrySha256: sha256(entry) };
}

function isolatedEnv(root, capture) {
    const env = {};
    for (const key of ['PATH', 'SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT', 'SystemDrive',
        'ProgramFiles', 'ProgramFiles(x86)', 'LANG', 'LC_ALL', 'DISPLAY', 'XAUTHORITY']) {
        if (process.env[key]) env[key] = process.env[key];
    }
    for (const key of ['HOME', 'APPDATA', 'LOCALAPPDATA', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'TMP']) {
        env[key] = path.join(root, key);
        fs.mkdirSync(env[key]);
    }
    env.USERPROFILE = env.HOME;
    env.TEMP = env.TMPDIR = env.TMP;
    if (capture) env.CT_CAPTURE_DESKTOP = '1';
    return env;
}

function execute(command, args, env, cwd, log) {
    // No shell or inherited CI secrets. Keep both streams even on install/startup failures.
    const fd = fs.openSync(log, 'wx');
    try {
        const result = spawnSync(command, args, {
            env, cwd, timeout: 150000, killSignal: 'SIGKILL', stdio: ['ignore', fd, fd]
        });
        if (result.error) throw result.error;
        assert.equal(result.status, 0, path.basename(log) + ' failed, exit ' + (result.signal || result.status));
    } finally {
        fs.closeSync(fd);
    }
}

function launch(desktop, phase, report, config, out, root, vsix) {
    const { resolveCliPathFromVSCodeExecutablePath } = require('@vscode/test-electron');
    const dir = path.join(root, phase);
    const extensions = path.join(dir, 'extensions');
    const profile = path.join(dir, 'profile');
    const workspace = path.join(dir, 'workspace');
    const driver = path.join(dir, 'driver');
    const result = path.join(dir, 'result.json');
    const capture = phase === report.suite && config.capture;
    for (const folder of [extensions, path.join(profile, 'User'), path.join(workspace, '.vscode')]) {
        fs.mkdirSync(folder, { recursive: true });
    }
    fs.cpSync(path.join(__dirname, 'driver'), driver, { recursive: true });
    const settings = {
        'commentTranslate.source': source, 'commentTranslate.targetLanguage': 'zh-CN',
        'commentTranslate.hover.enabled': true, 'commentTranslate.hover.content': false,
        'commentTranslate.browse.enabled': false, 'commentTranslate.mutualTranslate': false
    };
    write(path.join(workspace, '.vscode/settings.json'), settings);
    write(path.join(profile, 'User/settings.json'), {
        ...settings, 'telemetry.telemetryLevel': 'off', 'update.mode': 'none',
        'extensions.autoCheckUpdates': false, 'extensions.autoUpdate': false,
        'workbench.startupEditor': 'none', 'workbench.tips.enabled': false,
        'editor.hover.enabled': false, 'http.proxy': 'http://127.0.0.1:9', 'http.proxySupport': 'override'
    });
    write(path.join(dir, 'config.json'), {
        ...config, phase, capture, extensions, workspace, result, runId: report.runId, source
    });
    const env = isolatedEnv(dir, capture);
    const common = ['--user-data-dir=' + profile, '--extensions-dir=' + extensions, '--disable-telemetry'];
    const install = [...common, '--install-extension', vsix, '--force'];
    const log = name => path.join(out, phase + '-' + name + '.log');
    if (process.platform === 'win32') {
        // Invoke the bundled CLI without cmd.exe reinterpreting paths containing spaces.
        const folder = path.dirname(desktop);
        const files = fs.globSync(['resources/app/out/cli.js', '*/resources/app/out/cli.js'], { cwd: folder });
        assert.equal(files.length, 1, 'expected one bundled VS Code CLI');
        execute(desktop, [path.join(folder, files[0]), ...install],
            { ...env, ELECTRON_RUN_AS_NODE: '1' }, dir, log('install'));
    } else {
        execute(resolveCliPathFromVSCodeExecutablePath(desktop), install, env, dir, log('install'));
    }
    const args = [...common, '--disable-updates', '--skip-welcome', '--skip-release-notes',
        '--disable-workspace-trust', '--disable-gpu', '--disable-extension=github.copilot',
        '--disable-extension=github.copilot-chat', '--proxy-server=http://127.0.0.1:9',
        '--extensionDevelopmentPath=' + driver, '--extensionTestsPath=' + path.join(driver, 'suite.js'), workspace];
    if (process.platform === 'linux') args.push('--no-sandbox');
    let evidence;
    try {
        execute(desktop, args, env, dir, log('desktop'));
    } finally {
        if (fs.existsSync(result)) {
            evidence = JSON.parse(fs.readFileSync(result, 'utf8'));
            report.phases.push(evidence);
        }
    }
    assert.equal(evidence?.runId, report.runId, 'missing or stale host result');
    assert.equal(evidence.phase, phase);
    assert.ok(!evidence.error && evidence.installed.active && evidence.requests.length);
    assert.ok(evidence.sources.length && evidence.sources.every(s => s.unchanged));
    if (capture) assert.equal(evidence.preview.screenshot, 'preview.png');
    assert.ok(evidence.code === 'PASS' || (regressions[phase] && evidence.code === regressions[phase]));
    return evidence.code;
}

async function main() {
    const { values: { vsix, suite, out } } = parseArgs({
        options: { vsix: { type: 'string' }, suite: { type: 'string' }, out: { type: 'string' } }
    });
    assert.ok(path.isAbsolute(out), '--out requires an absolute directory');
    fs.mkdirSync(out, { recursive: true });
    const file = path.join(out, 'report.json');
    const report = {
        runId: randomUUID(), suite, status: 'error', code: 'HOST_ERROR', passed: false, exitCode: 1,
        platform: process.platform, arch: process.arch, phases: [],
        driver: require('./package.json').version, node: process.version,
        desktop: process.env.CT_VSCODE_VERSION || '1.150.0',
        base: process.env.CT_BASE_SHA, head: process.env.CT_HEAD_SHA,
        checkout: process.env.CT_CHECKOUT_SHA || process.env.GITHUB_SHA, tree: process.env.CT_TREE_SHA
    };
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-'));
    try {
        assert.ok(!fs.existsSync(file), 'use a fresh output directory for each run');
        assert.ok(suite === 'smoke' || Object.hasOwn(regressions, suite), 'invalid suite');
        assert.match(report.desktop, /^\d+\.\d+\.\d+$/);
        assert.ok(path.isAbsolute(vsix) && /\.vsix$/i.test(vsix), 'expected an absolute VSIX path');
        const artifact = path.join(root, 'candidate.vsix');
        fs.copyFileSync(vsix, artifact);
        const extension = await inspect(artifact);
        Object.assign(report, extension);
        const config = { ...extension, desktop: report.desktop };
        if (process.env.CT_CAPTURE_DESKTOP === '1' && ['316', '319'].includes(suite)) {
            const output = path.join(out, 'preview.png');
            assert.ok(!fs.existsSync(output), 'existing preview image');
            config.capture = { pid: require('./driver/capture').checkDisplay(), output };
        }
        const { downloadAndUnzipVSCode } = require('@vscode/test-electron');
        const desktop = await downloadAndUnzipVSCode({
            version: report.desktop, cachePath: path.join(root, 'desktop'), timeout: 120000
        });
        // A second clean profile prevents the LF control from satisfying CRLF through the cache.
        if (suite === '316') launch(desktop, 'lf', report, config, out, root, artifact);
        const code = launch(desktop, suite, report, config, out, root, artifact);
        const passed = code === 'PASS';
        Object.assign(report, { code, status: passed ? 'passed' : 'regression', passed, exitCode: passed ? 0 : 2 });
    } catch (error) {
        report.error = error.stack;
        console.error(error.message);
    } finally {
        try {
            fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
        } catch (error) {
            console.error('Failed to clean isolated profile:', error.code);
        }
    }
    write(file, report);
    console.log(JSON.stringify({ runId: report.runId, suite, status: report.status, code: report.code, file }));
    process.exitCode = report.exitCode;
}

main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
