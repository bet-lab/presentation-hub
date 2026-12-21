/** 중단할 수 없는 조회는 결과를 기다리지 않는다. 뒤늦은 거절도 race가 받는다. */
export async function readWhileActive<T>(signal: AbortSignal, read: () => Promise<T>): Promise<T | null> {
	if (signal.aborted) return null;
	const cancelled = Promise.withResolvers<null>();
	const cancel = () => cancelled.resolve(null);
	signal.addEventListener('abort', cancel, { once: true });
	try {
		return await Promise.race([read(), cancelled.promise]);
	} catch (cause) {
		if (signal.aborted) return null;
		throw cause;
	} finally {
		signal.removeEventListener('abort', cancel);
	}
}
