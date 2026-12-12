export type Store =
	| { read?: () => Promise<unknown> }
	| { save: () => void };
export type Mixed = { load: () => Date } & { name: string };
