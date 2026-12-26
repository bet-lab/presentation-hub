<!--
	자료를 불러오지 못했을 때의 자리. 무엇을 불러오지 못했는지와 다시 불러오기를 함께 둔다.
	보일 것이 하나도 없으면 그대로 두어 목록 자리의 가운데에 세우고, 앞서 불러온 내용이 아래에 남아 있으면 inline 으로 한 줄에 둔다.
	서버가 준 글은 detail 로 넘긴다. 화면이 정한 문장 뒤에 접어 두고, 비어 있으면 그리지 않는다.
	이 자리가 보이는 동안 같은 실패를 토스트로 또 알리지 않는다.
-->
<script lang="ts">
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { cn } from '$hub-ui/cn.ts';

	let { message, retry, action = '다시 불러오기', detail = '', inline = false, class: className, ...rest }: {
		message: string;
		retry: () => void;
		action?: string;
		detail?: string | null;
		inline?: boolean;
		class?: string;
		'data-testid'?: string;
	} = $props();
</script>

<div role="alert" data-slot="load-failure" {...rest}
	class={cn('flex min-w-0', inline ? 'flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md border px-3 py-2' : 'flex-col items-center gap-3 px-page py-16 text-center', className)}>
	<p class={['flex min-w-0 items-center gap-1.5 font-semibold text-balance', !inline && 'text-sm']}>
		<CircleAlertIcon class="size-4 shrink-0 text-destructive" aria-hidden="true" />{message}
	</p>
	<Button variant="outline" class={['[@media(hover:none)]:min-h-11', inline && 'ml-auto']} onclick={retry}>{action}</Button>
	{#if detail}
		<details class={['max-w-full text-muted-foreground', inline && 'basis-full']}>
			<summary class="mx-auto w-fit cursor-pointer rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">자세히</summary>
			<p class="mt-1 text-left whitespace-pre-line wrap-anywhere">{detail}</p>
		</details>
	{/if}
</div>
