'use strict';
const { setTimeout: sleep } = require('node:timers/promises');
const { checkMarket } = require('./policy');
const { failure } = require('./diagnostics');

// One upload. Only an unambiguous, unchanged baseline can enter the wait loop.
async function confirmUpload(pin, upload, readMarket, now = () => performance.now(), wait = sleep) {
    await upload();
    const deadline = now() + 300000;
    for (let attempt = 1; now() < deadline; attempt++) {
        const remaining = deadline - now();
        if (remaining < 1) break;
        const started = now();
        let market;
        try {
            market = readMarket(Math.min(10000, Math.floor(remaining)));
        } catch (error) {
            console.log('Marketplace read', attempt, failure(error), 'exit',
                Number.isInteger(error.status) ? error.status : '-', 'ms', Math.floor(now() - started));
            throw error;
        }
        console.log('Marketplace read', attempt, 'validate', 'ms', Math.floor(now() - started));
        if (now() >= deadline) break;
        if (market?.MoreInfo?.VersionValue !== pin.marketplace) {
            checkMarket(pin, market, 'after-market');
            console.log('Confirmed Marketplace', pin.version, pin.sha256, 'read', attempt);
            return;
        }
        checkMarket(pin, market, 'before-market');
        console.log('Marketplace still at', pin.marketplace, 'read', attempt);
        await wait(Math.min(15000, Math.max(0, deadline - now())));
    }
    throw new Error('Marketplace visibility timeout');
}

module.exports = { confirmUpload };
