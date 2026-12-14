<script lang="ts">
	import { page } from '$app/state';
	import { View } from '../slices/a/index.ts';
</script>

<View url={page.url} />
