import type { RequestHandler } from './$types';

// 라이브가 구워 둔 HTML 파일. 이름과 판정을 대조하는 일은 stage-build 의 live-bakes 가 한다. ?notes=off 를 붙이면 발표자 노트를 뺀다
export const GET: RequestHandler = ({ locals, params, url }) => locals.hub.offline(params.id, { zip: url.searchParams.get('format') === 'zip', notes: url.searchParams.get('notes') !== 'off' });
