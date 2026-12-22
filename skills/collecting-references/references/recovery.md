# Recover a collection

Start with `hub status` in the same checkout.

## Changes outside the collection

The report gives the number of changed files outside the collection targets and up to three of their paths. Check unfamiliar changes with their owner. Do not touch the approved files, the collection record or the index.

- **A file you edited yourself.** Copy it outside the checkout, compare the copy, then return only that file to `HEAD`.
- **A new file you made.** Move it outside the checkout.
- **A file you deleted.** Record separately that you meant to delete it, then restore the original.

Never reset the whole checkout.

## `media-format`

Compare the reported field with the file's real format. Tell the PDF from the extracted JSON and a page image from a recording. When the same hash appears in several fields, check each one.

## Resume

Run the resume command only when `hub status` shows it, exactly as printed. After it succeeds, check `HEAD` and the collected files. Then reapply the edits you kept outside the checkout and save them separately.

A finished collection has no record to continue. If the response was lost, check the current commit and items first so you do not collect the same thing twice.

## Cancel and retry

When the run reports that it cancelled and restored, check the existing files and changes, fix the cause and try again. Media can remain on this device even when the run failed during preparation.

## A record that cannot be read

If `수집 기록을 확인할 수 없습니다` appears, or the collection conflicts with your changes, start no new collection. Keep the working files and the records in the Git management folder as they are and compare the changes with their owner. Never overwrite the files or delete the records.
