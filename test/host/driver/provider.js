'use strict';
const { translate } = require('./cases');
const requests = [];
const ready = Promise.withResolvers();
const renders = [];
let barrier;

class LocalTranslator {
    constructor() {
        this.maxLen = 10000;
        this.prefix = '';
        ready.resolve();
    }
    link() { return ''; }
    async translate(text, { from, to }) {
        const response = this.prefix + translate(text);
        requests.push({ text, from, to, response });
        if (barrier) await barrier(text);
        return response;
    }
}

class AlternateTranslator extends LocalTranslator {
    constructor() {
        super();
        this.prefix = 'ALT ';
    }
}

function observeMarkdown(md) {
    md.core.ruler.push('ct-host-observe', state => {
        const tokens = state.tokens.flatMap(block => block.children || []);
        const links = tokens.filter(t => t.type === 'link_open')
            .map(t => decodeURI(t.attrGet('href')));
        const html = tokens.filter(t => t.type === 'html_inline')
            .flatMap(t => Array.from(t.content.matchAll(/\bhref="([^"]+)"/g), m => m[1]));
        const code = tokens.filter(t => t.type === 'code_inline').map(t => t.content);
        renders.push({ text: state.src, links, html, code });
    });
    return md;
}

exports.activate = () => ({
    extendTranslate(register) {
        register('local', LocalTranslator);
        register('alternate', AlternateTranslator);
    },
    // Observe the built-in Markdown preview renderer without modifying its tokens or HTML.
    extendMarkdownIt: observeMarkdown,
    requests, renders, ready: ready.promise,
    hold(fn) { barrier = fn; }
});
