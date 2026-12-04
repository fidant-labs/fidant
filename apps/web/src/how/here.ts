// The English path of the docs page shown, so a linked word on it doesn't link back to it. Its own
// module, so DocsLayout (also on /security) can set it without loading the drawings.

import { createContext } from "preact";

export const HerePath = createContext<string | undefined>(undefined);
