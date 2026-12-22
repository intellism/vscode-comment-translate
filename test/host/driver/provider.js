'use strict';
const { translate } = require('./cases');
const requests = [];
const ready = Promise.withResolvers();
const renders = [];
let barrier;

class LocalTranslator {
    constructor() {
        this.maxLen = 10000;
        ready.resolve();
    }
    link() { return ''; }
    async translate(text, { from, to }) {
        const response = translate(text);
        requests.push({ text, from, to, response });
        if (barrier) await barrier(text);
        return response;
    }
}

exports.activate = () => ({
    extendTranslate(register) { register('local', LocalTranslator); },
    // Observe the built-in Markdown preview renderer without modifying its tokens or HTML.
    extendMarkdownIt(md) {
        md.core.ruler.push('ct-host-observe', state => { renders.push(state.src); });
        return md;
    },
    requests, renders, ready: ready.promise,
    hold(fn) { barrier = fn; }
});
