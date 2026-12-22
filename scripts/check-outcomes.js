function checkOutcomes(outcomes) {
    for (const name of ['CHECKS', 'PACKAGE', 'ARCHIVE']) {
        if (outcomes[name] !== 'success') {
            throw new Error(name + ' did not succeed (' + (outcomes[name] || 'missing') + ')');
        }
    }
}

if (require.main === module) checkOutcomes(process.env);
module.exports = { checkOutcomes };
