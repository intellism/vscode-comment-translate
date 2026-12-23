'use strict';
const { setTimeout: sleep } = require('node:timers/promises');
const { checkMarket } = require('./policy');

// One upload. Only an unambiguous, unchanged baseline can enter the wait loop.
async function confirmUpload(pin, upload, readMarket, now = () => performance.now(), wait = sleep) {
    await upload();
    const deadline = now() + 300000;
    for (let attempt = 1; now() < deadline; attempt++) {
        const remaining = deadline - now();
        if (remaining < 1) break;
        const market = readMarket(Math.min(10000, Math.floor(remaining)));
        if (now() >= deadline) break;
        if (market.MoreInfo?.VersionValue !== pin.marketplace) {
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
