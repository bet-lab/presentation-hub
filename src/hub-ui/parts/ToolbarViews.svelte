<!-- 주소가 있는 동료 화면은 링크로 연다. 같은 목록의 표시 방식(카드·표)을 바꾸는 단추와 구별한다. -->
<script lang="ts">
	import { toolbarViews } from './toolbar-views.svelte.ts';

	const readViews = toolbarViews();
	const views = $derived(readViews());
</script>

<nav aria-label={views.label} data-slot="toolbar-views"
	class="flex shrink-0 items-center gap-4 @max-xl:w-full @xl:mr-1">
	{#each views.links as link (link.label)}
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- 틀이 작업 공간에 맞춰 resolve한 주소다. -->
		<a href={link.href} aria-current={link.current ? 'page' : undefined}
			class="relative inline-flex h-control items-center justify-center whitespace-nowrap rounded-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:font-semibold aria-[current=page]:text-foreground aria-[current=page]:after:absolute aria-[current=page]:after:inset-x-0 aria-[current=page]:after:bottom-0 @xl:aria-[current=page]:after:-bottom-1 aria-[current=page]:after:h-0.5 aria-[current=page]:after:bg-selected [@media(hover:none)]:min-h-11 [@media(hover:none)]:min-w-11">
			{link.label}
		</a>
	{/each}
</nav>
