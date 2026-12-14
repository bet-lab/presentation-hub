<script lang="ts">
	// 이름이 같아도 전역 API 를 부르지 않는 자리: 속성 이름, 객체의 열쇠, 타입, 글자
	type Feed = EventSource | WebSocket;
	type Load = typeof fetch;

	let { fetch: load, feed }: { fetch: () => string; feed?: Feed } = $props();
	const options = { fetch: 'manual', channel: 'BroadcastChannel' };
	const client = { fetch: (): string => 'ok' };
	const read: Load | undefined = undefined;
</script>

<p data-feed={feed === undefined} data-read={read === undefined}>{load()} {options.fetch} {client.fetch()}</p>
