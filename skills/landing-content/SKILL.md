---
name: presentation-hub-landing-content
description: Use when starting, saving, checking, sharing, landing, archiving or restoring Presentation Hub experiments, importing media, syncing devices, resolving conflicts or diagnosing an interrupted write in a content checkout.
---

# Edit content and land an experiment

The default hub address serves the content repository's live `main`. Leave its files untouched. Identify who manages your worktree before editing.

| Worktree | Who saves changes |
| --- | --- |
| Managed experiment returned by `hub try` | Edit files in the returned folder. The hub handles staging, commits and branch changes. |
| Worktree you created yourself | You edit and commit. **Only committed changes land.** A preview may include unsaved files. |

## Choose a server

Use the same CLI version as the hub server. Check `hub --help`. If the command is unavailable, run the built hub's `build/hub.js` with Node from your current directory. Without a branch argument the CLI still infers the experiment from that directory.

The CLI checks `--server`, then `HUB_SERVER`, then `http://127.0.0.1:3000`. Worktree and transfer commands require the local hub's HTTP address on `127.0.0.1`. For port 4100, run `hub --server http://127.0.0.1:4100 try forum-2026` and keep using that address. Omit credentials and page paths. Start the server with `HOST=127.0.0.1` and the chosen `PORT`, leaving `ORIGIN` unset. Stop if the server is unavailable or its version differs.

## Work in a managed experiment

1. Run `hub try forum-2026`. Use up to 64 lowercase letters and digits in groups separated by single hyphens. The name `main` is reserved. On first use a shared name starts at the tracked commit. Choose an unused name to start fresh. You can resume a managed experiment when it is clean or resolving conflicts. Choose another name if a manual worktree already uses it.
2. Enter the printed folder and open the reported preview URL. The hub prepares dependencies, types and skill links. Adding missing ignore rules or `tsconfig.json` settings may create a setup commit.
3. Edit the files. For a new deck, run `hub deck new forum` and fill the empty segment list in `decks/forum/deck.json`. Existing folders are protected. Duplicate, delete, move or copy segments with `hub deck segment dup|rm|mv|cp`. To return to a past version or bring back a deleted deck, find the commit with `hub deck history` and run `hub deck restore <deck> <commit>`. Before saving a deck run `hub deck check forum`. It lists each problem with its segment, stop and JSON pointer without writing anything. By default the hub saves five seconds after the last edit. Run `hub save` to save immediately.
4. Use `hub status` to check `HEAD`, pending changes, the preview URL, build errors and unresolved conflicts. Edits during a save wait for the next one. If autosave is blocked, `hub status` prints the reason and the paths. Follow its message, then run `hub save`. `hub scenes` and `hub themes` report the last saved scene variants, props, beat counts and theme status as JSON. Save before querying recent edits.
5. Run `hub check` and capture the first stop with `hub shot forum 0`. The stop index starts at zero and defaults to zero. Each command saves pending changes first and works from that commit. Compare the printed commit IDs and inspect the PNG. Saves, landings and screens keep working while a check runs, and edits saved in the meantime are not part of the printed commit. Checks, captures and scene or theme listings run one at a time across experiments, so yours may first wait for another check. The check draws only scene and theme combinations that are missing from live and have never passed, so landing a checked commit draws nothing again. Use `./.hub/check` to draw everything. A failed check leaves the commit intact. `hub pdf forum --out talk.pdf` builds a PDF directly from the current files. Prefix filenames starting with a dash as in `--out ./-talk.pdf`.
6. When a change alters what a deck shows, hand it over before landing. Run `hub save`, then `hub deck check forum`, and give the person the comparison address. That is the preview URL from `hub status` with `changes` added, which ends in `/w/forum-2026/changes`. It shows only what landing would change, the live segment (`지금`) beside yours (`바뀐 것`). If the check still prints off-center warnings (`쏠렸습니다`) or type size warnings (`글자가 작아`, `글자 크기`), list them in the same message: the slide number, what the check measured and whether you meant it. The comparison page does not show them. Then wait and leave the files alone. A save made in the meantime stops the landing and the person has to look again. The person either lands it there with `라이브에 합치기` or sends notes back. If they have already told you to finish without asking, skip the wait and go to the next step.
   - Notes arrive together in one commit named `요청 N개 등록`, one file each in `decks/<id>/requests/`. The hub does not call you, so the person pastes a message that lists them. Fix each one, answer it as `presentation-hub-replying-to-requests` describes, then save, check and hand over the same address again.
   - The comparison closes a pending missing-component warning if the experiment disappears, a refresh fails or editing changes hands. Read the comparison again before confirming. The page states why landing is blocked. For edits on both sides or a conflict, run `hub catchup`, resolve what it reports and hand over again.
7. Run `hub land` from the worktree. It saves remaining changes and checks the candidate merged with live. The candidate can fail even after a successful experiment check. A rejection by the checks lists up to 20 lines, with segment, path and reason for a deck and only the rule and name for a scene or theme. Files under `finals/` are decks kept exactly as presented, and only the live hub changes them. If your experiment edited or deleted one, landing stops and prints a command that brings it back. Run that command, then `hub save`, and land again.
   - If a component would disappear only after merging, `hub land` stops before publishing, prints the deck ID, slide number, component ID and a confirmation token to stderr, and exits with code 1. It never waits for input or retries. Keep the deletion tab open. Use **최근 삭제** in that tab to restore the component or fix the slide in the experiment. Reopen the comparison or run the original command again. Check the affected live deck with `hub deck check <id>` after landing.
   - Only if the owner accepts the missing slide and its notice in the presentation and PDF, repeat the same command with `--confirm-missing <token>`. Preserve the server and branch or linked checkout. Never auto-confirm in a script or delegated task. Discard that token if either commit changes. The server checks the merge again. An existing warning or an unused version alone does not require confirmation.
8. Read what `hub land` prints about former looks, described below, before you edit again.

## Former looks kept as versions

When `hub land` or an approval on the comparison page changes the picture of a segment, the hub adds the look that live was using to that segment as a version. Do not copy the old segment or write `takes` by hand for this.

- **Kept:** segments whose scene, props, beats or other visible values changed, and segments whose scene code changed the picture. Editing one function in a shared file only affects scenes that use it. When only the code of a segment changed, the hub plays the old and new looks side by side and keeps nothing if every frame matches. That can add up to about 40 seconds to a landing that edits scene code. A segment it could not compare in that time is kept. So are scenes it cannot judge from pictures: ones that react to clicks or keys, contain a video or a button, use CSS animation or transitions, read the window, the document or the device (such as its size or focus), import a package, or name objects or anchors. A segment that advances on its own (`auto`), that enters or is followed by a `morph` or `continue` transition, or whose transitions changed together with its code, is kept too. Sync between devices keeps nothing.
- **Not kept:** new and removed segments, changes to notes or transitions only, a look that is already a version, code edits that draw exactly the same frames, and changes made only to a theme. Segments with `part` are skipped.

The new look stays in use and keeps the name, note and ID of the version it replaces, or the name you gave it in the experiment. The former look is placed just before it and named after the day of the landing, such as `12/29 반영 전`, then `12/29 반영 전 (2)` for the next landing that day. In a segment that had no versions, the new look becomes `버전 1`. So do not land a second time just to fix names. Rename the version in use only when its old name no longer describes the look, and do that in the experiment before you land.

The landing is one merge commit. The command prints these lines after the live `HEAD`:

| Line | Meaning |
| --- | --- |
| `앞 모습을 버전으로 남긴 슬라이드 · <deck>: <segment>, <segment>` | The former look of each listed segment is now a version. |
| `앞 모습을 버전으로 남기지 못한 덱 · <deck>: <reason>` | The landing succeeded without versions for that deck. Tell the person. The former look is in `hub deck history <deck>`. |
| The same line with `앞 모습을 버전으로 더했지만 지금은 그릴 수 없습니다: <reason>` | The version is in the deck, but the current hub cannot draw it. Tell the person the reason. Leave the version in place. |
| `작업 사본도 라이브에 맞췄습니다. HEAD <commit>` | The command also ran a catchup in your managed worktree. Reread the deck files before editing them. |

**Before you continue in the same experiment, bring those versions into it.** `hub land` does this itself when you run it inside the managed worktree. If you lost the response to a landing, run `hub land` there again. It reports `라이브에 이미 포함되어 있습니다` and updates the worktree when it is behind live. After an approval on the comparison page, a landing by name from another folder or a message that the worktree was not updated, run `hub catchup` first. In a manual worktree, merge live `main`. If you skip this, the comparison page blocks the next approval and `hub land` can report a conflict in `deck.json`. When you resolve one, keep the `takes` from live.

## Collect and check references

Follow `presentation-hub-collecting-references` to collect public sites, effects or presentation PDFs, import references from a web project with `ref:import`, or register a taste canvas with `ref:canvas`. If the connection drops, run `hub status` in the same worktree. Use the displayed `--resume` command only when the status report offers it.

If unrelated edits block collection, the report gives a count and up to three paths. Leave approved files, the collection record and the index intact. Verify unfamiliar changes with their owner. Save a copy of your own edits outside the worktree and check it before restoring just those files to `HEAD`. Move your own new files outside the worktree. Record any intentional deletions before restoring the deleted files. Never reset the whole worktree. Run `hub status` again in the same worktree, finish collection and check the resulting commit and files. Reapply your edits and save them separately.

After editing references, check the files and fields reported by `hub check`. If you remove a page, update members in `library/sets/` that point to it. If you remove a set, check statements scoped to it in `library/statements/`. For a taste canvas, match the piece order and image hashes in `index.html` to the item's `detail.pieces` and `media`. Keep `canvas.js` in the same folder. All original media and derivatives for the references must be available on this device.

## Theme sources and status

Follow `presentation-hub-absorbing-themes` to collect and measure references and build candidates. After publishing candidates with `hub land`, check their sources and reinterpretation in live and hand over the comparison address and reference strings. A person decides adoption and retirement.

Read `commit` and each theme's `status` in `hub themes`. `ready` and `error` are build and check results. Adoption is in `themeStatus`: `candidate`, `adopted` or `retired`. Even when the command succeeds, check `issues` and each row's `errors`. `themeStatus` can be missing when a file is broken or the server is older. `hub themes` does not save files you are editing.

The preview checks in `./.hub/check`, `hub check` and `hub land` skip a `retired` theme when no current deck uses it. CSS and source validation still apply. Returning it to `candidate` or `adopted`, or restoring a deck that uses it, triggers a fresh preview check on both canvas sizes. Preserve themes referenced by archived finals, active presentation copies, unfinished requests or another theme’s `derivedFrom`. If one side deletes a theme while the other edits its files, `hub catchup` reports delete conflicts in the original folder. Resolve each file with `hub resolve`, then run `hub save` and `hub land`. This also applies to conflict experiments created by `hub sync`. Restore the parent theme before restoring a derived theme. A new final must have its theme in the merged candidate. Landing preserves pre-existing missing themes on live. Sync preserves those already missing on either side and logs them on fast-forward. When a merge would leave a final without its theme for the first time, use the reported final and theme IDs to restore the theme before retrying. In the hub, expand the theme evaluation and use `삭제` next to `쓰는 덱`. If the hub reports a dependency, resolve it before deleting the theme.

At `/w/<name>/library/` in a workspace, find the themes and decks that use a set below its description, or that use an item in its detail. The list is folded into one line with the number of themes and decks. Open it to see each theme, the route when the theme uses the item only through another item (`… 경유`), and the deck titles. Click a theme name and copy `theme:<id>` on the theme screen. If some themes have errors, check the file and field first.

The following is `themes/line-study/theme.json` for the hub's public example set `reading-patterns`. In a checkout without that set, substitute a real set, its items and pieces inside them. Put `theme.css` in the same folder and follow “Fill missing theme values” in `presentation-hub-authoring-scenes`.

```json
{
  "v": 1,
  "id": "line-study",
  "name": "Read along the line",
  "status": "candidate",
  "set": "reading-patterns",
  "sources": [
    { "item": "deck-cellular-automata", "piece": "page-4", "took": "The reading order from the title into the two series" }
  ],
  "reinterpret": [
    { "from": "Contrast between the two series", "how": "change", "ours": "Draw only one series in the accent color", "why": "The thing to compare is found at first glance" }
  ]
}
```

- `id` must match the folder name. With `set`, write at least one line each in `sources` and `reinterpret`. Omit `piece` if you did not pick one. A theme you designed yourself can leave out `set` and keep both lists empty. `library/hub-tokens.json` records sources and reinterpretation in the same format and holds only those two lists and an optional `v: 1`.
- `how` is `take`, `change` or `drop`. Leave `ours` empty only on a `drop` line. A theme that branched from an earlier one names it in `derivedFrom`. Two themes must not name each other as parents.
- An existing theme without `theme.json` reads as adopted with no sources. Reading it creates no file. When you make a candidate, write its status explicitly and keep the `marks` a person left and the existing evidence. Keep the files of a retired theme while a deck uses it.
- `./.hub/check` resolves sources in the current folder, `hub check` in the saved version and `hub land` in the candidate merged with live. For `[theme-source] themes/line-study/theme.json#/sources/0/piece`, check the piece ID in the item that the first source points to. If the reference pieces changed on one side, reconcile both sides and check again.

## Add media

1. In the file-editing experiment from `hub try`, confirm save and conflict status with `hub status`. Use `hub save` first to keep unrelated edits separate.
2. Pass one or more files to `hub media add cover.png clip.mp4`. Video requires `ffmpeg`. Each file can be up to 100 MiB. The local command imports originals and derivatives. The server verifies metadata and relationship files and saves them with any pending edits. Original filenames appear in the commit message. Reusing the same image or video preserves valid metadata byte for byte, including the example source, key order and whitespace. Only `sha256`, `size`, `type` and an optional nonblank `source` for example images and videos are allowed. Unknown and duplicate keys block the import. An unchanged import creates no new commit. On a conflict, compare the named file with its recorded hash, size and type. Preserve the source and resolve the mismatch before another import.
3. Copy the returned original `media:<sha256>` into the deck or scene preview and run `hub check`. Importing alone leaves the deck unchanged.
4. After an interruption or lost response, check the current commit and retry `hub media add` with the same files in the same order. A different list is rejected. `hub status` reports an unfinished import separately from the saved state. Until it finishes, autosave, takeover, `hub deck new`, catchup, sharing, landing and removal stay blocked across restarts. Keep all files and records intact.

In a manually linked worktree, run `./.hub/media-add <file>...` at the root. This standalone command writes files without using the server. Managed experiments need the server's save procedure. Never import directly into live.

## Continue on another device

Use each device's own hub. Both need the same content remote configured. Images and videos travel over that remote too, unless every hub of the repository was given the same media folder. Keep device paths and remote addresses out of content files.

1. In your managed file-editing experiment on the sending device, run `hub share`. It saves remaining changes, uploads media first and shares that commit. Unshared experiments stay local. Repeat when you want to share a later change.
2. On the receiving device, run `hub sync` from any folder to sync live. Run `hub shared` and inspect `name` and `commit` under `experiments` in the JSON. This command only lists the last tracked experiments. It never refreshes them or creates a worktree.
3. Once `forum-2026` appears, run `hub try forum-2026`. Opening an absent name may create a new experiment. The first open fetches media and creates a worktree from the tracked commit. An existing local copy takes precedence. Enter the printed folder and compare the commit from `hub status`. If they differ, run the offline check below. When it lists this experiment neither as existing only on this device nor as having unsaved edits, the copy is only an earlier share. Archive it as below and run `hub try` again. Otherwise it holds local work, so keep it.

By default live sync runs five seconds after a change and every five minutes otherwise. The live header shows the last success and any reason for stopping. Sync now and `hub sync` join an active run.

- **Conflict.** Open the named experiment with `hub try <name>`, resolve conflicts below and land it with `hub land`. Sync stays paused until that experiment lands.
- **Remote or media store unreachable.** Sync retries by itself, even after a server restart. While the remote is unreachable, the hub asks every 30 seconds whether it answers and syncs as soon as it does. A failed media transfer waits for the next cycle. Local saving and landing continue meanwhile and upload with that retry. Use Sync now or `hub sync` to retry immediately. Before working without internet and after returning, run `node scripts/setup/check.mjs --offline <content folder>` in the hub folder. It reports whether sync finished, which experiments exist only on this device, and which experiment folders have unsaved edits. If the notice persists, check the remote address and access, then the media folder setting if one is used.
- **Media not uploaded yet (`absent`).** The remote commit uses a file that no hub has uploaded. Live stays as it was and sync retries by itself, and this hub still uploads the files it has. The file arrives after the hub that added it syncs. Ask that person to open their hub and run `hub sync`.
- **Media over 100 MiB (`oversize`).** The commit stays local. The hub server log names the file. Add a smaller file with `hub media add`, change the references, delete the old file's `media/meta` and `media/derived` records and land. The next sync uploads the rest.
- **Interrupted check (`land`, `prepare`, automatic retry).** The hub keeps live untouched and retries after 5, 10, 20 and then every 40 minutes by default. It checks the two commit IDs each regular interval and retries sooner if either changes. Check the network, server load and free disk space if this persists. A timeout during `hub check`, saving or `hub land` needs a fresh command after the machine recovers.
- **Validation failure.** The hub checks the remote commit each interval. It repeats the check once after a new remote commit or hub revision. To check sooner after fixing the problem, run `hub sync`.
- **Rejected remote setting (missing name or unsupported address form) or received media failure.** Fix the cause and run sync manually. If live writes are restricted, check review and recovery first.
- **Upload failure.** Local commits remain. Ordinary live push failures retry next cycle. For a failed experiment share, inspect the rejection and commit before running `hub share` again in that experiment. Never blindly replay an uncertain request or overwrite the remote.

## Resolve conflicts

In a managed worktree, `hub catchup` saves first and merges current live into the experiment. On conflict it exits with code 1 and lists unresolved paths. Autosave and watched builds pause. Creating decks and landing are blocked.

Preview windows and list thumbnails keep the pre-catchup deck. If a restart or watch eviction loses the previous generation, requests return 503. Continue with `hub status` in the worktree. Use the same `hub try <name>` to take it over again if needed.

1. Use paths relative to the worktree root. Remove text conflict markers, edit the file and run `hub resolve decks/forum/deck.json`. Use `--force` only to keep markers intentionally.
   - A deck also conflicts when a line merge would put an edit into **another version or another segment**, even if no lines overlap. It happens when live switched a segment to another version while the experiment edited it. The catchup merges such a deck again segment by segment. A segment that only one side changed resolves by itself, even if the other side moved it. When both sides changed it and the edits crossed, the markers hold the whole segment from each side. Keep the live segment, which holds the version the user picked, and move your edit into the version you edited: the entry in `takes` with the same `id`, or the segment's own fields if live uses that version. If your segment has no `takes`, the ID of your version is the segment's `take`, or the segment's own `id` when there is no `take`. If live has no version with that ID, live deleted it. Ask whether to drop the edit or add it as a new version. Do not switch the version back.
   - One pair of markers around the whole deck means that the hub could not merge it by segment, for example because one side is not valid JSON. Start from the live file and repeat your edits in it.
2. To take one side unchanged, use `hub resolve <path> --ours` for the experiment or `--theirs` for the original live side. Resolve deletions, binaries and renames individually. Resolve again after further edits. A deck kept under `finals/` is one item for its whole folder, listed as `finals/<id>/final.json`. Take a side for it and do not mix the files of both sides. It conflicts only when two devices changed the same one, so ask the user which one to keep.
3. With zero unresolved paths, use `hub save` to create a merge with the original two parents. Check and land again. Edits outside the conflict do not block you. `hub status` lists them and `hub save` commits them with the resolution. To leave the catchup, use `hub catchup --abort`. It restores only the files the merge changed, archives edits found in them and prints how to read them. Other edits and new files stay in place.
4. When a command stops on listed files, follow its message and repeat the same command. If an incoming `.gitignore` would expose ignored local files, move those files outside the worktree. `hub status` still works while other commands are blocked and shows the reason and the files.
5. If records changed unexpectedly, preserve them and the worktree. Verify the experiment and server address and contact the operator. Avoid forced commits and manual record deletion.

## Choose the landing target

- Run `hub land` inside a linked worktree on the same device, including from a subdirectory. The hub compares both the repository and experiment commit.
- Outside the worktree, use a name as in `hub land study/charts`. **A named branch selects the server's branch.** Verify it points to the intended commit. On a tailnet specify both the hub HTTPS address (`*.ts.net`) and the experiment name. This command cannot transfer local files or commits from another device.

## Check the result

| Result | Follow-up |
| --- | --- |
| Landed or already included | Verify the reported live `HEAD`. It differs from your experiment commit when former looks were kept or live had moved. An included experiment needs no further publication. |
| Server unavailable or version mismatch | Check the running server, address and versions. The CLI stops before sending a landing request. |
| Repository or commit mismatch | Compare the worktree's repository and latest commit with the server. Keep the checkout checks in place. |
| Merge or validation failed | Read the lines after the rejection first. For a deck they name, run `hub deck check <id>`. Use `hub catchup` or fix `hub check` errors. If the rejection names a deck and its segments, a line merge puts edits in the wrong version or segment. In a managed worktree `hub catchup` resolves or marks them. In a manual worktree, merging live into the branch shows **no conflict** for such a deck, so open the named segments afterwards and move your edits to the version and segment they belong to. For a manual worktree resolve conflicts with live, commit the intended changes and use `./.hub/check` for dependencies, lockfile, scenes, themes, types and media. Follow the deck authoring skill for structure and scene props. Confirm the corrected commit before retrying. |
| Hub server killed while creating an experiment | Once the server is back, repeat the same command: `hub try <name>`, the original `hub restore` command, or `hub sync` for a conflict experiment. The hub rebuilds only what it left behind. If the message names a folder with your changes, move that folder elsewhere and repeat the command. A leftover `<name>-unfinished-<id>` folder is never reused. Check it for your own files before deleting it. If it reports staged changes or an unnamed commit, save them with the Git commands it prints first. For `hub sync` the folder appears in the server log. |
| Write permission lost while creating an experiment | Preserve the folder and branch and contact the operator. Wait for takeover to finish before editing. `hub try` cannot reinstall shared hooks. |
| Editor or write permission changed | Keep the worktree, unsaved files, hooks, write markers and interruption records. Preserve `hub-catchup.json` and `hub-restore` in the experiment's Git directory during interrupted catchup, and `hub-save.json` after an interrupted save. Once the operator verifies registration, hooks and editor identity, compare the saved commit and pending changes with `hub status`. |
| Save stopped by staged changes in a managed experiment | The hub kept the files and the index. An earlier edit may already be committed. Follow the printed commands to inspect the staged changes, save index-only files outside the worktree and unstage. Then repeat the hub command. |
| Experiment command result unknown | Check the commit, unsaved changes and unresolved paths with `hub status`. If takeover did not return a folder, confirm the server and experiment name. |
| Files changed after the commit moved but before publication | Avoid repeating the landing command. Check live `HEAD` and review subsequent changes in the deck list. |
| External live edits or interrupted write | Check review status in the live deck list. Preserve unreviewed changes and interruption records. Changes staged in the live checkout also stop writes, even when its files match `HEAD`. The hub never discards them. Ask whoever staged them to save index-only content elsewhere, then unstage. |
| Landing response missing after 30 minutes or outcome unknown | **Never retry automatically.** The branch may already have moved. Check live `HEAD` and recovery status first. Fix the cause, confirm the expected experiment commit and repeat the same `hub land` to run recovery first. Reads alone cannot recover a write. If startup recovery was blocked, fix the cause and restart the server. |

After landing, an open live deck list updates. A running presentation keeps its original version. Open a new presentation from the list to inspect the change. If using presenter view, finish the talk and reopen both windows together.

## Archive and restore an experiment

Dropping a managed experiment removes this device's worktree. Stop after `hub land` if you only intend to publish. Manual worktrees are outside this procedure.

1. Stop all editors and writers. A late write can miss the archive. Save any needed ignored files separately. Finish catchup and media imports first. Land any experiment created to resolve a sync conflict.
2. Run `hub drop forum-2026 --preview` on the hub device. Inside the managed worktree you can omit the name. Check the writer, remaining changed paths, number of commits outside live and shared commit. Stop on any mismatch. If it reports another Git repository or an unreadable folder, including one inside an ignored directory, move that folder outside the worktree and preview again. If the drop stops after the worktree has moved, move the printed folder out and ask the operator to restart the hub server.
3. **For local removal only**, run `hub drop forum-2026` and type the confirmed name. For a noninteractive run use `hub drop forum-2026 --confirm <token>` with the reviewed token. Repeat the preview if a save changes the token.
4. **Only after separate approval to delete the shared branch**, replace step 3 with `hub drop forum-2026 --confirm <token> --delete-remote <remote-commit>`. Use the full remote commit from the preview. The command exits with code 1 even if only remote deletion failed after local archival. Remote media remain intact. Never repeat a deletion after losing the response.
5. From outside the worktree, run `hub restore` against the same server to list archives. Use the exact `hub restore <archive-ref> <archive-commit>` from the list. An open experiment with the same name blocks restoration before any media is copied. Follow the returned `hub try` or `hub status` instruction. For registered reference originals and derivatives missing from this device, the hub checks the archived commit and fills only the missing files. If verification fails, the archive and any damaged device copy stay intact. For invalid metadata, inspect the named hash in the archive. For a missing or damaged file, recover `media:<sha256>` in the same repository’s device store. If the message names the repository and media folder, check the checkout, directory path and permissions. Retry with the same archive ref and commit. Unfinished reference files do not stop restoration. Run `hub check` in the restored copy to find what is left to fix. Take over the restored copy with `hub try forum-2026` and run `hub status` in the printed folder. A copy whose `package.json` or lockfile cannot be installed still opens as archived. Fix the install or build errors that `hub status` reports. If the name is already restored, a second restore is refused and prints the command to continue with.

Archives become eligible for automatic cleanup after 30 days. Media that an open presentation may still read stays while that server runs and for a further 30 days after it stops. Check cleanup history in the live header for actual removal times and items on this device. If `hub status` reports 「자동 정리를 미뤘습니다」, the last cleanup on this device was held for the printed reason and path, which may belong to another worktree. Your experiment can still save and land. Resolve it only if that path is yours, otherwise tell the user. The line stays until the next cleanup finishes. For interrupted or missing archives, preserve the folder and records and contact the operator.

## Hand off an experiment to the browser

Ask the person editing in the browser to finish pending saves before you take over with `hub try <name>`. That workspace becomes read-only in the browser. Run `hub save` and `hub status` in the returned folder before handing it back. In the experiment menu, open `실험 관리` and choose `허브에서 편집하기`. Stop writing files when the hub takes over.

Choose `라이브에 합치기` to validate and land the experiment. If the branches conflict, use `라이브 변경 가져오기` and resolve each item in the experiment or abort the catchup. This differs from an HTTP 412 in an open deck tab. For a stale deck, follow “Resolve a changed deck” in the browser editor reference of `presentation-hub-authoring-decks`. After a lost management response, check the current owner and commits before repeating any operation.
