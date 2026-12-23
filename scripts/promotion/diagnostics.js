'use strict';
// The publisher has a dedicated descriptor. Never surface exception text, HTTP data or CLI output.
const stages = ['package', 'oidc', 'exchange', 'discovery', 'query', 'submit', 'accepted'];
const signals = new Set(['SIGKILL', 'SIGTERM', 'SIGABRT', 'SIGSEGV', 'SIGINT']);
const types = ['start', 'ok', 'timeout', 'network', 'http', 'invalid', 'invalid-json', 'conflict', 'unknown'];

function failure(error) {
    if (error?.name === 'SyntaxError') return 'invalid-json';
    if (error?.status === 28) return 'timeout';
    if (Number.isInteger(error?.status)) return 'subprocess';
    // typed-rest-client 1.8.11's socket timeout includes a private path and has no code.
    if (['ETIMEDOUT', 'ESOCKETTIMEDOUT'].includes(error?.code) ||
        (typeof error?.message === 'string' && error.message.startsWith('Request timeout: '))) return 'timeout';
    if (['ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN', 'ENOTFOUND', 'EPIPE'].includes(error?.code)) return 'network';
    if (error?.statusCode === 409) return 'conflict';
    if (Number.isInteger(error?.statusCode)) return 'http';
    if (['AssertionError', 'TypeError'].includes(error?.name)) return 'invalid';
    return 'unknown';
}

function publisherResult(result, elapsed, log) {
    const status = Number.isInteger(result.status) ? result.status : '-';
    const signal = signals.has(result.signal) ? result.signal : '-';
    log('Publisher exit', status, 'signal', signal, 'ms', elapsed, result.error ? failure(result.error) : '');
    const lines = result.output?.[3]?.toString().trim().split('\n') || [];
    let index = 0;
    for (const line of lines) {
        const [stage, state, http, ms, ...extra] = line.split(' ');
        if (extra.length || stage !== stages[Math.floor(index / 2)] || !types.includes(state) ||
            !/^(0|[1-5]\d\d)$/.test(http) || !/^\d{1,6}$/.test(ms) ||
            (index % 2 === 0) !== (state === 'start')) break;
        log('Marketplace', stage, state, 'HTTP', http, 'ms', ms);
        if (state !== 'start' && state !== 'ok') break;
        index++;
    }
    if (result.error || result.signal || result.status !== 0 || index !== stages.length * 2 ||
        lines.length !== index) {
        log(index >= 11 ? 'Submission unconfirmed. Reconcile before recovery.' : 'Publisher stopped. Reconcile before recovery.');
        throw new Error('Publisher stopped');
    }
}

module.exports = { failure, publisherResult };
