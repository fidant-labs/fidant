# 0136: A size limit and the quarantine mark in fidant request

- Status: Accepted
- Date: 2026-12-10
- Linear: FID-756
- Features: request, cli

This record amends 0106 (`0106-cli-request.md`), 0107 (`0107-request-forms.md`), 0114 (`0114-every-transfer-a-bundle.md`), 0121 (`0121-take-one-person-answers-unasked.md`), 0126 (`0126-cli-request-safety-number.md`), 0128 (`0128-cli-group-request.md`), 0132 (`0132-cli-request-ask-before-saving.md`), 0133 (`0133-cli-request-continues-a-dropped-file.md`), 0134 (`0134-cli-request-file-fields.md`) and 0143 (`0143-cli-request-secret.md`): read the points of theirs that "Replacements" below lists with those replacements, from FID-756's merge. It changes nothing in what counts as a leak (point 9).

## Context

- `fidant request` takes files of any size from one person, so whoever holds the link can fill the disk (0106, security review point 3). With `--group` it takes at most 32 MiB of files per submission, and 512 MiB for the link (0128 point 12).
- The offer gives the size of the whole bundle: the files and a header of at most 16,388 bytes, which is 4 bytes and a manifest of up to 16 KiB. Each file's own size is in the manifest, which comes only after ACCEPT (0114 point 7).
- In a terminal, `fidant request` asks about each offer before it accepts it, unless `-y` is given (0132). The question shows the bundle's size, "at most". Without a terminal nobody is asked.
- A secret that `--secret` asks for is at most 32 KiB, in memory or in a file of its own (0143).
- A browser on macOS marks a download with the extended attribute `com.apple.quarantine`, so Gatekeeper checks the file when it is first opened. `fidant request` sets no mark (0106, security review point 4).
- Node has no call that sets an extended attribute. macOS has `/usr/bin/xattr`, a native program, which takes a path. `/.vol/<device>/<inode>` is a path to a file that doesn't hold its name.
- 0106 allows a received file's name in the CLI's memory and output and as the saved file's name, and "Nowhere else". Other users of the machine can read every program's arguments in the process list.

## Options considered

### How a size is written

| Option                                        | For                                                              | Against                                                                         |
| --------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| A. A number and a unit of 1000: B, kB, MB, GB | The units the CLI prints sizes in, so a printed size reads back. | A script that has a number of bytes must add `B`.                               |
| B. `K`, `M` and `G`, as `curl` takes them     | Known from other tools.                                          | `curl` counts in 1024, so `500M` would mean another size than the CLI's 500 MB. |
| C. Also a bare number, as bytes               | Short in a script.                                               | `--max-size 500` from someone who meant MB declines almost every file.          |

### What is measured

| Option                                     | For                                                      | Against                                                                                        |
| ------------------------------------------ | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| D. The bundle, at the offer                | One check, and the sender always gets a DECLINE.         | The header counts too. With room left for it, a limit of 1 kB lets a file of 10 kB through.    |
| E. The file, at the offer and the manifest | The limit is exact, and matches the size the CLI prints. | Two checks. A file just over the limit is refused after ACCEPT, so its sender gets no DECLINE. |

### How the mark is set

| Option                                   | For                                            | Against                                                                                              |
| ---------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| F. `xattr` with the file's path          | Simple. It works on FAT32 and ExFAT too.       | The name would show in the process list, which 0106 doesn't allow. The path could name another file. |
| G. `xattr` with `/.vol/<device>/<inode>` | No name. It names the file the CLI holds open. | It fails on FAT32 and ExFAT, where `/.vol` doesn't reach the file.                                   |
| H. `xattr` with `/dev/fd/3`              | No name and no inode number.                   | It fails with EACCES.                                                                                |
| I. A native module that calls `setxattr` | No other program to start.                     | A new native dependency for one call.                                                                |

### When the mark can't be set

| Option                       | For                                                     | Against                                                                            |
| ---------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| J. Save the file and say so  | The sender's file isn't lost. Works on FAT32 and ExFAT. | A script that ignores stderr doesn't learn that the mark is missing.               |
| K. Fail, and remove the file | Every saved file is marked.                             | `fidant request` would stop working on FAT32 and ExFAT, which could hold the mark. |

### With `--group`

| Option                                    | For                                                                               | Against                                                                                                                                                        |
| ----------------------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L. `--max-size` is refused with `--group` | Small. A group link already has its caps: 32 MiB per submission, 512 MiB in all.  | A requester can't set a lower limit for a group link.                                                                                                          |
| M. DECLINE after ACCEPT                   | A sender whose file is over by less than 16 KiB would learn that it was declined. | It changes the transfer code that the page shares, and the sender's text, which says "most likely because it took too long" (0125 point 5). FID-831 tracks it. |

## Decision

Options A, E, G, J and L. `fidant request --max-size <size>` refuses more than that, all files of an answer together, and on macOS `fidant request` sets the quarantine mark on every file it saves, where the CLI can set it. On FAT32 and ExFAT it can't: that is the price of keeping the file's name out of the process list (point 7).

1. **The option.** `--max-size` takes a number, at most one space, and B, kB, MB, GB or TB, in any case: `500MB` or `"1.5 GB"`. Units are steps of 1000, and the result is rounded to a whole byte. Anything else stops the CLI with exit 2 before any request: no unit, `K`, `M`, `MiB`, `1e3MB`, `1,5GB`, a negative number, less than 1 byte, or more than a safe integer. Every other command, and `fidant request` with `--group` or `--secret`, refuses the option with exit 2 before any request, with nothing on stdout (point 6). Without it there is no limit for a one-person run, as before.
2. **What it limits.** The files of one submission together, without the bundle's header: one file, or with `--file` one for each label (0134). Files of exactly the limit are saved.
3. **At the offer.** A bundle larger than the limit plus 16,388 bytes gets DECLINE. The sender learns that it was declined, and the sender's key fingerprint isn't printed. With `--check`, the requester answers the safety number first, as 0126 point 6 says. The question about the files (0132) isn't asked: the answer is already no. After a drop the same sender can offer another file (0133 point 4), and the limit holds for that one too: an offer over it ends the run, and what had arrived of the first one is removed.
4. **At the manifest.** Files larger than the limit in a bundle that passed point 3 fail before the CLI makes any file, so nothing of them reaches the disk. ACCEPT has gone out by then, so the sender only sees the connection end, as with a text in place of a file (0114 point 7). When the CLI asks about the files (0132), this comes after the requester's `y`.
5. **The end.** Either refusal ends the run with exit 21, not 20, which means that the requester declined the file (0132 point 6). stderr says "The sender offered more than --max-size, so the CLI declined it." It doesn't repeat the limit, because the CLI's sizes are rounded.
6. **Not with `--group` or `--secret`.** `fidant request --secret --max-size <size>` stops with exit 2 before any request: "--max-size can't be used with --secret: a secret is at most 32 KiB." No useful limit is lower than that, and refusing a secret by its size would tell its length, which 0143 point 6 keeps out of the output. `fidant request --group --max-size <size>` stops with exit 2 before any request: "--max-size can't be used with --group, which takes at most 32 MiB for each submission." Option L, because a file over the limit by less than about 16 KiB is refused after ACCEPT (point 4), where a plain close reads to its sender as a lost connection. The sender comes back by itself and, on a group link, keeps others out. Measured against the real server: a file 1 byte over was refused 13 times in 75 s, while a second sender never got in. A group link already takes at most 32 MiB per submission and 512 MiB in all (0128 point 12). FID-831 tracks DECLINE after ACCEPT, which would let `--max-size` and `--group` go together.
7. **The mark.** On macOS, once the CLI has made an empty file and before it writes the first byte, it runs `/usr/bin/xattr -w com.apple.quarantine "0081;<time>;Fidant;" /.vol/<device>/<inode>` and waits for it, for at most 5 s. It does this for each file of an answer, one after the other, and for a secret that it saves (0143). A secret that it shows is no file and gets no mark. The time is in seconds since 1970, in hexadecimal. The device and the inode come from the open file. The mode stays `0600`. Other systems run nothing and say nothing. `/.vol` keeps the file's name out of the process list, but it doesn't reach a file on FAT32 or ExFAT, so there the CLI can't set the mark. `xattr` with the path would set it there (Consequences), and would put the name in the process list, which 0106 doesn't allow. So the trade is no mark on those disks, in return for no name in the process list.
8. **When the mark fails.** The file is saved all the same, with the same exit code. stderr says once for the answer: "macOS's quarantine mark couldn't be set on this file, so macOS won't check it when you first open it." When the form has several fields, one mark that failed is enough, and it says: "macOS's quarantine mark couldn't be set on every file, so macOS won't check them all when you first open them." The CLI never tries again with the path, because that would put the name in the process list.
9. **The leak model.** No exception is added or widened. No name, content or key goes anywhere new, and nothing new is sent. Two traces are new, both on the requester's machine: the process list briefly shows a device and an inode number, and the saved file carries a mark with "Fidant" and the time.
10. **Versions.** `apps/cli` goes to 0.25.0. `MINIMUM_CLI` stays, because no form that a released CLI shares with the pages or the server changes (0055).

### Replacements

| Record | Where it says                                                                                                                                                                             | Read                                                                                                                                                           |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0106   | "Arguments": "Options: `--origin`, `--signaling`, `--wait <minutes>`, `-h`/`--help` and `-V`", to which 0126 adds `--check`, 0128 `--group`, 0132 `-y`, 0134 `--file` and 0143 `--secret` | Also `--max-size <size>` (0136 point 1).                                                                                                                       |
| 0106   | "stderr": the list of status lines, as 0126 and 0132 read it                                                                                                                              | Also a line when the quarantine mark can't be set (0136 point 8). Of an offer that point 3 here declines, only the line in point 5 shows.                      |
| 0106   | "Exit codes", as 0114, 0126 and 0132 read it: 21                                                                                                                                          | 21 also covers a file larger than `--max-size` (0136 point 5).                                                                                                 |
| 0106   | "Security review", point 3: "the CLI takes what the page would", and "A cap, `--max-size`, is FID-756"                                                                                    | The same without `--max-size`. With it, a file larger than the limit is refused before anything is written (0136 points 2 to 4).                               |
| 0106   | "Security review", point 4: "The CLI, like `curl`, doesn't. Accepted, and stated in the docs. Setting the mark is FID-756."                                                               | The CLI sets the mark before the first byte. Where it can't, it saves the file and says so (0136 points 7 and 8).                                              |
| 0106   | "Security review", point 9, as 0132 reads it: stderr also holds the fingerprint, the size and the `from` of an offer that is declined or never answered                                   | The same for an offer that it asks about. An offer that point 3 here declines leaves none of them (0136 point 3).                                              |
| 0106   | "Consequences", known gaps: "No prompt, no size cap and no quarantine mark (FID-754, FID-756)", of which 0132 closes the first                                                            | FID-756 closes the other two.                                                                                                                                  |
| 0107   | "Replacements", on 0106's "The sender's key", as 0126 and 0132 read it: when it asks, the CLI prints the fingerprint "at each offer, before the question"                                 | The same, except that it prints no fingerprint for an offer that point 3 here declines (0136 point 3).                                                         |
| 0114   | Point 7: `fidant request` "accepts a bundle offer", as 0126 and 0132 read it, and "makes the file when the manifest arrives"                                                              | With `--max-size`, it declines a bundle that is clearly too large, and makes the file only when the manifest's size is within the limit (0136 points 3 and 4). |
| 0121   | Point 7: "`fidant request` already accepts the first bundle at once", "with no cap", as 0126 and 0132 read it                                                                             | The same without `--max-size`. With it, a file larger than the limit is refused (0136 points 3 and 4).                                                         |
| 0126   | Point 6, as 0132 reads it: after `y` to the number, the CLI accepts the offer with `-y`, and otherwise asks about the file                                                                | The same, except that an offer that point 3 here declines is neither accepted nor asked about (0136 point 3).                                                  |
| 0126   | Point 7, as 0132 reads it: a sender whose number matched is asked about each of its offers, unless `-y` is given                                                                          | The same, except for an offer that point 3 here declines (0136 point 3).                                                                                       |
| 0128   | Point 12: "`--max-size` (FID-756) stays open for one-person runs"                                                                                                                         | `--max-size` is for one-person runs only, and `--group` refuses it (0136 point 6). FID-831 tracks taking both.                                                 |
| 0132   | Point 3: the question "comes at the offer, before ACCEPT", and stderr shows the fingerprint and the offer's size                                                                          | The same, except that a bundle that point 3 here declines is never asked about, and nothing of it shows (0136 point 3).                                        |
| 0132   | Point 5: "After `y` it accepts the offer, pins the sender, and goes on as before"                                                                                                         | The same, except that a file that only the manifest shows to be over `--max-size` then ends the run with exit 21 (0136 point 4).                               |
| 0133   | Point 4: if META differs, the CLI "removes the part and takes the new offer from the start", and a run that asks "asks about that offer first"                                            | The same, except that an offer that point 3 here declines is neither asked about nor taken, and ends the run with exit 21. The part is removed (0136 point 3). |
| 0133   | Point 5: what still ends the run is "Everything that ends it today but a lost connection"                                                                                                 | Also a file larger than `--max-size` (0136 point 5).                                                                                                           |
| 0133   | Point 8: a connection that is lost before the CLI accepted an offer "waits again on the same link"                                                                                        | The same, except that an offer that point 3 here declines ends the run with exit 21, also when the connection is lost before DECLINE is out (0136 point 3).    |
| 0134   | Point 3: an answer is checked for "the number and the kind of the items" before the CLI makes any file                                                                                    | Also for the files' sizes together, with `--max-size` (0136 point 4). It then ends as `too-big`, with exit 21.                                                 |
| 0134   | Point 6: the lines stderr shows with `--file`                                                                                                                                             | Also one line when the quarantine mark can't be set on every file (0136 point 8).                                                                              |
| 0143   | Point 1: `--group`, `--check`, `--wait` and `-y` work with `--secret`, and `--file` doesn't                                                                                               | `--max-size` doesn't either (0136 point 6).                                                                                                                    |
| 0143   | Point 3: the saved file holds the secret's bytes, with mode `0600`                                                                                                                        | The same, and on macOS it carries the quarantine mark (0136 point 7).                                                                                          |
| 0143   | Point 6: "It prints the rest as for a file", and the list after it                                                                                                                        | Also, with a folder to save in, one line when the quarantine mark can't be set (0136 point 8).                                                                 |

## Consequences

- A requester can bound what a stranger with the link writes to the disk. Without `--max-size`, a one-person run still takes any size.
- A sender whose file is over the limit by up to about 16 KiB sees a lost connection instead of a decline. The first pieces of the file can be on their way by then, and the CLI drops them.
- Anyone with the link can end a one-person run by offering too large a file, as they could already with a text when the CLI doesn't ask. When it asks, a text waits for the requester's `y` or `n` (0132), but a file that point 3 declines ends the run, and the link, without a question about the file.
- On macOS a file exists empty and without its mark until `xattr` ends. That took about 5 ms on an idle Mac and 45 to 235 ms on a busy one, once per file.
- On FAT32 and ExFAT disks the file gets no mark, and the CLI says so. Those disks can hold it, so this is the price of keeping the name out of the process list, not a limit of the disk.
- A requester can't set a limit for a group link, which keeps its caps of 32 MiB per submission and 512 MiB in all, until FID-831.
- Measured on macOS 26.7.3 with Node 26.10:
  - `xattr -w` on the `/.vol` path of an open, empty `0600` file exits 0 on APFS, for a name with spaces too. The mark is still there after the file is written and closed.
  - On FAT32 and ExFAT disk images the same command exits 1 with "No such file". `xattr -w` with the file's path exits 0 there and reads back, and macOS keeps the mark in a `._` file next to the file.
  - The form in point 7, with nothing after the last `;`, is a browser's own: 789 files in one Mac's Downloads and Applications folders have it, with `Chrome` as the name.
  - Writing the mark adds no row to macOS's own list of downloads, the `QuarantineEventsV2` database.
- Not tested: that Gatekeeper shows its dialog for a file marked this way, which needs a person at the screen. FID-829 tracks that check.
- Not tested: network disks (SMB and NFS). Point 8 covers them if the mark fails there.
- CI runs on Linux only, so the test that reads the mark back runs only on a Mac, in the git hooks.
- FID-756's pull request updates `docs/how-fidant-works.md`, `docs/features.md` and the `/how/cli` text, which say today that the mark and a limit for a one-person run are missing.
