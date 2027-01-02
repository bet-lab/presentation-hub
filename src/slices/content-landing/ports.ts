/** 같은 쓰기 큐에서 고정한 후보 전체를 검사한다. 라이브와 인덱스는 건드리지 않는다. */
export type ValidateWrite = (commit: string, referenceBase?: ReferenceBase, sceneFailures?: string[]) => Promise<boolean>;

/** 조립부가 라이브 판정과 후보 검사, 열 수 있는 작업 공간 목록을 연결한다. */
export type WritePorts = {
	readCheckout(folder: string): Promise<{ commonDir: string; branch: string | null } | null>;
	listWorkspaces?(root: string): Promise<{ workspaces: { name: string; path: string; openable: boolean }[] } | null>;
	validate(commit: string, referenceBase?: ReferenceBase, sceneFailures?: string[]): Promise<boolean | { interrupted: string }>;
};

/** 앞 모습을 버전으로 남긴 덱의 구간과, 남기지 못한 까닭이다. deck이 null이면 어느 덱도 견주지 못했다. */
export type KeptLooks = {
	kept: { deck: string; segments: string[] }[];
	unkept: { deck: string | null; message: string }[];
};
/**
 * 합치기 전과 뒤의 덱을 받아 앞 모습을 더한 덱의 글을 준다. 읽지 못한 덱의 글은 null이다. made는 오늘의 날짜다.
 * 더한 구간의 scene은 그 앞 모습을 그릴, 커밋에 묶은 장면의 이름이다.
 */
export type KeepLooks = (landed: {
	live: string; merged: string; made: string; decks: readonly { id: string; before: string | null; after: string | null }[];
}) => Promise<{
	decks: { id: string; text: string; segments: { id: string; scene: string }[] }[]; unkept: { deck: string; message: string }[];
}>;

/** 한 판에서 꺼낸 원문만 검사 조립부에 넘긴다. 검사 결과가 다른 파일을 지정해도 저장할 수 없다. */
export type LibraryFile = { path: string; bytes: Uint8Array };
export type MediaFile = { path: string; bytes: Uint8Array; mode: string };
/** 보관 커밋에서 읽은 등록 정보다. 기기 파일의 실제 바이트를 별도로 대조한다. */
type RegisteredObject = { sha256: string; size: number; type: string };
export type SourceIssue = { file: string; path: string; rule: string; message: string };
/** 참고 한 파일을 고칠 때만 같은 큐에서 읽은 기준 판과 격리한 후보의 출처를 대조한다. */
export type ReferenceBase = readonly LibraryFile[];
/** 같은 원본을 여러 칸에서 쓸 때도 용도와 진단 위치는 각 칸에 속한다. */
export type LibraryMediaUse = {
	file: string; path: string; sha256: string; role: 'image' | 'video' | 'svg' | 'pdf' | 'extraction';
};
export type LibraryResult<T> = { ok: true; value: T } | LibraryFailure;
type LibraryFailure = {
	ok: false; issues: SourceIssue[];
};
export type JsonValue = string | number | boolean | null | readonly JsonValue[] | { [key: string]: JsonValue };
export type CanvasTarget = { slug: string; file: string; url: string };
/** 메타는 도메인이 검사한다. 저장 경계에서는 경로와 원문만 대조한다. */
type ThemeRow = {
	meta: { id: string; name: string; derivedFrom?: string; status: 'candidate' | 'adopted' | 'retired' };
	path: string;
	bytes: Uint8Array | null;
};
type ThemeView = {
	themes: ThemeRow[]; issues: SourceIssue[]; reasons: JsonValue; usage: JsonValue;
	/** 테마와 허브 토큰이 출처로 적은 참고다. 테마로 열 수 없는 파일의 것도 있다. */
	origins: { themes: readonly { name: string; set?: string; sources: readonly { item: string }[] }[]; tokens: readonly { item: string }[] };
};
type UsageInputs = [items?: readonly { id: string; from?: string }[], decks?: readonly { id: string; theme: string }[]];
export type ThemePorts = {
	path(id: string): string | null;
	folder(root: string): Promise<LibraryResult<LibraryFile[]>>;
	read(files: readonly LibraryFile[], ...usage: UsageInputs): ThemeView;
	introduced(before: ReferenceBase, after: readonly LibraryFile[]): SourceIssue[];
	readAt(root: string, library: LibraryFile[], ...usage: UsageInputs): Promise<ThemeView>;
	edit(files: readonly LibraryFile[], id: string, patch: Uint8Array): LibraryResult<LibraryFile>;
};
/** 고정한 참고 원문을 읽고 편집하며, 반영과 복원에 필요한 매체를 같은 저장소에서 확인한다. */
export type LibraryPorts = {
	candidate?(
		source: LibraryFile[], draft: { generation: string; from: string; id: string; name: string; height: number; input: Record<string, string> },
		catalog: LibraryFile[], workspace?: string
	): Promise<{ files: LibraryFile[] } | { message: string } | null>;
	presents?: {
		decks(): Promise<LibraryFile[]>;
		pause(): Promise<void>;
		resume(): void;
	};
	themes: ThemePorts;
	canvas?(files: readonly LibraryFile[], target: CanvasTarget): { status: number; headers: Record<string, string>; body: string } | null;
	folder(root: string): Promise<LibraryResult<LibraryFile[]>>;
	read(files: readonly LibraryFile[]): LibraryFailure | {
		ok: true; value: { hashes: readonly string[]; items: readonly { id: string; from?: string }[]; [key: string]: JsonValue }; mediaUses: readonly LibraryMediaUse[];
	};
	verifyMediaUses(uses: readonly LibraryMediaUse[], objects: readonly { sha256: string; type: string }[]): void;
	verifyMedia(
		root: string, commonDir: string, media: readonly MediaFile[], hashes: readonly string[], uses: readonly LibraryMediaUse[]
	): Promise<void>;
	/** 참고가 쓰는 등록된 원본과 파생본을 고르거나 잘못된 메타의 해시를 알린다. */
	registeredObjects(media: readonly MediaFile[], hashes: readonly string[]): readonly RegisteredObject[] | { invalid: string };
	/** 기기 사본이 없을 때만 보관 커밋을 읽는다. 그 판에 대응하는 일반 파일이 없으면 bytes는 null이다. */
	restoreRegistered(
		root: string, commonDir: string, objects: readonly { object: RegisteredObject; bytes: ReadableStream<Uint8Array> | null }[]
	): Promise<{ sha256: string } | void>;
	/** with의 파일은 고른 파일과 한 커밋에 넣는다. */
	edit(files: readonly LibraryFile[], path: string, patch: Uint8Array): LibraryResult<LibraryFile & { with?: LibraryFile[] }>;
	/** 그 파일들과 한 커밋에서 지울 파일이다. used는 쓰는 곳이 있어 지울 수 없는 자료와 그곳을 적은 글이다. requests는 같은 판의 끝나지 않은 요청이다. */
	removal(
		files: Pick<RequestFiles, 'library' | 'themes' | 'decks'>, chosen: readonly string[], requests: readonly UnfinishedRequest[]
	): LibraryResult<{ paths: string[]; used: { path: string; title: string; users: string }[] }>;
	/** files가 쓰는데 지워져 gone에만 있는 자료다. chosen은 conflicts의 파일만 쓴다는 뜻이다. */
	missing(
		files: Pick<RequestFiles, 'library' | 'themes'>, gone: readonly LibraryFile[], conflicts: readonly string[]
	): { path: string; title: string; users: string; chosen: boolean }[];
	eventRevision(): string;
	workspaceEventRevision(name: string): string | undefined;
	changed(): void;
	workspaceChanged(name: string): void;
};

/** 연산·파일 검사는 편집 슬라이스가 맡고 저장 경계에는 최종 원문과 진단만 넘긴다. */
type DeckIssue = { rule: string; path: string; message: string };
/** 브라우저에서 받은 원본의 이름과 바이트다. 메타와 파생 관계는 서버에서만 만든다. */
export type DeckMediaPorts = {
	hashes(files: readonly LibraryFile[]): string[];
	prepare(root: string, commonDir: string, inputs: readonly { name: string; bytes: Uint8Array }[]): Promise<{
		added: { name: string; ref: string; type: string; size: number }[];
		files: { path: string; text: string }[];
	}>;
};
/** 덱 편집기는 저장할 때의 전송에 더해 붙여 넣기 전의 확인도 한다. */
export type EditorMediaPorts = DeckMediaPorts & {
	/** 커밋의 매체 파일만으로 저장 검사와 같이 판정해, 덱에 넣을 수 없는 원본 해시를 돌려준다. */
	unusable(commonDir: string, files: readonly MediaFile[], hashes: readonly string[]): Promise<string[]>;
	/** 저장하기 전에 발표할 덱의 원본을 기기에만 놓고, hashes 가운데 내용 폴더에 아직 등록되지 않은 것을 돌려준다. */
	keep(root: string, commonDir: string, hashes: readonly string[], inputs: readonly { hash: string; bytes: Uint8Array }[]): Promise<string[]>;
};
/** 저장이 끝나지 않은 덱의 발표 사본. 콘텐츠 리포 밖에 둔다. */
export type PresentPorts = {
	/** originals는 저장되기 전이라 재생용 파일 없이 원본으로 그릴 매체의 해시다. 사본의 이름을 돌려준다. */
	keep(deck: { id: string; workspace?: string }, copy: { text: string; originals: string[] }): Promise<string>;
};

/** 장면의 글 칸과 목록 항목, 자유 배치의 글 상자를 대조한다. */
type NoteField = {
	kind: string; label?: string; item?: NoteField; tag?: string; cases?: Record<string, Record<string, NoteField>>;
};
export type NoteScenes = { scenes: readonly { id: string; version: number; fields: Record<string, NoteField> }[] };

/** 새 덱의 테마가 덱의 언어와 맞지 않는 까닭과 쓸 수 있는 테마다. 맞거나 어느 한쪽의 언어를 모르면 빈 글이다. */
export type ThemeRefusal = (
	themes: readonly { path: string; text: string }[], deck: { theme: string; language?: 'ko' | 'en' | 'mixed' | undefined }
) => string;

/** 매체를 받지 않는 조립에서도 기존 저장과 복제는 그대로 쓴다. */
export type DeckSavePorts = {
	noteScenes?: { live(): Promise<NoteScenes>; workspace(name: string): Promise<NoteScenes> };
	media?: EditorMediaPorts;
	presents?: PresentPorts;
	themeRefusal?: ThemeRefusal;
	summary(operations: string | null): string | null;
	idIssue(id: string): DeckIssue | null;
	/** 슬라이드 목록에서 since로 본 덱이 이 판에서도 그 덱인지 본다. */
	bornIn?(root: string, deck: { id: string; since: string; head: string }): Promise<boolean>;
	/** 이력의 두 원문에서 달라진 구간과 설정이다. 앞 덱이 없으면 before가 null이고, 덱으로 읽을 수 없는 원문이면 답이 null이다. */
	difference(before: string | null, after: string): { added: string[]; removed: string[]; changed: string[]; moved: string[]; settings: string[] } | null;
	/** title은 복제본에 원본과 다른 제목을 줄 때이고, renamed는 덱의 이름을 바꿀 때 원문에 적힌 이전 이름이다. */
	encode(input: { id: string; text: string; create: boolean; from?: string; title?: string; renamed?: string; previous?: string }, name?: string): Promise<
		{ ok: true; bytes: Uint8Array } | { ok: false; issues: DeckIssue[] }
	>;
	/** 덱 파일이나 그 실험의 관리자가 바뀌었다. 열린 화면이 모두 다시 읽는다. */
	workspaceChanged(name: string): void;
	/**
	 * 그 실험에 커밋을 더했다. 파일의 변경은 감시가 이미 알렸으므로 목록은 넘기고, 커밋을 읽는 편집기와 비교 화면만 다시 읽는다.
	 * tags는 덱 파일만 바꿨을 때 그 덱과 저장한 태그다. 그 태그를 이미 확인한 편집기는 다시 읽지 않는다.
	 */
	workspaceSaved(name: string, tags?: Readonly<Record<string, string>>): void;
};

/** 덱을 구워 검사까지 마친 HTML이다. different는 화면과 다르게 그린 자리, unchecked는 대조하지 못한 자리이고 1부터 센다. */
export type BakedDeck =
	| {
		state: 'ready' | 'differs' | 'placeholder'; html: Uint8Array; sha256: string;
		places?: readonly { reason: 'different' | 'unchecked' | 'migration'; label: string }[];
		stops: number; slides: number; different: readonly number[]; unchecked: readonly number[];
		/** 대조에 걸린 판에도 자리 표시가 남았는지 */
		placeholder: boolean;
	}
	| { state: 'too-large'; size: number }
	| { state: 'checking' }
	| { state: 'empty' }
	| { state: 'failed'; message: string };
/** 최종본은 굽기·촬영·덱의 규칙을 빌려 짓는다. 여기 적은 것만 조립부가 잇는다. */
export type FinalPorts = {
	/** 지금 저장된 덱으로 구운 것만 준다. deck은 확인한 덱 파일의 sha256이다. 아직 굽지 못했으면 기다리지 않고 checking이다. */
	baked(id: string, file: { deck: string; limit: number }): Promise<BakedDeck>;
	/** 첫 정지 자리의 그림이다. ms 안에 찍지 못하거나 그릴 수 없으면 null이다. */
	cover(id: string, ms: number): Promise<{ type: string; bytes: Uint8Array } | null>;
	/** 쓰지 않는 버전을 떼고 장면을 head의 커밋에 묶은 덱이다. scenes는 그 커밋의 내용 저장소에 든 장면의 이름이다. */
	pin(deck: { id: string; text: string; head: string; scenes: readonly string[] }): Promise<
		{ ok: true; title: string; text: string } | { ok: false; message: string }
	>;
	/** 최종본의 덱을 새 id와 제목으로 옮긴다. source는 원래 덱의 id다. message는 화면이 그대로 보일 까닭이다. */
	reopen(deck: { text: string; source: string; id: string; title: string; head: string }): Promise<
		{ ok: true; text: string } | { ok: false; issues: DeckIssue[]; message: string }
	>;
	/** 저장 검사가 막은 새 덱에 무엇이 없는지 적은 글이다. media는 기록이나 파일이 없는 매체다. 테마와 매체의 탓이 아니면 null이다. */
	blocked(deck: { id: string; text: string; media: readonly string[] }): Promise<string | null>;
	/** 구운 HTML에서 발표자 노트를 뺀 파일이다. 뺄 수 없는 꼴이면 null이다. */
	withoutNotes(html: Uint8Array): Promise<Uint8Array | null>;
	eventRevision(): string;
	changed(): void;
};

/** 판독한 구간에서 비교와 발표자 노트 요청에 필요한 칸만 꺼낸다. */
type ReviewSegment = {
	id: string; scene: string; sceneVersion?: number; props: { [key: string]: JsonValue }; notes?: string; beats: readonly { at: number; notes?: string }[];
	seed?: number; range?: readonly [number, number]; take?: string; takes?: readonly { id: string; name: string; use?: true }[];
};
export type ReviewDeck = {
	excludedIds?: readonly string[];
	title: string; canvas: { w: number; h: number }; theme: string; segments: readonly ReviewSegment[];
};
/** 실험을 견주고 돌려보낼 때는 덱의 꼴만 읽는다. 장면 선언과 매체는 합칠 때 검사한다. */
export type ReviewPorts = {
	deck(text: string, id: string): ReviewDeck | null;
	presentation?(text: string, id: string, run?: string, order?: string): ReviewDeck | null;
	difference(before: ReviewDeck | null, after: ReviewDeck): { moved: string[]; settings: string[] };
	name(segment: ReviewSegment): Promise<string>;
	/**
	 * 라이브와 그 실험의 세대에서 읽는다. scenes는 경로마다 그 파일을 쓰는 장면이고, 어느 세대도 모르는 장면의 파일이면 null이다.
	 * failed는 실험의 마지막 빌드가 실패했다는 뜻이고, settled가 거짓이면 세대가 아직 지금 파일의 것이 아니다.
	 * built는 라이브와 실험의 세대 이름이고, 아직 없으면 비어 있다.
	 */
	build(name: string, paths: readonly string[]): Promise<{
		failed: boolean; settled: boolean; built: { now: string; next: string }; scenes: (string[] | null)[];
	}>;
};

/** 요청 파일의 경로와 응답 본문은 요청 슬라이스의 파일 해석기로 검사한다. */
export type ReplyPorts = {
	requestPath(deck: string | null, id: string): string | null;
	readRequest(file: string, raw: JsonValue): { ok: false } | {
		ok: true;
		value: { id: string; at: string; target: JsonValue; text: string; status: string; reply?: string };
	};
};

/** 한 커밋에서 읽은 파일이다. paths는 장면 폴더에 든 모든 파일의 경로다. */
export type SceneFiles = {
	paths: readonly string[]; decks: readonly LibraryFile[]; finals: readonly LibraryFile[]; library: readonly LibraryFile[];
};
/** 장면을 어디서 쓰는지는 장면 목록과 세대를 아는 쪽이 가린다. */
export type ScenePorts = {
	/** 쓰는 곳과 권한을 읽기 직전의 알림 판. 커밋에 남지 않는 발표까지 포함한다. */
	eventRevision(): string;
	/**
	 * 쓰는 곳이 없는 장면과, 있는 장면마다 그곳을 적은 글(users)이다. with는 함께 지워야 하는 장면이다. 지금 가릴 수 없을 때 unread는 읽지
	 * 못한 파일이고, null이면 지금 판의 빌드가 아직 끝나지 않은 것이다. requests는 같은 판의 끝나지 않은 요청이다. 저장 전에 연 발표는
	 * 커밋에 없지만 함께 센다.
	 */
	unused(files: SceneFiles, requests: readonly UnfinishedRequest[]): Promise<{ ok: false; unread: string | null } | {
		ok: true; scenes: { id: string; name: string; with: string[] }[]; used: { id: string; name: string; users: string }[];
	}>;
	/** 그 파일 목록에서 장면으로 치는 폴더의 이름이다. 장면 목록과 같은 규칙으로 고르고, 목록을 지을 수 없으면 null이다. */
	listed(paths: readonly string[]): Promise<readonly string[] | null>;
	/**
	 * 저장 전에 새로 여는 발표를 멈춘다. 멈춘 동안에는 같은 파일로 물은 unused의 답에 쓰는 곳이 늘지 않는다. 멈춘 채로 두면 새 발표가 열리지
	 * 않으므로, 저장이 어떻게 끝나든 resume으로 잇는다. 쓰기 큐 안에서만 불러 멈춤이 겹치지 않는다.
	 */
	pause(): Promise<void>;
	/** 멈춘 발표를 잇는다. 멈추지 않았으면 아무 일도 하지 않는다. */
	resume(): void;
};

/** 저장소가 정한 파일과 경로만 넘긴다. 대상과 상태의 해석은 requests가 맡는다. */
export type RequestFiles = {
	requests: readonly LibraryFile[];
	library: readonly LibraryFile[];
	themes: readonly LibraryFile[];
	decks: readonly LibraryFile[];
	scenePaths: readonly string[];
};
/**
 * 대상과 함께 온 글은 새 요청이고, 글만 오면 열린 요청의 글을 고친다. more는 완료한 요청을 다시 열 때 더 필요한 점이다. 이전 답과 함께 글에
 * 잇는 일은 requests가 맡는다.
 */
export type RequestChange = { target: JsonValue; text: string } | { text: string } | { status: 'open' | 'doing' | 'done'; reply?: string; more?: string };
type RequestBody = { id: string; at: string; text: string; target: JsonValue; status: string; reply?: string };
/** 화면이 대상을 부르는 이름과 그림의 자리다. 저장소는 읽지 않고 목록의 답에 그대로 싣는다. */
type RequestPlace = {
	deck?: string; name?: string; number?: number; beat?: number; stop?: number; canvas?: { w: number; h: number }; piece?: string; image?: string;
	/** 표시에 한해 그때 그림과 같은지 대조한 결과다. 확인할 수 없으면 비운다. */
	samePicture?: boolean;
};
export type RequestRow = {
	file: string; deck: string | null; id: string | null; request: RequestBody | null; issues: SourceIssue[]; place?: RequestPlace | null;
};
/** target에는 지울 수 있는 자료만 있다. scenes는 대상으로 적은 장면과, 가리킨 물체를 그린 파일의 장면이다. */
export type UnfinishedRequest = { text: string; target: { scenes: readonly string[]; item?: string; set?: string; theme?: string } };
export type RequestPorts = {
	/** 글을 고치며 번호만 뺀 대상도 같은 요청인지 확인한다. */
	sameRequest(file: string, before: JsonValue, after: RequestBody): boolean;
	/** 실제로 본문이 바뀌었고 그 글이 지금 요청에 남아 있는지 확인한다. */
	matchesEdit(file: string, before: JsonValue, after: JsonValue, current: RequestBody): boolean;
	/** 저장할 판의 덱 원문과 같은 작업 공간의 장면·테마로 해당 구간의 그림을 대조한다. */
	picture?(workspace: string | null, deck: string, source: string, segment: string): Promise<string | null>;
	path(deck: string | null, id: string): string | null;
	location(path: string): { deck: string | null; id: string } | null;
	/** 읽기 화면에서만 서버가 고정한 판까지의 기록을 대조한다. 저장·반영 검사에는 넘기지 않는다. */
	read(workspace: string | null, files: RequestFiles, history?: { root: string; head: string }): Promise<RequestRow[]>;
	/** 지워도 되는지 정할 때 쓴다. 목록에서 열 수 없는 요청도 세고, 읽지 못한 파일이 있으면 그 경로를 준다. */
	unfinished(files: readonly LibraryFile[]): { ok: true; requests: UnfinishedRequest[] } | { ok: false; path: string };
	change(workspace: string | null, files: RequestFiles, file: string, patch: RequestChange): Promise<
		{ ok: true; request: RequestBody; previousStatus: string | undefined; bytes: Uint8Array | null } | { ok: false; issues: SourceIssue[] }
	>;
	/** 명령과 읽기 전용 공간은 같은 폴더의 Git 이력이 있을 때만 원본을 대조한다. */
	folder(workspace: string | null, root: string, head?: string): Promise<{ requests: readonly LibraryFile[]; rows: RequestRow[] }>;
	/** 지금 알림 판이다. 감시하지 않는 작업 공간에는 없다. */
	eventRevision?(): string;
	workspaceEventRevision?(name: string): string | undefined;
	changed(target: { deck: string | null; id: string }): void;
	workspaceChanged(name: string, target: { deck: string | null; id: string }): void;
	workspaceListChanged(name: string): void;
};
