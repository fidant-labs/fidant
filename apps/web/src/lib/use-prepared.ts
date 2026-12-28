// What the send page and the submit page send, got ready: the items as one bundle (0114), and its
// checksum, hashed once.

import { bundleSource } from "@fidant/transfer/bundle";
import { type FileSource, watchReads } from "@fidant/transfer/send-file";
import { MAX_TEXT_BYTES, TEXT_TYPE } from "@fidant/transfer/text-secret";
import { useEffect, useRef, useState } from "preact/hooks";
import { toHex } from "./format.ts";
import { hashOffPage, tryWorker } from "./hash.ts";

export type Hash =
  | { status: "none" }
  | { status: "preparing" }
  | { status: "ready"; hex: string }
  | { status: "failed" };

/** The bundle, ready to send, with its checksum on the way. */
type Prepared = { file: FileSource; sha256: Promise<Uint8Array>; minChunkBytes?: number };

/** A new bundle never has a size in `usedSizes`, those the page already sent, so no recipient continues one as another (0221). */
export function usePrepared(usedSizes?: ReadonlySet<number>): {
  /** The bundle, or a dev preview's file. */
  file: FileSource | undefined;
  /** What `file` holds. */
  going: readonly FileSource[];
  /** `going` without its text, and their bytes: a total with a text in it would show the text's length (FID-781). */
  sentFiles: FileSource[];
  fileSize: number;
  hash: Hash;
  /** Read by every attempt, outside render. None while there is nothing to send. */
  preparedRef: { readonly current: Prepared | undefined };
  /**
   * Bundles `items` in order and hashes the bundle, in place of the one before; no items clear it.
   * `oneChunk` for a text or choice alone, which goes in one CHUNK. `lost` is told of a picked file
   * at its first failed read, by the checksum or a transfer.
   */
  prepare(items: readonly FileSource[], oneChunk: boolean, lost?: (item: FileSource) => void): void;
  /** Shows a dev preview's file and checksum, and stops hashing. */
  showPrepared(file: FileSource | undefined, hash: Hash | undefined): void;
} {
  const [file, setFile] = useState<FileSource | undefined>(undefined);
  const [going, setGoing] = useState<readonly FileSource[]>([]);
  const [hash, setHash] = useState<Hash>({ status: "none" });
  const preparedRef = useRef<Prepared | undefined>(undefined);
  const abortRef = useRef<AbortController | undefined>(undefined);
  // Stops hashing when the page goes.
  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => void tryWorker(), []);

  const sentFiles = going.filter((item) => item.type !== TEXT_TYPE);
  return {
    file,
    going,
    sentFiles,
    fileSize: sentFiles.reduce((sum, item) => sum + item.size, 0),
    hash,
    preparedRef,
    prepare(items, oneChunk, lost) {
      abortRef.current?.abort(new Error("something else was chosen"));
      abortRef.current = undefined;
      setGoing(items);
      if (items.length === 0) {
        preparedRef.current = undefined;
        setFile(undefined);
        setHash({ status: "none" });
        return;
      }
      const controller = new AbortController();
      abortRef.current = controller;
      // A read that fails after this bundle was replaced or the page closed says nothing. A handed
      // file isn't a File and isn't watched: its onLost tells.
      const bundle = bundleSource(
        items.map((item) =>
          lost && item instanceof File
            ? watchReads(item, () => {
                if (!controller.signal.aborted) {
                  lost(item);
                }
              })
            : item,
        ),
        usedSizes,
      );
      setFile(bundle);
      // Hashed once; every recipient's transfer awaits the same promise, and the page shows it.
      const sha256 = hashOffPage(bundle, controller.signal);
      preparedRef.current = {
        file: bundle,
        sha256,
        ...(oneChunk && { minChunkBytes: MAX_TEXT_BYTES }),
      };
      setHash({ status: "preparing" });
      sha256
        .then(
          (digest): Hash => ({ status: "ready", hex: toHex(digest) }),
          (): Hash => ({ status: "failed" }),
        )
        .then((done) => {
          if (!controller.signal.aborted) {
            setHash(done);
          }
        });
    },
    showPrepared(shown, shownHash = { status: "none" }) {
      abortRef.current?.abort();
      setFile(shown);
      setGoing(shown ? [shown] : []);
      setHash(shownHash);
    },
  };
}
