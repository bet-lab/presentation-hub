/**
 * 끝나지 않은 요청이 가리키는 대상이다. 자료를 지워도 되는지 정할 때 쓴다. 다른 칸이 틀려 목록에서 열 수 없는 요청도 대상은 센다. JSON으로 읽지
 * 못한 파일은 무엇을 가리키는지 알 수 없으므로 건너뛰지 않고 그 경로를 준다.
 */
type File = { path: string; decoded: { ok: true; value: unknown } | { ok: false } };
/** 요청이 가리키는, 지울 수 있는 자료다. scenes에는 대상으로 적은 장면과, 가리킨 물체를 그린 파일의 경로에 나오는 이름이 있다. */
type Aim = { scenes: string[]; item?: string; set?: string; theme?: string };
/** text는 요청의 글이다. 글이 없으면 파일의 경로로 부른다. */
export type UnfinishedRequest = { text: string; target: Aim };

/** 장면 폴더의 이름에 쓰는 글자다. 점이 든 파일 이름과 `..`은 맞지 않는다. */
const SCENE_NAME = /^[a-z0-9-]+$/;

/**
 * 파일의 경로에 나오는 이름 모두다. 장면이 직접 적은 경로는 꼴이 정해져 있지 않아(`scenes/./wave`, `../Scenes/scenes/wave`) 어느 것이 장면
 * 폴더인지 가리지 않는다. 다른 폴더와 이름이 우연히 같은 장면은 요청이 끝날 때까지 지우지 못할 뿐이다. 대소문자와 `ſ`, `ẞ`처럼 macOS의
 * 디스크가 가르지 않는 글자는 한 꼴로 바꾼다. 점 없는 `ı`까지 `i`가 되지만 지우지 않는 쪽이라 둔다.
 */
const namesIn = (file: string) => file.toLowerCase().toUpperCase().toLowerCase().split('/').filter((name) => SCENE_NAME.test(name));

/**
 * 물체를 그린 파일의 경로에 나오는 이름이다. 슬라이드를 다른 장면으로 바꾼 뒤에는 구간만으로 그 장면을 알 수 없다. 자리와 깊이를 가리지 않고
 * file 칸을 모두 본다. 자료와 라이브 참고·견본의 코드 경로는 수정할 대상에서 뺀다. 깊게 겹친 파일에서도 멈추지 않게 재귀를 쓰지 않는다.
 */
function drawnBy(target: unknown): Set<string> {
	const found = new Set<string>();
	const values = [target];
	for (const value of values) {
		if (typeof value !== 'object' || value === null) continue;
		for (const [key, inner] of Object.entries(value)) {
			if (key === 'data' || (value === target && (key === 'reference' || key === 'focus'))) continue;
			if (key === 'file' && typeof inner === 'string') {
				for (const name of namesIn(inner)) found.add(name);
			} else values.push(inner);
		}
	}
	return found;
}

/** 대상의 꼴이 틀려도 글로 적은 칸은 그대로 센다. */
function aimOf(target: unknown): Aim {
	const { scene, item, set, theme }: { scene?: unknown; item?: unknown; set?: unknown; theme?: unknown } = typeof target === 'object' && target !== null ? target : {};
	const scenes = [...new Set([...(typeof scene === 'string' ? [scene] : []), ...drawnBy(target)])];
	return { scenes, ...(typeof item === 'string' && { item }), ...(typeof set === 'string' && { set }), ...(typeof theme === 'string' && { theme }) };
}

export function unfinishedRequests(files: readonly File[]): { ok: true; requests: UnfinishedRequest[] } | { ok: false; path: string } {
	const requests: UnfinishedRequest[] = [];
	for (const { path, decoded } of files) {
		if (!decoded.ok || typeof decoded.value !== 'object' || decoded.value === null || Array.isArray(decoded.value)) return { ok: false, path };
		const { status, text, target }: { status?: unknown; text?: unknown; target?: unknown } = decoded.value;
		if (status !== 'done') requests.push({ text: typeof text === 'string' && text.trim() ? text : path, target: aimOf(target) });
	}
	return { ok: true, requests };
}
