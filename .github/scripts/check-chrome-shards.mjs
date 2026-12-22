import { appendFileSync, readFileSync } from 'node:fs';

function collect(suites) {
	return suites.flatMap((suite) => [...(suite.specs ?? []), ...collect(suite.suites ?? [])]);
}

function readList(path) {
	const { suites, errors } = JSON.parse(readFileSync(path, 'utf8'));
	if (errors.length) throw new Error(`Playwright could not collect ${path}`);
	const specs = collect(suites);
	if (!specs.length) throw new Error(`No Chrome tests in ${path}`);
	const ids = new Set();
	for (const spec of specs) {
		if (!spec.id || spec.tests.length !== 1 || spec.tests[0].projectName !== 'chrome') {
			throw new Error(`Expected one Chrome test for ${spec.file}: ${spec.title}`);
		}
		if (ids.has(spec.id)) throw new Error(`Duplicate test ${spec.id} in ${path}`);
		ids.add(spec.id);
	}
	const watch = specs.filter((spec) => spec.file === 'scene-watch.spec.ts' &&
		spec.title.includes('reports/watch-latency.json'));
	return { ids, watch };
}

const [ownFile, fullFile, otherFile] = process.argv.slice(2);
const own = readList(ownFile);
if (fullFile) {
	const full = readList(fullFile);
	const other = readList(otherFile);
	const overlap = [...own.ids].filter((id) => other.ids.has(id));
	const combined = new Set([...own.ids, ...other.ids]);
	const missing = [...full.ids].filter((id) => !combined.has(id));
	const extra = [...combined].filter((id) => !full.ids.has(id));
	if (overlap.length || missing.length || extra.length) {
		throw new Error(`Invalid Chrome partition ${JSON.stringify({ overlap, missing, extra })}`);
	}
	if (full.watch.length !== 1 || own.watch.length + other.watch.length !== 1) {
		throw new Error('Expected one watch-latency test in the Chrome gate');
	}
	console.log(`Chrome partition verified: ${own.ids.size} + ${other.ids.size} = ${full.ids.size} tests`);
}
if (own.watch.length > 1) throw new Error('More than one watch-latency producer in this shard');
const ownsReport = own.watch.length === 1;
console.log(`Chrome shard: ${own.ids.size} tests, watch-latency producer: ${ownsReport}`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `watch_latency=${ownsReport}\n`);
