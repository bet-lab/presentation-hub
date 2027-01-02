import { createContext } from 'svelte';

export const [getRecentRun, provideRecentRun] = createContext<(id: string, workspace?: string) => string>();
