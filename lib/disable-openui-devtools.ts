// Prevent @openuidev/react-lang from auto-mounting @openuidev/devtools overlays ("Ready to share
// your app?" toast and floating inspector) over the dashboard UI during local `next dev`.
const AUTO_MOUNT_FLAG = Symbol.for("openui.devtools.autoMount");
(globalThis as Record<symbol, unknown>)[AUTO_MOUNT_FLAG] = true;
