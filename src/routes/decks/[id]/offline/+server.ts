import type { RequestHandler } from './$types';

// 라이브가 구워 둔 HTML 파일. 이름과 판정을 대조하는 일은 stage-build 의 live-bakes 가 한다. ?format=zip 을 붙이면 ZIP 이고, ?notes=off 를 붙이면
// 발표자 노트를 뺀다
export const GET: RequestHandler = ({ locals, params, url: { searchParams } }) =>
	locals.hub.offline(params.id, {
		notes: searchParams.get('notes') !== 'off', zip: searchParams.get('format') === 'zip',
		run: searchParams.getAll('run').find(Boolean), tag: searchParams.get('tag'), generation: searchParams.get('generation')
	});
