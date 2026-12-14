<script lang="ts">
	import type { SceneInput } from '../contract.ts';

	// 시험용 장면: 진행도를 글로 그린다
	let { progress }: SceneInput = $props();
</script>

{progress}
