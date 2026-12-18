import { describe, expect, it } from 'vitest';
import { chooseHome } from './ingest-home.decide.ts';
import {
	Checkout,
	Detached,
	DeviceHome,
	ExampleHome,
	HubCheckout,
	IngestSite,
	LiveCheckout,
	NoCheckout,
	NoFolder,
	NotWorktreeTop
} from './ingest.model.ts';
import { BranchName, FsPath, InvalidPlace } from './media-place.values.ts';

const path = (raw: string): FsPath => {
	const parsed = FsPath.parse(raw);
	if (parsed instanceof InvalidPlace) throw new Error(`절대 경로가 아니다: ${raw}`);
	return parsed;
};

const branch = (raw: string): BranchName => {
	const parsed = BranchName.parse(raw);
	if (parsed instanceof InvalidPlace) throw new Error(`브랜치 이름이 아니다: ${raw}`);
	return parsed;
};

const HUB = new Checkout(path('/repos/hub/.git'), branch('main'));
const EXAMPLE = path('/repos/hub/examples/content');
const CONTENT_GIT = path('/repos/content/.git');

const site = (folder: string, checkout: Checkout | NoCheckout, o: { example?: FsPath | NoFolder; hub?: Checkout | NoCheckout } = {}): IngestSite =>
	new IngestSite(path(folder), o.example ?? EXAMPLE, checkout, o.hub ?? HUB);

describe('chooseHome', () => {
	it('내용 리포의 작업 워크트리 맨 위는 기기의 매체 폴더에 들인다', () => {
		const home = chooseHome(site('/repos/content-draft', new Checkout(CONTENT_GIT, branch('draft'))));
		expect(home).toBeInstanceOf(DeviceHome);
		expect(home instanceof DeviceHome && [home.folder.text, home.commonDir.text]).toEqual(['/repos/content-draft', '/repos/content/.git']);
		// 브랜치를 꺼내지 않은 워크트리도 라이브가 아니다
		expect(chooseHome(site('/repos/content-detached', new Checkout(CONTENT_GIT, new Detached())))).toBeInstanceOf(DeviceHome);
		// 허브가 git 체크아웃이 아니어도(묶음을 풀어 깔았다) 내용 리포의 워크트리는 받는다
		expect(chooseHome(site('/repos/content-draft', new Checkout(CONTENT_GIT, branch('draft')), { hub: new NoCheckout() }))).toBeInstanceOf(DeviceHome);
	});

	it('이 허브 체크아웃의 예제 내용 폴더는 그 폴더에 들인다', () => {
		// 예제 폴더는 허브 리포의 하위 폴더라 워크트리의 맨 위가 아니다. 그래도 받는다
		expect(chooseHome(site('/repos/hub/examples/content', new NoCheckout()))).toBeInstanceOf(ExampleHome);
	});

	it('라이브(main 을 체크아웃한 작업 공간)는 거절한다', () => {
		expect(chooseHome(site('/repos/content', new Checkout(CONTENT_GIT, branch('main'))))).toBeInstanceOf(LiveCheckout);
	});

	it('이 허브 리포의 체크아웃과 그 워크트리는 거절한다. 브랜치가 무엇이든 같다', () => {
		for (const checkout of [HUB, new Checkout(path('/repos/hub/.git'), branch('feature')), new Checkout(path('/repos/hub/.git'), new Detached())]) {
			expect(chooseHome(site('/repos/hub-worktree', checkout))).toBeInstanceOf(HubCheckout);
		}
	});

	it('git 워크트리의 맨 위가 아닌 폴더는 거절한다', () => {
		expect(chooseHome(site('/repos/content-draft/decks', new NoCheckout()))).toBeInstanceOf(NotWorktreeTop);
		// 예제 폴더가 없는 허브에서는 어느 폴더도 예제 폴더가 아니다
		expect(chooseHome(site('/repos/hub/examples/content', new NoCheckout(), { example: new NoFolder() }))).toBeInstanceOf(NotWorktreeTop);
	});
});
