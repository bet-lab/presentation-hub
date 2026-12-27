/**
 * 끝나지 않은 요청이 가리키는 대상이다. 자료를 지워도 되는지 정할 때 쓴다. 다른 칸이 틀려 목록에서 열 수 없는 요청도 대상은 센다. JSON으로 읽지
 * 못한 파일은 무엇을 가리키는지 알 수 없으므로 건너뛰지 않고 그 경로를 준다.
 */
type File = { path: string; decoded: { ok: true; value: unknown } | { ok: false } };
/** 지울 수 있는 자료를 가리키는 칸이다. */
type Aim = { scene?: string; item?: string; set?: string };
/** text는 요청의 글이다. 글이 없으면 파일의 경로로 부른다. */
export type UnfinishedRequest = { text: string; target: Aim };

/** 대상의 꼴이 틀려도 글로 적은 칸은 그대로 센다. */
function aimOf(target: unknown): Aim {
	const { scene, item, set }: { scene?: unknown; item?: unknown; set?: unknown } = typeof target === 'object' && target !== null ? target : {};
	return { ...(typeof scene === 'string' && { scene }), ...(typeof item === 'string' && { item }), ...(typeof set === 'string' && { set }) };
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
