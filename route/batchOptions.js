export function normalizeBatchOptions(options = {}) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) throw new Error('Options must be an object');
    const { requested = 5, stopCount = 4, daibaAltitude = 'high', save = true } = options;
    if (!Number.isInteger(requested) || requested < 1 || requested > 20) throw new Error('requested must be an integer from 1 to 20');
    if (!Number.isInteger(stopCount) || stopCount < 0 || stopCount > 12) throw new Error('stopCount must be an integer from 0 to 12');
    if (!['high', 'original'].includes(daibaAltitude)) throw new Error('daibaAltitude must be high or original');
    if (typeof save !== 'boolean') throw new Error('save must be a boolean');
    return { requested, stopCount, daibaAltitude, save };
}
