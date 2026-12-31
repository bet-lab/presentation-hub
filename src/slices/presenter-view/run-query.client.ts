/** 사본과 처음 입장할 때의 조건은 빼고 이미 시작한 발표의 순서만 넘긴다. */
export function runQuery(page: URL, params = new URLSearchParams()) {
	const run = page.searchParams.get('run');
	const order = page.searchParams.get('order');
	if (run) {
		params.set('run', run);
		if (order) params.set('order', order);
	}
	return params.size ? '?' + params : '';
}
