import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));

function installedVersion(name: string): string {
	return JSON.parse(readFileSync(`node_modules/${name}/package.json`, 'utf8')).version;
}

function semverGte(a: string, b: string): boolean {
	const pa = a.split('.').map(Number);
	const pb = b.split('.').map(Number);
	for (let i = 0; i < 3; i++) {
		if (pa[i] !== pb[i]) return pa[i] > pb[i];
	}
	return true;
}

it('pins the runtime and toolchain policy', () => {
	expect(pkg.engines.node).toBe('>=22.17');
	expect(pkg.devDependencies.typescript).toMatch(/^~6\.0\./);
	expect(pkg.imports).toEqual({ '#lib/*': './src/lib/*' });
	expect(pkg.packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+$/);
	const [maj, min] = readFileSync('.node-version', 'utf8')
		.trim()
		.replace(/^v/, '')
		.split('.')
		.map(Number);
	expect(maj > 22 || (maj === 22 && min >= 17)).toBe(true);
	for (const [name, floor] of [
		['@sveltejs/kit', '3.5.2'],
		['svelte', '5.60.0'],
		['vite', '8.4.0']
	])
		expect(semverGte(installedVersion(name), floor)).toBe(true);
});
