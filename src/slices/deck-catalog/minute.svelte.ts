/** 「3일 전」을 적는 자리가 모두 함께 보는 지금 시각. 적힌 자리가 있는 동안만 1분마다 다시 그린다. */
import { createSubscriber } from 'svelte/reactivity';

const everyMinute = createSubscriber((update) => {
	const timer = setInterval(update, 60_000);
	return () => clearInterval(timer);
});

export function now(): number {
	everyMinute();
	return Date.now();
}
