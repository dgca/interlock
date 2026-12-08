---
'@type_of/interlock': patch
---

Derive local vs hosted mode at startup from the resolved listen address and public URL, and require HTTPS for non-loopback advertised URLs unless `allowInsecurePublicUrl` (`INTERLOCK_ALLOW_INSECURE_PUBLIC_URL`) is enabled. `doctor`, the Diagnostics page, the connection response, and startup output report the mode, and `doctor` warns when a non-loopback advertised URL uses plain HTTP.
