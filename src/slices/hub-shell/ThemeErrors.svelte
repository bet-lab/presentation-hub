<!--
	테마 오류. 지금 세대를 만들 때 테마 정적 검사에 걸린 테마가 있으면 머리줄 오른쪽 끝(작업 공간 고르개의 오른쪽)에 경고 단추를 두고, 누르면 대화창이
	걸린 것을 줄마다(테마, 규칙, 글) 보인다. 걸린 테마가 없으면 아무것도 그리지 않고, 열려 있던 대화창도 닫힌 것으로 둔다.
-->
<script lang="ts">
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import type { ShellThemeErrorJson } from './shell-generation.wire.ts';

	let { errors }: { errors: readonly ShellThemeErrorJson[] } = $props();

	let open = $state(false);

	// 걸린 테마가 없어지면 대화창도 닫힌 것으로 둔다. 뒤의 세대에서 다시 걸려도 단추만 보이고 대화창은 저절로 열리지 않는다
	$effect.pre(() => {
		if (errors.length === 0) open = false;
	});
</script>

{#if errors.length > 0}
	<Button
		variant="ghost"
		class="touch-target shrink-0 text-warning tabular-nums hover:text-warning"
		aria-haspopup="dialog"
		onclick={() => (open = true)}
	>
		<!-- 휴대폰에서는 아이콘과 수만 보인다. 동기화 멈춤과 함께 나면 글까지 둘 자리가 없어 화면 제목을 덮었다 -->
		<TriangleAlertIcon aria-hidden="true" />
		<span><span class="max-sm:sr-only">{'테마 오류 '}</span>{errors.length}<span class="max-sm:sr-only">건</span></span>
	</Button>

	<Dialog.Root bind:open>
		<Dialog.Content class="gap-3 shadow-lg ring-border sm:max-w-lg">
			<Dialog.Header>
				<Dialog.Title>테마 오류</Dialog.Title>
				<Dialog.Description class="text-pretty">검사를 통과하지 못해 허브에서 쓸 수 없는 테마입니다. 아래 오류를 고치면 다시 나타납니다.</Dialog.Description>
			</Dialog.Header>
			<!-- 줄과 줄 사이만 선으로 가른다(마지막 줄 아래에는 선이 없다). 걸린 것이 많으면 목록 안에서 굴린다 -->
			<ul class="max-h-96 divide-y overflow-y-auto">
				{#each errors as error, i (i)}
					<li class="flex flex-col gap-1 py-2" data-testid="theme-error">
						<p class="flex min-w-0 items-baseline gap-2">
							<span class="truncate font-mono font-semibold" title={error.theme} data-testid="theme-error-theme">{error.theme}</span>
							<code class="shrink-0 font-mono text-2xs text-muted-foreground" data-testid="theme-error-rule">{error.rule}</code>
						</p>
						<p class="whitespace-pre-wrap" data-testid="theme-error-message">{error.message}</p>
					</li>
				{/each}
			</ul>
		</Dialog.Content>
	</Dialog.Root>
{/if}
