const path = require('node:path');
const { files, compare } = require('./repository');
const { pendingTests } = require('./exceptions.json');

function checkResults(repositoryFiles, results, allowedPending) {
    const suites = [];
    const skipped = [];
    for (const suite of results.testResults) {
        const file = path.relative(process.cwd(), suite.testFilePath).split(path.sep).join('/');
        suites.push(file);
        for (const test of suite.testResults) {
            const name = file + ' > ' + test.fullName;
            if (test.status !== 'passed') skipped.push(name);
            else if (!test.numPassingAsserts) throw new Error('No assertions in ' + name);
        }
    }
    // The Node test runner runs this file as part of check:rules.
    const expected = repositoryFiles.filter(file =>
        /(?:^|[./])(?:test|spec)\.[cm]?[jt]sx?$/i.test(file) && file !== 'scripts/governance.test.js');
    compare('Jest suite', suites, expected);
    compare('skipped test', skipped, allowedPending);
}

async function main() {
    const { results } = await require('jest').runCLI({
        ci: true, coverage: false, runInBand: true, silent: true
    }, [process.cwd()]);
    if (!results.success || !results.numPassedTests) process.exitCode = 1;
    else checkResults(files(), results, pendingTests);
}

if (require.main === module) main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
module.exports = { checkResults };
