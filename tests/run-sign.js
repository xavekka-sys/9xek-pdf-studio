(async () => {
  await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'tests/sign-tests.js?' + Date.now(); s.onload = res; s.onerror = () => rej(new Error('could not load tests')); document.head.appendChild(s); });
  await PSSignTest.run(window.__only || undefined);
  return PSSignTest.export();
})()
