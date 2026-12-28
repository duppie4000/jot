// Draws the app icons. Run once: node test/icon.cjs
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  for (const s of [192, 512]) {
    const p = await b.newPage({ viewport: { width: s, height: s } });
    await p.setContent(`<body style="margin:0"><svg width="${s}" height="${s}" viewBox="0 0 100 100"><rect width="100" height="100" fill="#2f5fd0"/><g fill="none" stroke="#fff" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"><path d="M28 38l5.5 5.5L43 32"/><path d="M54 38h20"/><path d="M28 62l5.5 5.5L43 56"/><path d="M54 62h12"/></g></svg>`);
    await p.screenshot({ path: `icons/icon-${s}.png` });
  }
  await b.close();
})();
