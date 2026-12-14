// A file in a list or a box on the send and submit pages.

import { useI18n } from "../i18n/I18n.tsx";
import { formatBytes } from "../lib/format.ts";
import { Icon } from "./icons.tsx";

/** A file's icon, name and size, for a flex row that may end with a control. */
export function FileRow({ file }: { file: { name: string; size: number } }) {
  const { lang } = useI18n();
  return (
    <>
      <Icon name="file" class="size-8 flex-none text-muted-foreground" />
      <span class="min-w-0 flex-1">
        <span class="block font-semibold wrap-anywhere">{file.name}</span>
        <span class="block text-muted-foreground">{formatBytes(file.size, lang)}</span>
      </span>
    </>
  );
}
