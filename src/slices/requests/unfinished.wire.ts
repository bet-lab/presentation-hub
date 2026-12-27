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
 * 물체를 그린 파일이 콘텐츠 리포지토리의 장면에 있으면 그 장면이다. 슬라이드를 다른 장면으로 바꾼 뒤에는 구간만으로 그 장면을 알 수 없다. 자리와
 * 깊이를 가리지 않고 file 칸을 모두 본다.
 */
function drawnBy(value: unknown): string[] {
	if (typeof value !== 'object' || value === null) return [];
	return Object.entries(value).flatMap(([key, inner]) =>
		key === 'file' && typeof inner === 'string' ? /^scenes\/([^/]+)\//.exec(inner)?.[1] ?? [] : drawnBy(inner));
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
