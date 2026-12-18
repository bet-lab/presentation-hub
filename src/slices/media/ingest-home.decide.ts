// 매체를 들일 수 있는 내용 폴더인지 정한다. 들이기는 작업하는 쪽의 워크트리에만 쓴다.
import {
	Checkout,
	DeviceHome,
	Detached,
	ExampleHome,
	HubCheckout,
	LiveCheckout,
	NoFolder,
	NotWorktreeTop,
	type HomeRefused,
	type IngestHome,
	type IngestSite
} from './ingest.model.ts';

/**
 * 받는 내용 폴더는 둘이다. 이 허브 체크아웃의 예제 내용 폴더(예제 매체를 만드는 길)와 내용 리포 워크트리의 맨 위다.
 * 워크트리는 이 허브 리포의 것이 아니고(두 체크아웃의 git 공용 폴더를 견준다) 라이브도 아니어야 한다.
 * 그 밖의 폴더는 거절한다
 */
export function chooseHome(site: IngestSite): IngestHome | HomeRefused {
	if (!(site.example instanceof NoFolder) && site.example.equals(site.folder)) return new ExampleHome(site.folder);
	if (!(site.checkout instanceof Checkout)) return new NotWorktreeTop(site.folder);
	if (site.hub instanceof Checkout && site.hub.commonDir.equals(site.checkout.commonDir)) return new HubCheckout(site.folder);
	const branch = site.checkout.branch;
	if (!(branch instanceof Detached) && branch.isLive) return new LiveCheckout(site.folder);
	return new DeviceHome(site.folder, site.checkout.commonDir);
}
