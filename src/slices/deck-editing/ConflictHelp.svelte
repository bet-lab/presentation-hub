<script lang="ts">
	import { buttonVariants } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';

	let { open = $bindable(false), restore }: { open: boolean; restore(event: Event): void } = $props();
</script>

<Dialog.Root bind:open>
	<Dialog.Content closable={false} onCloseAutoFocus={restore} data-conflict-help-dialog data-toast-free
		class="max-h-[calc(100dvh-2rem)] grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] gap-3 overflow-y-auto wrap-anywhere sm:max-w-lg">
		<Dialog.Header>
			<Dialog.Title>어떤 변경이 남나요?</Dialog.Title>
			<Dialog.Description>세 단추 모두 다음 화면에서 확인해야 변경이 반영됩니다.</Dialog.Description>
		</Dialog.Header>
		<div class="min-h-0 overflow-y-auto overscroll-contain">
			<dl class="grid gap-3">
				<div>
					<dt class="font-semibold">변경 사항 합치기</dt>
					<dd>
						한쪽에서만 고친 내용은 그대로 남습니다. 양쪽에서 다르게 고친 슬라이드와 설정마다 남길 쪽을 고릅니다.
						쓸 버전만 다르면 두 버전의 내용은 모두 남습니다. ‘합쳐서 저장’을 눌러야 반영됩니다.
					</dd>
				</div>
				<div>
					<dt class="font-semibold">다시 읽기</dt>
					<dd>‘그 덱 열기’를 누르면 이 탭의 미저장 편집을 버리고 최신 저장본을 엽니다. 저장된 덱은 바뀌지 않습니다.</dd>
				</div>
				<div>
					<dt class="font-semibold">덮어쓰기</dt>
					<dd>한 번 더 ‘덮어쓰기’를 누르면 이 탭의 덱 전체를 저장합니다. 다른 곳에서만 고친 내용은 사라집니다.</dd>
				</div>
			</dl>
			<table class="mt-4 w-full text-center text-2xs [&_td]:p-1.5 [&_th]:p-1.5 [&_th]:font-medium">
				<caption class="pb-1.5 text-left text-xs font-semibold">이 탭에서 1·2번, 다른 곳에서 2·3번을 고쳤다면</caption>
				<thead class="bg-muted">
					<tr><th scope="col" class="text-left">선택</th><th scope="col">1번</th><th scope="col">2번</th><th scope="col">3번</th></tr>
				</thead>
				<tbody class="divide-y">
					<tr><th scope="row" class="text-left">변경 사항 합치기</th><td>이 탭</td><td>직접 선택</td><td>다른 곳</td></tr>
					<tr><th scope="row" class="text-left">다시 읽기</th><td>수정 전</td><td>다른 곳</td><td>다른 곳</td></tr>
					<tr><th scope="row" class="text-left">덮어쓰기</th><td>이 탭</td><td>이 탭</td><td>수정 전</td></tr>
				</tbody>
			</table>
		</div>
		<Dialog.Footer class="flex-row justify-end">
			<Dialog.Close class={buttonVariants({ variant: 'outline', class: 'min-w-11' })}>닫기</Dialog.Close>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
