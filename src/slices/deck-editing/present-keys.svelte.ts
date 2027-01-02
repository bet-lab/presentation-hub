import { createContext } from 'svelte';

export const [presentKeys, providePresentKeys] = createContext<{
	presenter: string;
	fullscreen: string;
	enter: string;
	help: string;
}>();
