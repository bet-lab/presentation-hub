import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, params, url, setHeaders }) => {
	// 작업 공간을 열다가 던진 404·503은 SvelteKit이 응답으로 만든다.
	setHeaders({ 'cache-control': 'no-store' });
	return locals.hub.workspaceCapture(params.name, params.id, url.searchParams.getAll('theme'));
};
