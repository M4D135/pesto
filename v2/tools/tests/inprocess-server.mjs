// Drop-in for node:http's createServer in the browser suites: same handler, no socket.
// Hosted Windows runners ran out of loopback buffers (net::ERR_NO_BUFFER_SPACE) after the thousands of short-lived
// connections these suites opened. Every request of a page is now answered inside this process, through
// Playwright's interception; nothing listens on the address, so a request that escapes it fails at once.
const ORIGIN = { address: '127.0.0.1', family: 'IPv4', port: 47831 };

export function createServer(handler) {
  const origin = `http://${ORIGIN.address}:${ORIGIN.port}`;

  // Runs the suite's own handler with the three members it uses: req.url, res.writeHead and res.end.
  function answer(url) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let status = 200;
      let headers = {};
      const response = {
        writeHead(code, values = {}) { status = code; headers = { ...values }; return response; },
        end(body) {
          if (body != null) chunks.push(Buffer.from(body));
          resolve({ status, headers, body: Buffer.concat(chunks) });
        },
      };
      Promise.resolve(handler({ url: url.pathname + url.search, method: 'GET', headers: {} }, response)).catch(reject);
    });
  }

  async function route(intercepted) {
    const url = new URL(intercepted.request().url());
    // Anything else keeps the suite's own rule (most abort and record an external request).
    if (url.origin !== origin) return intercepted.fallback();
    try { await intercepted.fulfill(await answer(url)); }
    catch { await intercepted.fulfill({ status: 500 }).catch(() => {}); }
  }

  return {
    listen(...args) { args.find((value) => typeof value === 'function')?.(); return this; },
    address() { return { ...ORIGIN }; },
    close(done) { done?.(); return this; },
    /** Makes every page of this browser, and the windows they open, use the handler above. */
    attach(browser) {
      const newContext = browser.newContext.bind(browser);
      browser.newContext = async (options) => {
        const context = await newContext(options);
        await context.route('**/*', route);
        return context;
      };
      // browser.newPage() owns its context: closing the page closes it, as Playwright does.
      browser.newPage = async (options) => {
        const context = await browser.newContext(options);
        const page = await context.newPage();
        page.once('close', () => { context.close().catch(() => {}); });
        return page;
      };
      return browser;
    },
  };
}
