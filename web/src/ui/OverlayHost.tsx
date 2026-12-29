import { createContext, useContext, type ReactNode } from 'react';

const OverlayHostContext = createContext<HTMLElement | null>(null);

/** Provide the active native <dialog> element so Base UI portals remain inside browser top-layer. */
export function OverlayHostProvider({
  container,
  children,
}: {
  container: HTMLElement | null;
  children: ReactNode;
}) {
  return <OverlayHostContext.Provider value={container}>{children}</OverlayHostContext.Provider>;
}

export function useOverlayHost(): HTMLElement | undefined {
  return useContext(OverlayHostContext) ?? undefined;
}
