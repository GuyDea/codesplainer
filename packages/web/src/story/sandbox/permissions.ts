/**
 * Permissions policy of every sandboxed frame (`allow` attribute). Explicit 'none' entries are
 * stronger than `allow=""`, which keeps the browser's default allowlist: the first group defaults
 * to `*` (an opaque-origin frame would otherwise get them), the others default to 'self' and are
 * listed so a future default change can't silently enable them.
 */
export const DENY_ALL = [
  // Default allowlist `*`.
  "attribution-reporting 'none'",
  "browsing-topics 'none'",
  "join-ad-interest-group 'none'",
  "run-ad-auction 'none'",
  "shared-storage 'none'",
  "shared-storage-select-url 'none'",
  "private-aggregation 'none'",
  "storage-access 'none'",
  "sync-xhr 'none'",
  // Default 'self' (already off for an opaque origin).
  "camera 'none'",
  "microphone 'none'",
  "geolocation 'none'",
  "display-capture 'none'",
  "clipboard-read 'none'",
  "clipboard-write 'none'",
  "fullscreen 'none'",
  "payment 'none'",
  "usb 'none'",
  "serial 'none'",
  "hid 'none'",
  "bluetooth 'none'",
  "midi 'none'",
  "screen-wake-lock 'none'",
  "publickey-credentials-get 'none'",
  // Further features.
  "web-share 'none'",
  "idle-detection 'none'",
  "local-fonts 'none'",
  "window-management 'none'",
  "publickey-credentials-create 'none'",
  "identity-credentials-get 'none'",
  "otp-credentials 'none'",
  "deferred-fetch 'none'",
].join('; ');
