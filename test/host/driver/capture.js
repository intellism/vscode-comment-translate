'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function checkDisplay() {
    assert.equal(process.platform, 'linux', 'capture requires Linux xvfb-run');
    const { DISPLAY, XAUTHORITY } = process.env;
    const match = /^:(\d+)(?:\.0)?$/.exec(DISPLAY);
    assert.ok(match && XAUTHORITY && path.basename(path.dirname(XAUTHORITY)).startsWith('xvfb-run.'),
        'capture requires a private xvfb-run display and authority file');
    const display = ':' + match[1];
    const pid = fs.readFileSync('/tmp/.X' + match[1] + '-lock', 'utf8').trim();
    assert.match(pid, /^\d+$/);
    const proc = '/proc/' + pid;
    assert.equal(fs.statSync(proc).uid, process.getuid());
    assert.equal(fs.realpathSync(proc + '/exe'), fs.realpathSync('/usr/bin/Xvfb'));
    const args = fs.readFileSync(proc + '/cmdline', 'utf8').split('\0');
    assert.ok(args.includes(display) && args.includes('-auth'));
    assert.equal(args[args.indexOf('-auth') + 1], XAUTHORITY);
    return pid;
}

function capture({ pid, output }) {
    assert.equal(process.env.CT_CAPTURE_DESKTOP, '1');
    assert.equal(checkDisplay(), pid, 'display changed during the run');
    execFileSync('/usr/bin/import', ['-window', 'root', output], { timeout: 15000 });
    assert.ok(fs.statSync(output).size > 0);
}

module.exports = { checkDisplay, capture };
