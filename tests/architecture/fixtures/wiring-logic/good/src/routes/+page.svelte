<script lang="ts">
	import { SceneList } from '../slices/a/index.ts';

	let { data } = $props();
</script>

<SceneList scenes={data.scenes} />
