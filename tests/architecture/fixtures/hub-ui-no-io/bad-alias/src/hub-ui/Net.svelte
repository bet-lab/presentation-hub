<script lang="ts">
	const w = window;
	const other = (w as Window)!;
	const load = () => w.fetch('/x');
	const socket = () => new other['WebSocket']('wss://example.test');
	const { EventSource: Stream } = self;
	const request = () => new XMLHttpRequest();
	const alias = globalThis;
	const make = () => new alias.XMLHttpRequest();
</script>
<button onclick={() => new w.BroadcastChannel('hub')}>열기</button>
