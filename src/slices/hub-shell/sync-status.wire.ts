import * as v from 'valibot';

const instant = v.pipe(v.string(), v.isoTimestamp(), v.endsWith('Z'), v.check((value) => Number.isFinite(Date.parse(value))));
const relativeName = v.pipe(
	v.string(),
	v.regex(/^[\p{L}\p{N}_.@ -]+(?:\/[\p{L}\p{N}_.@ -]+)*$/u),
	v.check((name) => name.split('/').every((part) => part.trim() && part !== '.' && part !== '..'))
);
const label = v.pipe(v.string(), v.nonEmpty(), v.maxLength(160), v.regex(/^[^@/\\\p{C}]+$/u));
const checks = v.object({
	decks: v.pipe(v.array(v.object({
		deck: v.pipe(v.string(), v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)), title: v.nullable(label), by: v.nullable(label),
		slide: v.nullable(v.pipe(v.number(), v.safeInteger(), v.minValue(1))),
		rule: v.fallback(v.picklist([
			'beat-order', 'beat-out-of-range', 'beat-at-range-start', 'duplicate-segment-id', 'prop-field',
			'deck-version-newer', 'deck-shape', 'deck-unreadable', 'pin-stray', 'theme-missing', 'media-missing', 'media-format', 'media-metadata-invalid', 'unknown'
		]), 'unknown')
	})), v.minLength(1), v.maxLength(3), v.check((items) => new Set(items.map((item) => item.deck)).size === items.length)),
	more: v.pipe(v.number(), v.safeInteger(), v.minValue(0))
});
const report = v.object({
	checks: v.fallback(v.optional(checks), undefined),
	finalTheme: v.optional(v.strictObject({
		id: v.pipe(v.string(), v.regex(/^\d{4}-\d{2}-\d{2}-[0-9a-f]{8}$/)),
		theme: v.pipe(v.string(), v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/))
	})),
	state: v.picklist(['synced', 'stopped', 'unpublished']),
	stage: v.picklist(['fetch', 'download', 'land', 'conflict', 'upload', 'push', 'done']),
	problem: v.fallback(v.nullable(v.picklist([
		'external', 'journal', 'conflict', 'invalid', 'branch', 'unrelated', 'merge', 'validation', 'prepare',
		'apply', 'recovery', 'fetch', 'metadata', 'requests', 'offline', 'absent', 'oversize', 'transfer', 'experiment', 'changed', 'push', 'unknown', 'ahead'
	])), 'unknown'),
	retry: v.picklist(['none', 'next', 'manual', 'land', 'recover']),
	experiment: v.fallback(v.nullable(v.pipe(v.string(), v.regex(/^[a-z0-9][a-z0-9-]*$/))), null)
});
const entry = v.object({
	category: v.picklist(['trash-ref', 'generation', 'cache', 'media']),
	name: relativeName,
	deletedAt: instant
});
const cleanup = v.object({
	// Skip an invalid entry without hiding the other records or the sync state.
	entries: v.pipe(v.array(v.fallback(v.nullable(entry), null)), v.transform((items) => items.filter((item) => item !== null)))
});
const snapshot = v.object({
	sync: v.nullable(v.object({ report: v.nullable(report), pending: v.optional(v.nullable(v.boolean())), lastSyncedAt: v.nullable(instant), running: v.boolean() })),
	writeBlocked: v.boolean(),
	cleanup: v.optional(v.nullable(cleanup))
});

export type SyncSnapshot = v.InferOutput<typeof snapshot>;
export type CleanupEntry = v.InferOutput<typeof entry>;
export type SyncReport = v.InferOutput<typeof report>;

/** Read the allowlisted UI fields. Error details, paths and credentials have no place in the snapshot. */
export function readSyncSnapshot(raw: unknown): SyncSnapshot | null {
	const parsed = v.safeParse(snapshot, raw);
	if (!parsed.success) return null;
	const { sync, writeBlocked, cleanup } = parsed.output;
	return {
		sync,
		writeBlocked,
		cleanup: cleanup ? { entries: cleanup.entries.toSorted((left, right) => Date.parse(right.deletedAt) - Date.parse(left.deletedAt)) } : null
	};
}
