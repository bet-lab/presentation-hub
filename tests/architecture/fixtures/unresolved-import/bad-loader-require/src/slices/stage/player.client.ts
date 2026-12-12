export const loadScene = (url: string) => require(url);

export const loadChunk = (url: string) => import(/* @vite-ignore */ url);
