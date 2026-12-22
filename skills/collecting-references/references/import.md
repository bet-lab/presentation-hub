# Import from a web page production hub

`ref:import` reads a web page production hub's checkout (`--repo`) and state folder (`--state`) and changes neither. It runs on the device that holds the original media. If a project has saved judgments, confirm that you have the right state folder first. Without a judgment file the items come in with no judgment, and a later import does not fill it in.

## Choose what comes in

The example command picks only the site `sun` of project `demo` from the source set `sky`.

- `--item` also accepts a source name or slug. When names collide, write the project and the judgment key: `demo/ref-sun` for a site and `demo/fx-sun` for an effect. These are not item IDs made by this hub.
- Without `--item` the whole set is read, and its members and order follow the source. Picking one item keeps the pieces, notes and relative order of the other slots. If the picked item sits in several slots, there is no telling which one is meant, so all of those slots and their notes are kept.
- Before you apply a source set as a whole, check the order and notes that were edited separately in this hub.
- Without both `--set` and `--item`, every site and effect is read. Page concepts authored in the web page production hub are excluded.

## What the reader accepts

The lists are read from supported TypeScript declarations and expressions only. If the import stops at an expression it cannot interpret or at a bad latest judgment file, check the format and path in the source. Source code is never executed and the state folder is never modified.

Captures and recordings that exist only at an external address are downloaded from the public address. The limit is 512 MiB per file, applied to the transferred size and to the decompressed size. For material whose terms of use are unknown, check with the original provider before reusing it.

## Check provenance and repeat imports

Check the origin in the item's `collected.how` and the set's `created.how`. Judgments are carried over on the first import only. Reasons that are not registered are appended to the judgment note.

Importing again with the same project and judgment key updates the name, address, collection notes and media. Judgments and notes left or removed in this hub, favorites and the colors and fonts read the first time are kept. An item becomes a new one if you delete it along with the references pointing to it, or change its source key.
