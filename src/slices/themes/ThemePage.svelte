<!-- 작업 공간을 떠날 때만 구독과 편집기의 수명을 끝낸다. -->
<script lang="ts" generics="Book extends Directory">
	import ThemeCompare from './ThemeCompare.svelte';
	import type { Directory, PageProps } from './comparison.svelte.ts';

	let props: PageProps<Book> = $props();
</script>

{#key props.eventsUrl}
	<ThemeCompare {...props} />
{/key}
