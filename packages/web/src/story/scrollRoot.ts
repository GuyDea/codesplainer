/**
 * The element a story reader scrolls in. `useNearViewport` observes against it: with the implicit
 * root (the document viewport) the reader's overflow clip applies before `rootMargin`, so blocks
 * would unmount as soon as they leave the reader instead of 1500 px away (FR-47).
 */
import { createContext } from 'react';

export const ScrollRootContext = createContext<Element | null>(null);
