"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Registers the offline service worker (production only) and offers a new version when one is
 * waiting. The worker stores only the app's own static files, never report data.
 * See DECISIONS "PWA (FR-14)".
 */
export function ServiceWorker() {
  // True when a newer version is installed (waiting) or has already taken over this tab.
  const [updateReady, setUpdateReady] = useState(false);
  const waiting = useRef<ServiceWorker | null>(null);
  const reloadRequested = useRef(false);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV !== "production") {
      // `next dev` shares localhost with earlier production runs: a leftover worker would serve stale files.
      void navigator.serviceWorker
        .getRegistrations()
        .then((all) => Promise.all(all.map((r) => r.unregister())))
        .then(() => caches.keys())
        .then((names) =>
          Promise.all(names.filter((n) => n.startsWith("ftd-shell-")).map((n) => caches.delete(n))),
        )
        .catch(() => {});
      return;
    }

    // The first visit also changes the controller (clients.claim): nothing to offer then.
    const hadController = navigator.serviceWorker.controller !== null;
    const onControllerChange = () => {
      if (reloadRequested.current) window.location.reload();
      // Another tab asked for the update: this tab now runs old page code on a new worker, so offer a reload (never force one).
      else if (hadController) setUpdateReady(true);
    };

    const watchInstalling = (worker: ServiceWorker | null) => {
      worker?.addEventListener("statechange", () => {
        // With a controller this is an update; without one it is the first install, nothing to offer.
        if (worker.state === "installed" && navigator.serviceWorker.controller) {
          waiting.current = worker;
          setUpdateReady(true);
        }
      });
    };

    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .then((registration) => {
        if (registration.waiting && navigator.serviceWorker.controller) {
          waiting.current = registration.waiting;
          setUpdateReady(true);
        }
        watchInstalling(registration.installing);
        registration.addEventListener("updatefound", () =>
          watchInstalling(registration.installing),
        );
      })
      .catch(() => {
        // Unsupported or blocked (private mode, policy): the app works the same, just not offline.
      });
    return () =>
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
  }, []);

  return (
    <div aria-live="polite" data-testid="update-status">
      {updateReady && (
        <div className="fixed inset-x-4 bottom-4 z-50 mx-auto flex max-w-md flex-wrap items-center justify-between gap-3 rounded-lg border border-line-strong bg-surface p-3 text-sm shadow-lg">
          <span>A new version is ready.</span>
          <button
            type="button"
            data-testid="update-reload"
            className="min-h-6 rounded bg-accent px-3 py-1 font-medium text-accent-ink"
            onClick={() => {
              if (waiting.current) {
                reloadRequested.current = true;
                waiting.current.postMessage({ type: "SKIP_WAITING" });
              } else {
                window.location.reload();
              }
            }}
          >
            Reload
          </button>
        </div>
      )}
    </div>
  );
}
