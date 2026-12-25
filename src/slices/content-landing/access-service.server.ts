/** 목록을 받지 않고 지금 쓸 수 있는지만 답한다. 다른 조회와 똑같이 소유권과 변경 상태를 확인한다. */
import { validWorkspace } from './library.wire.ts';
import type { Access, ResourceAccess } from './resource-access.server.ts';
import { refused, responseHeaders } from './write-request.server.ts';

const answer = async ({ writable, held }: Access) =>
	Response.json({ writable, held: held !== null }, { headers: responseHeaders() });

export function createAccessService(o: ResourceAccess) {
	return async (request: Request, { name }: { name?: string }): Promise<Response> => {
		if (request.method !== 'GET' && request.method !== 'HEAD') return refused(405, '허용하지 않는 요청입니다.');
		if (!validWorkspace(name)) return refused(404, '작업 공간을 찾지 못했습니다.');
		return o.read(request, name, {
			kind: 'access',
			resource: 'access',
			readOnly: () => answer({ writable: false, held: null }),
			committed: (_, access) => answer(access)
		});
	};
}
