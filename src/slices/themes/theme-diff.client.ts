import { loadStops } from './comparison.client.ts';
import { readDeckFile, type Positions } from './comparison.wire.ts';
import { slidePlaces, type StopPlace } from './positions.client.ts';

type Problem = { id: string; text: string; at?: number };
export type Layout = {
	lines: { at: number; text: string; name: string; count: number }[];
	problems: Problem[];
	balanceMiss?: 'browser' | 'pixels';
};
type Reading = Layout | string;
export type Difference = {
	kind: '새로 생김' | '전부터 있음' | '풀림' | '달라짐' | '확인하지 못함';
	text: string; at?: number; currentOnly?: true;
};

export function compareLayouts(before: Reading, after: Reading): Difference[] {
	if (typeof before === 'string' || typeof after === 'string') {
		if (typeof before === 'string' && before === after) return [{ kind: '확인하지 못함', text: '두 테마 모두 ' + before }];
		const text = [typeof before === 'string' && '현재 테마 · ' + before, typeof after === 'string' && '후보 테마 · ' + after];
		return [{ kind: '확인하지 못함', text: text.filter(Boolean).join(' / ') }];
	}
	const available = ({ id }: Problem) => (id !== 'body' && id !== 'gap') || (!before.balanceMiss && !after.balanceMiss);
	const left = new Map(before.problems.filter(available).map((item) => [item.id, item]));
	const changes: Difference[] = after.problems.filter(available).map(({ id, text, at }) => ({
		kind: left.delete(id) ? '전부터 있음' : '새로 생김', text, at
	}));
	for (const { text, at } of left.values()) changes.push({ kind: '풀림', text, at });
	const key = (line: Layout['lines'][number]) => JSON.stringify([line.name, line.text]);
	const earlier = Map.groupBy(before.lines, key);
	const label = ({ name, text }: Layout['lines'][number]) =>
		name + ' 「' + (text.length > 18 ? text.slice(0, 18).trimEnd() + '…' : text) + '」';
	for (const line of after.lines) {
		const old = earlier.get(key(line))?.shift();
		if (old?.count === line.count) continue;
		const reason = old ? old.count + '줄에서 ' + line.count + '줄로' : '후보 테마에만 있음';
		changes.push({ kind: '달라짐', text: label(line) + ' ' + reason, at: line.at });
	}
	for (const lines of earlier.values()) for (const line of lines) {
		changes.push({ kind: '달라짐', text: label(line) + ' 현재 테마에만 있음', at: line.at, currentOnly: true });
	}
	return changes;
}

export type Comparison = { base: string; deckUrl: string; using: string; candidate: string; info: Positions };
export type Place = StopPlace & { skipped: boolean; balance: boolean; current: string; candidate: string };
export type Result = { place: Place; changes: Difference[]; balanceMiss?: Layout['balanceMiss'] };

export async function deckRevision(url: string, signal: AbortSignal) {
	const response = await fetch(url, { signal, cache: 'no-store', redirect: 'error' });
	const tag = response.headers.get('etag');
	const deck = response.ok && readDeckFile(await response.text());
	if (!deck || !tag) throw new Error('덱의 판을 읽지 못했습니다.');
	const skipped = deck.segments.map((row) => !!row && typeof row === 'object' && 'skip' in row && row.skip === true);
	return { tag, skipped, theme: deck.theme };
}

/** 제외한 장은 원본의 번호와 멈춤점으로, 발표할 장은 실제 발표의 순서와 멈춤점으로 연다. */
export async function comparisonPlaces(input: Comparison, skipped: boolean[], signal: AbortSignal) {
	const { base, info, using, candidate } = input;
	const places: Place[] = [];
	const shown = skipped.flatMap((skip, index) => skip ? [] : [index + 1]);
	for (const scope of skipped.includes(true) ? ['show', 'all'] : ['show']) {
		const params = new URLSearchParams({ generation: info.generation, inspect: scope });
		if (scope === 'show') params.set('comparison', info.input);
		const { info: plan } = await loadStops(base + '/stops?' + params, signal);
		const rows = slidePlaces(plan?.slideStops, plan?.stops ?? 0);
		if (!plan || !rows || !plan.balance || plan.canvas.h !== info.canvas.h || rows[0].totalSlides !==
			(scope === 'all' ? skipped.length : shown.length)) throw new Error('슬라이드가 바뀌었습니다.');
		params.set('comparison', plan.input);
		params.set('applied', '1');
		const src = (theme: string) => base + '/capture?' + params + '&theme=' + encodeURIComponent(theme);
		for (const row of rows) {
			if (scope === 'all' && !skipped[row.slide - 1]) continue;
			places.push({
				...row, slide: scope === 'all' ? row.slide : shown[row.slide - 1], skipped: scope === 'all', current: src(using), candidate: src(candidate),
				balance: row.scene === row.sceneCount && !!plan.balance?.includes(row.slide - 1)
			});
		}
	}
	return places;
}

type Stage = { ready(): Promise<void>; seek(at: number): Promise<void>; stops(): number };
type WindowWithStage = Window & { __deck?: Stage; __deckLayout?(balance: boolean, measured: (layout: Layout) => void): Promise<Reading> };

// 숨은 문서는 프레임을 받지 못한다. 다시 보일 때까지 새 장면을 열지 않고, 대기 시간도 세지 않는다.
export async function visibleTime<T>(signal: AbortSignal, start: () => Promise<T>): Promise<T> {
	signal.throwIfAborted();
	const stop = Promise.withResolvers<never>();
	const cancel = () => stop.reject(signal.reason);
	const shown = Promise.withResolvers<void>();
	let remaining = 20_000;
	let since = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let frame = 0;
	function update() {
		cancelAnimationFrame(frame);
		if (timer !== undefined) {
			clearTimeout(timer);
			remaining -= performance.now() - since;
			timer = undefined;
		}
		if (document.hidden) {
			// visibilitychange가 생략된 경우에도 새 프레임에서 다시 확인한다.
			frame = requestAnimationFrame(update);
			return;
		}
		shown.resolve();
		since = performance.now();
		timer = setTimeout(() => {
			if (!document.hidden) stop.reject(new Error('시간 초과'));
			else {
				timer = undefined;
				update();
			}
		}, remaining);
	}
	signal.addEventListener('abort', cancel);
	document.addEventListener('visibilitychange', update);
	try {
		update();
		await Promise.race([shown.promise, stop.promise]);
		signal.throwIfAborted();
		return await Promise.race([start(), stop.promise]);
	} finally {
		clearTimeout(timer);
		cancelAnimationFrame(frame);
		document.removeEventListener('visibilitychange', update);
		signal.removeEventListener('abort', cancel);
	}
}

/** 한 틀을 쓰고, 테마나 덱 사본이 바뀔 때만 문서를 다시 연다. 첫 장의 매체가 실패해도 다음 장은 시도한다. */
export async function measurePlaces(input: Comparison, places: Place[], signal: AbortSignal,
	report: (phase: 'current' | 'candidate', slide: number, result?: Result) => void) {
	const frame = document.createElement('iframe');
	frame.inert = true;
	frame.title = '덱 전체 비교';
	frame.width = String(input.info.canvas.w);
	frame.height = String(input.info.canvas.h);
	frame.style.cssText = 'position:fixed;inset:0;opacity:0;pointer-events:none;border:0;max-width:none';
	const close = () => frame.remove();
	signal.addEventListener('abort', close);
	const before = new Map<Place, Reading>();
	function result(place: Place, after: Reading): Result {
		const current = before.get(place) ?? '읽기 실패';
		const balanceMiss = typeof current !== 'string' && typeof after !== 'string' ? current.balanceMiss ?? after.balanceMiss : undefined;
		return { place, changes: compareLayouts(current, after), balanceMiss };
	}
	try {
		for (const phase of ['current', 'candidate'] as const) {
			let src = '';
			let view: WindowWithStage | null = null;
			let slide = 0;
			report(phase, slide);
			for (const place of places) {
				signal.throwIfAborted();
				if (src !== place[phase]) {
					src = place[phase];
					view = null;
					const loaded = Promise.withResolvers<void>();
					frame.onload = () => loaded.resolve();
					try {
						await visibleTime(signal, () => {
							frame.src = src;
							if (!frame.isConnected) document.body.append(frame);
							return loaded.promise;
						});
						if (frame.contentWindow?.location.href === frame.src) view = frame.contentWindow;
					} catch {
						signal.throwIfAborted();
						close();
						src = '';
					}
				}
				let reading: Reading = '그림을 불러오지 못했습니다.';
				const stage = view?.__deck;
				const measure = view?.__deckLayout;
				if (view && stage && measure && stage.stops() === place.totalStops) {
					let partial: Layout | undefined;
					try {
						await visibleTime(signal, () => stage.seek(place.index));
						await visibleTime(signal, () => stage.ready());
						const theme = view.document.querySelector('.ph-stage:not([inert]) .ph-theme');
						if (theme?.getAttribute('data-theme') === (phase === 'current' ? input.using : input.candidate)) {
							reading = await visibleTime(signal, () => measure(place.balance, (layout) => { partial = layout; }));
						}
					} catch (error) {
						signal.throwIfAborted();
						const timeout = error && typeof error === 'object' && (('name' in error && error.name === 'ready-timeout')
							|| ('message' in error && error.message === '시간 초과'));
						if (timeout) {
							// 늦게 끝난 화소 읽기나 무대 복구가 다음 장과 겹치지 않게 문서까지 버린다.
							close();
							src = '';
						}
						reading = partial ? { ...partial, balanceMiss: 'pixels' } : timeout ? '시간 초과' : '그림이나 글자를 읽지 못했습니다.';
					}
				}
				signal.throwIfAborted();
				if (place.scene === place.sceneCount) slide++;
				if (phase === 'current') before.set(place, reading);
				report(phase, slide, phase === 'candidate' ? result(place, reading) : undefined);
			}
		}
	} finally {
		frame.onload = null;
		signal.removeEventListener('abort', close);
		close();
	}
}
