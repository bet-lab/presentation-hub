<!--
	허브 정보. 지금 도는 허브가 어느 판인지 보이고 커밋 전체를 복사한다. 여러 기기의 허브가 같은 판인지 견주거나 문제를 알릴 때 쓴다.
	이 탭이 이전 판이면 그 말과 새로고침 단추를 함께 보인다. 정식 릴리스가 아닌 빌드에는 릴리스 이름과 날짜를 적지 않는다.
	이 기기가 스스로 업데이트하면 새 판이 있는지와 왜 아직 올리지 못했는지, 마지막으로 확인한 때를 함께 보인다.
-->
<script lang="ts">
	import CopyIcon from '@lucide/svelte/icons/copy';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { showFailure } from '$hub-ui/parts/failure-toast.ts';
	import { showResult } from '$hub-ui/parts/result-toast.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { HubBuildWatch } from './hub-build.svelte.ts';
	import { releaseName, shortRevision } from './hub-build.client.ts';

	let { open = $bindable(false), build }: { open?: boolean; build: HubBuildWatch } = $props();

	const running = $derived(build.running);
	// 릴리스 날짜는 시각이 없는 날이라 어느 지역에서 열어도 적힌 날 그대로 보인다
	const day = new Intl.DateTimeFormat('ko', { dateStyle: 'long', timeZone: 'UTC' });
	const minute = new Intl.DateTimeFormat('ko', { dateStyle: 'long', timeStyle: 'short' });

	async function copy(revision: string) {
		try {
			await navigator.clipboard.writeText(revision);
			showResult('커밋을 복사했습니다.');
		} catch {
			showFailure('클립보드에 담지 못했습니다.', () => void copy(revision), '다시 복사');
		}
	}
</script>

{#snippet row(name: string, text: string)}
	<div class="flex min-h-row items-center justify-between gap-4">
		<dt class="font-medium">{name}</dt>
		<dd class="text-right">{text}</dd>
	</div>
{/snippet}

<Dialog.Root bind:open>
	<Dialog.Content class="gap-4 shadow-lg ring-border">
		<Dialog.Header>
			<Dialog.Title>허브 정보</Dialog.Title>
			<Dialog.Description class={build.outdated ? '' : 'sr-only'}>
				{build.outdated ? '허브가 업데이트되었습니다. 이 탭은 이전 버전으로 열려 있습니다.' : '지금 실행 중인 발표 허브의 버전입니다.'}
			</Dialog.Description>
		</Dialog.Header>
		{#if running}
			<dl class="grid divide-y border-y">
				{@render row('버전', releaseName(running) ?? '개발 빌드')}
				{#if running.release && releaseName(running)}{@render row('릴리스 날짜', day.format(new Date(running.release.date)))}{/if}
				{#if running.revision}
					<div class="flex min-h-row items-center justify-between gap-4">
						<dt class="font-medium">커밋</dt>
						<dd class="flex items-center gap-1">
							<code class="font-mono text-2xs" title={running.revision}>{shortRevision(running)}</code>
							<Button variant="ghost" size="icon-sm" class="-mr-1.5 text-muted-foreground" aria-label="커밋 전체 복사" onclick={() => void copy(running.revision ?? '')}><CopyIcon /></Button>
						</dd>
					</div>
				{/if}
				{#if running.committedAt}{@render row('커밋 시각', minute.format(new Date(running.committedAt)))}{/if}
				{#if build.outdated && build.tab}{@render row('이 탭', shortRevision(build.tab) ?? '')}{/if}
				{#if build.update}
					{@render row('업데이트', build.update.label)}
					{@render row('마지막 확인', minute.format(new Date(build.update.checkedAt)))}
				{/if}
			</dl>
			{#if build.update?.alert?.tone === 'problem'}
				<div class="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5">
					<TriangleAlertIcon aria-hidden="true" class="mt-0.5 size-4 text-warning" />
					<p class="font-semibold text-warning">{build.update.alert.text}</p>
					<p class="col-start-2 text-pretty">{build.update.detail}</p>
				</div>
			{:else if build.update?.detail}
				<p class="text-pretty text-muted-foreground">{build.update.detail}</p>
			{/if}
		{/if}
		{#if build.outdated}
			<Dialog.Footer>
				<Button onclick={() => location.reload()}>새로고침</Button>
			</Dialog.Footer>
		{/if}
	</Dialog.Content>
</Dialog.Root>
