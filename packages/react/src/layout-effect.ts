import { useEffect, useLayoutEffect } from 'react';

/**
 * `useLayoutEffect` in the browser, `useEffect` on the server, so server rendering
 * (React 18) prints no "useLayoutEffect does nothing on the server" warning.
 */
export const useIsomorphicLayoutEffect = typeof window !== 'undefined' && typeof document !== 'undefined' ? useLayoutEffect : useEffect;
