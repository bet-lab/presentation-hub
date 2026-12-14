import { writable } from 'svelte/store';
import pkg from 'svelte/package.json';

export const store = writable(pkg.version);
