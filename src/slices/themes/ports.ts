import type { ThemeIssue, ThemeReasons } from './theme.values.ts';

export type ThemeFile = { path: string; bytes: Uint8Array };
export type ThemeResult<T> = { ok: true; value: T } | { ok: false; issues: ThemeIssue[] };

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
type Target = { id: string; pieces: readonly string[] };

/** 같은 판에서 이미 항목의 from·캔버스, 묶음, 진술의 범위를 대조한 결과다. */
export type ThemeLibrary = {
	targets: readonly Target[];
	sets: readonly { id: string }[];
	statements: readonly { id: string; basis: string; from?: string }[];
	reasons: ThemeReasons;
};

export type ThemePorts = {
	readLibrary: (files: readonly ThemeFile[]) => ThemeResult<ThemeLibrary>;
	decodeLibraryJson: (file: string, bytes: Uint8Array) => ThemeResult<JsonValue>;
	checkReference: (
		target: { item: string; piece?: string } | { set: string } | { theme: string },
		catalog: { items: readonly Target[]; sets: readonly string[]; themes: readonly string[] }
	) => { path: string; message: string } | null;
};

export type ThemeFolderPorts = ThemePorts & {
	readLibraryFolder: (contentRoot: string) => Promise<ThemeResult<ThemeFile[]>>;
};
