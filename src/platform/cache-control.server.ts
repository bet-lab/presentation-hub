/** 정상 응답의 캐시 정책은 그대로 두고, SvelteKit이 예외로 만드는 오류 응답만 저장하지 않게 한다. */
export async function noStoreOnError(response: Promise<Response>, setHeaders: (headers: Record<string, string>) => void): Promise<Response> {
	try {
		return await response;
	} catch (cause) {
		setHeaders({ 'cache-control': 'no-store' });
		throw cause;
	}
}
