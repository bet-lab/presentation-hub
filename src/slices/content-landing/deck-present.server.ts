/**
 * 저장이 끝나기를 기다리지 않는 발표. 화면의 덱을 저장할 때와 같은 판독기로 읽어 콘텐츠 리포 밖에 적고 그 이름을 준다.
 * 쓰기 차례에 서지 않고, 덱의 저장 상태도 바꾸지 않는다.
 */
import { join } from 'node:path';
import type { createDeckUploads } from './deck-upload.server.ts';
import type { DeckSavePorts } from './ports.ts';
import type { ResourceAccess } from './resource-access.server.ts';
import { regularFile } from './worktree.server.ts';
import { conditionalJson, decode, fileTag, refused, responseHeaders } from './write-request.server.ts';
import { uniqueLibraryFields } from './write-request.wire.ts';

const failed = () => refused(500, '발표할 덱을 준비하지 못했습니다. 다시 시도해 주세요.');

export async function presentDeck(
	{ access, ports, uploads }: { access: ResourceAccess; ports: DeckSavePorts; uploads: ReturnType<typeof createDeckUploads> },
	request: Request, { id, path, name }: { id: string; path: string; name?: string }
): Promise<Response> {
	const { media, presents } = ports;
	if (!presents) return refused(404, '덱을 찾지 못했습니다.');
	if (request.method !== 'POST') return refused(405, '허용하지 않는 요청입니다.');
	const input = await conditionalJson(request, 512 * 1024, access.localOrigin);
	if (input instanceof Response) return input;
	const key = request.headers.get('x-deck-media');
	const sent = request.headers.get('x-deck-sent');
	if ((key !== null && !/^[a-f0-9]{32}$/.test(key)) || (sent !== null && !/^"[0-9a-f]{64}"$/.test(sent))) {
		return refused(400, '발표할 덱의 요청을 확인해 주세요.');
	}
	if (!uniqueLibraryFields(input.text)) return refused(400, '중복된 칸이 없는 JSON을 입력해 주세요.');
	const site = await access.outside(name);
	if (site instanceof Response) return site;
	const result = await ports.encode({ id, text: input.text, create: false }, name);
	if (!result.ok) {
		return Response.json(
			{ message: '덱의 내용에 잘못된 것이 있어 발표를 열지 않았습니다.', issues: result.issues }, { status: 422, headers: responseHeaders() }
		);
	}
	const text = decode(result.bytes);
	if (text === null) return failed();
	if (key !== null) {
		const files = uploads.take(key, path, name, input.tag, 'present');
		if (files instanceof Response) return files;
		// 작업 공간의 매체도 같은 저장소의 기기 폴더에 둔다.
		const kept = await media?.keep(site.root, site.commonDir, files).then(() => true, () => false);
		if (!kept) return refused(422, '그림이나 영상을 읽지 못해 발표를 열지 않았습니다. 파일의 형식을 확인해 주세요.');
	}
	try {
		// 화면이 알던 저장된 판, 저장하러 보낸 판, 허브 밖에서 먼저 바뀐 판이다. 이 덱과 같은 판이 저장된 때부터 저장된 덱을 연다.
		const saved = regularFile(join(site.root, path))?.bytes;
		const own = fileTag(result.bytes);
		const before = [...new Set([input.tag, sent, saved && fileTag(saved)])].filter((tag) => tag != null).filter((tag) => tag !== own);
		return Response.json({ copy: await presents.keep({ id, workspace: name }, { before, text }) }, { status: 201, headers: responseHeaders() });
	} catch {
		return failed();
	}
}
