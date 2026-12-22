'use strict';
const assert = require('node:assert/strict');

// The mock sees only the request text. Expected documents below are independent literals.
const words = new Map([
    ['Before', 'Translated before'], ['After', 'Translated after'],
    ['t', 'T'], [':', '：'], ['See ', 'View '], ['guide', 'Guide'],
    ['cash', "Value $& $$ $' $`"], ['First batch', 'Batch one'], ['Last batch', 'Batch two']
]);

function translate(text) {
    let echo = 0;
    return text.split('\n').map(line => {
        if (line === 'echo') return ++echo === 1 ? 'echoA' : 'echoB';
        return words.get(line) ?? 'LOCAL ' + line;
    }).join('\n');
}

const fence = ['Before', '```js', 'CODE_ONLY_316', '```', 'After'];
const inline = [
    '[t](https://example.org/a):',
    'See <a href="https://example.org/h">guide</a>:',
    'cash`KEEP`', 'echo`X`echo', 'First batch', 'Last batch'
];
const expectedInline = [
    '[T](https://example.org/a)：',
    'View <a href="https://example.org/h">Guide</a>：',
    "Value $& $$ $' $``KEEP`", 'echoA`X`echoB', 'Batch one', 'Batch two'
];
// Exact signatures observed on the trusted baseline. Unknown corruption is a test error.
const brokenInline = [
    '[T](https：//example.org/a):',
    'View <a href="https：//example.org/h">Guide</a>:',
    'Value cash $ `KEEP` `KEEP`', 'echoBA`X`echo', 'Batch one', 'Batch two'
];

function checkInline({ requests, final, intermediate }) {
    assert.deepEqual(requests, ['t\n:\nSee \nguide\n:\ncash\necho\necho\nFirst batch', 'Last batch']);
    const lines = final.split('\n');
    const broken = [];
    assert.equal(lines.length, expectedInline.length);
    lines.forEach((line, i) => {
        if (line !== expectedInline[i]) {
            assert.equal(line, brokenInline[i], 'unrecognized inline output on line ' + (i + 1));
            broken.push(i + 1);
        }
    });
    assert.ok(intermediate.endsWith(lines.slice(0, 5).join('\n') +
        '\nLast batch <span class="ct-loading"></span>'), 'missing progressive first batch');
    return broken.length ? 'REGRESSION_319_INLINE' : null;
}

function checkFence({ requests, loading, final }, crlf) {
    const expected = ['Translated before', ...fence.slice(1, 4), 'Translated after'];
    const spinner = ' <span class="ct-loading"></span>';
    const leaked = crlf && requests.includes(fence.join('\n'));
    assert.deepEqual(requests, [leaked ? fence.join('\n') : 'Before\nAfter']);
    const pending = fence.map((line, i) => line + (leaked || i === 0 || i === 4 ? spinner : ''));
    // On the old parser CR sits between the original text and the spinner.
    assert.ok(loading.replace(/\n(?= <span class="ct-loading">)/g, '').endsWith(pending.join('\n')),
        'unexpected fence loading snapshot');
    if (leaked) {
        assert.equal(final, 'Translated before\nLOCAL ```js\nLOCAL CODE_ONLY_316\nLOCAL ```\nTranslated after');
        return 'REGRESSION_316_CRLF_FENCE';
    }
    assert.equal(final, expected.join('\n'));
    return null;
}

function checkLoads(cold, warm) {
    assert.ok(cold > 0, 'missing cld3 WASM evidence');
    assert.equal(warm, 0, 'unexpected warm cld3 initialization');
    return cold > 1 ? 'REGRESSION_328_INIT' : null;
}

module.exports = { translate, fence, inline, checkInline, checkFence, checkLoads };
