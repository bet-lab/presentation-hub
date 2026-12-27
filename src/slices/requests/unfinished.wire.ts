/**
 * 끝나지 않은 요청이 가리키는 대상이다. 자료를 지워도 되는지 정할 때 쓴다. 다른 칸이 틀려 목록에서 열 수 없는 요청도 대상은 센다. JSON으로 읽지
 * 못한 파일은 무엇을 가리키는지 알 수 없으므로 건너뛰지 않고 그 경로를 준다.
 */
type File = { path: string; decoded: { ok: true; value: unknown } | { ok: false } };
/** 요청이 가리키는, 지울 수 있는 자료다. scenes에는 대상으로 적은 장면과, 가리킨 물체를 그린 파일의 장면이 있다. */
type Aim = { scenes: string[]; item?: string; set?: string };
/** text는 요청의 글이다. 글이 없으면 파일의 경로로 부른다. */
export type UnfinishedRequest = { text: string; target: Aim };

/**
 * 파일이 든 장면 폴더의 이름이다. 커밋에 묶은 장면은 앞에 빌드 폴더의 자리(`pinned/<커밋>/`)가 붙는다. hub/는 허브에 든 장면이라 뺀다. 장면이
 * 직접 적은 경로도 있으므로 `./`, `../`, 겹친 `/`를 풀고, 소문자로 바꿔 본다. 장면 이름은 모두 소문자다.
 */
function sceneOf(file: string): string | undefined {
	const parts: string[] = [];
	for (const part of file.toLowerCase().split('/')) {
		if (part === '..') parts.pop();
		else if (part !== '' && part !== '.') parts.push(part);
	}
	const at = parts.indexOf('scenes');
	return at < 0 || parts[0] === 'hub' ? undefined : parts[at + 1];
}

/**
 * 물체를 그린 파일의 장면이다. 슬라이드를 다른 장면으로 바꾼 뒤에는 구간만으로 그 장면을 알 수 없다. 자리와 깊이를 가리지 않고 file 칸을 모두
 * 본다. data는 장면이 물체에 붙인 자료라 뺀다. 깊게 겹친 파일에서도 멈추지 않게 재귀를 쓰지 않는다.
 */
function drawnBy(target: unknown): string[] {
	const found: string[] = [];
	const values = [target];
	for (const value of values) {
		if (typeof value !== 'object' || value === null) continue;
		for (const [key, inner] of Object.entries(value)) {
			if (key === 'data') continue;
			const scene = key === 'file' && typeof inner === 'string' ? sceneOf(inner) : undefined;
			if (scene === undefined) values.push(inner);
			else found.push(scene);
		}
	}
	return found;
}

/** 대상의 꼴이 틀려도 글로 적은 칸은 그대로 센다. */
function aimOf(target: unknown): Aim {
	const { scene, item, set }: { scene?: unknown; item?: unknown; set?: unknown } = typeof target === 'object' && target !== null ? target : {};
	const scenes = [...new Set([...(typeof scene === 'string' ? [scene] : []), ...drawnBy(target)])];
	return { scenes, ...(typeof item === 'string' && { item }), ...(typeof set === 'string' && { set }) };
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
