/** 같은 쓰기 큐에서 고정한 후보 전체를 검사한다. 라이브와 인덱스는 건드리지 않는다. */
export type ValidateWrite = (commit: string) => Promise<boolean>;

/** 조립부가 라이브 판정과 후보 검사를 연결한다. 다른 작업 공간을 고르는 포트는 없다. */
export type WritePorts = {
	readCheckout(folder: string): Promise<{ commonDir: string; branch: string | null } | null>;
	validate: ValidateWrite;
};

/** 한 판에서 꺼낸 원문만 검사 조립부에 넘긴다. 검사 결과가 다른 파일을 지정해도 저장할 수 없다. */
export type LibraryFile = { path: string; bytes: Uint8Array };
export type MediaFile = { path: string; bytes: Uint8Array; mode: string };
/** 같은 원본을 여러 칸에서 쓸 때도 용도와 진단 위치는 각 칸에 속한다. */
export type LibraryMediaUse = {
	file: string; path: string; sha256: string; role: 'image' | 'video' | 'svg' | 'pdf' | 'extraction';
};
export type LibraryResult<T> = { ok: true; value: T } | LibraryFailure;
type LibraryFailure = {
	ok: false; issues: { file: string; path: string; rule: string; message: string }[];
};
type JsonValue = string | number | boolean | null | readonly JsonValue[] | { [key: string]: JsonValue };
export type CanvasTarget = { slug: string; file: string; url: string };
export type LibraryPorts = {
	canvas?(files: readonly LibraryFile[], target: CanvasTarget): { status: number; headers: Record<string, string>; body: string } | null;
	folder(root: string): Promise<LibraryResult<LibraryFile[]>>;
	read(files: readonly LibraryFile[]): LibraryFailure | {
		ok: true; value: { hashes: readonly string[]; [key: string]: JsonValue }; mediaUses: readonly LibraryMediaUse[];
	};
	verifyMediaUses(uses: readonly LibraryMediaUse[], objects: readonly { sha256: string; type: string }[]): void;
	verifyMedia(
		root: string, commonDir: string, media: readonly MediaFile[], hashes: readonly string[], uses: readonly LibraryMediaUse[]
	): Promise<void>;
	/** 등록을 마친 매체의 기기 바이트만 확인한다. 메타가 없거나 어긋난 참조는 실패로 보지 않는다. */
	verifyRegistered(
		root: string, commonDir: string, media: readonly MediaFile[], hashes: readonly string[]
	): Promise<void>;
	edit(files: readonly LibraryFile[], path: string, patch: Uint8Array): LibraryResult<LibraryFile>;
	listWorkspaces(root: string): Promise<{ workspaces: { name: string; path: string; openable: boolean }[] } | null>;
	eventRevision(): string;
	workspaceEventRevision(name: string): string | undefined;
	changed(): void;
	workspaceChanged(name: string): void;
};
