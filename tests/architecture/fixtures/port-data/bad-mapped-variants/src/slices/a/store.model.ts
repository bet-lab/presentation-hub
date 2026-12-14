export interface Store {
	read: () => Promise<unknown>;
	save: (at: Date) => void;
}
