# HTTPS and addresses

Loft speaks plain HTTP. For other devices, put a proxy with a certificate in front. Passkeys, notifications, the microphone and the installed app only work over HTTPS or on `localhost`.

## Behind a proxy

With Caddy, this is all:

```caddy
loft.example.com {
	encode zstd gzip
	reverse_proxy 127.0.0.1:4400
}
```

Set `LOFT_ORIGIN=https://loft.example.com`, exactly as in the browser's address bar. Loft then answers only requests for this address.

With another proxy, make sure that it

- passes on `Host` as it is, and WebSockets,
- allows requests of 50 MB. In nginx, set `client_max_body_size 50m`. Larger files are sent in pieces,
- passes on `/mcp`, `/oauth` and `/.well-known` besides the app and `/api`, if [other apps](../guide/apps-and-scripts.md) connect,
- is the only way to Loft. Publish the port on `127.0.0.1`, as in [Install](install.md#run-the-image). Loft trusts the last address in `X-Forwarded-For`, and uses it to limit attempts at the password.

## A domain for portals

[Portals](../guide/browsers.md#show-a-page-to-others) give a dev server its own address, such as `https://launches-kxwpt.pages.example.com`. They need a domain whose names all lead to Loft:

1. **DNS:** a wildcard entry, `*.pages.example.com`, to the address of Loft.
2. **A certificate** for `*.pages.example.com`. Let's Encrypt only gives one through DNS, so the proxy needs access to your DNS provider.
3. **The proxy:** pass these names to Loft, with the same scheme and port as `LOFT_ORIGIN`.

```caddy
*.pages.example.com {
	tls {
		dns cloudflare {env.CLOUDFLARE_API_TOKEN}
	}
	reverse_proxy 127.0.0.1:4400
}
```

This needs a Caddy with the module of your DNS provider. In nginx, also set `proxy_buffering off`, `proxy_request_buffering off` and `client_max_body_size 0` for these names. Otherwise, hot reload and large uploads have to wait.

Then enter `pages.example.com` in **Settings → Portal** and choose **Check**.

To try portals on your own computer, use `portal.localhost`. It needs none of this.

## At home without a certificate

You can set `LOFT_ORIGIN` to an `http` address such as `http://10.0.0.7:4400`. Browsers then speak plain HTTP, so use this only in a network you trust.

The programs that connect to Loft are still protected: [Loft Link](../guide/your-computer.md), `loft login`, the desktop app and [sandbox servers](sandboxes.md). For them, Loft also speaks TLS on the same port, with a key of its own.

- The commands that Loft shows contain the fingerprint of this key, so the program trusts this server and no other.
- The desktop app trusts the key it meets first.
- The key changes once a year, and programs follow by themselves. If somebody may have a copy of it, choose **New key** in **Settings → Sign-in**.

This needs a direct connection. A proxy without TLS in front doesn't let it through, and Loft warns you next to the command.
