const { scan } = (module.require)('../../slices/a/index.server.ts');
const again = globalThis.require('../../slices/a/index.server.ts');

module.exports = { held: () => [scan(), again] };
