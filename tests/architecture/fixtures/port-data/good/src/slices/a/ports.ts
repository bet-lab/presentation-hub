export type ReadMedia = (path: string) => Promise<{ bytes: Uint8Array; type: string }>;
export type StreamMedia = (path: string) => ReadableStream<Uint8Array>;
export type ListScenes = () => Promise<readonly SceneRow[]>;
export type HasSegment = (deck: string, segment: number) => boolean;
export type Notify = (counts: Record<string, number>, note: string | null) => Promise<void>;

export interface SceneRow {
	readonly id: string;
	readonly size: number | null;
	readonly tags: readonly string[];
	readonly origin: { readonly root: string; readonly local: boolean };
}
export type ReadMediaRef = (ref: `media:${string}`) => Uint8Array;
export type Bake = (mode: 'inline' | 'folder', out: Uppercase<string>) => Promise<{ files: readonly string[] }>;
export interface OptionalPorts {
	notify?: (note: string) => void;
}
