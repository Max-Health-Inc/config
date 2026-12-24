/** Node stand-in for the Workers-only `cloudflare:sockets`, so tests can import modules that open TCP connections. */
export function connect() {
  throw new Error('cloudflare:sockets is only available in the Workers runtime')
}
