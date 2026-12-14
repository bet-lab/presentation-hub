import { readFile } from 'node:fs/promises';
import View from './View.svelte';

export const build = async () => {
	const vite = await import('vite');
	const again = await import(`vite`);
	return [vite, again, readFile, View];
};
