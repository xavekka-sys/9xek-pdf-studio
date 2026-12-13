(async () => {
  await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'tests/run.js?' + Date.now(); s.onload = res; s.onerror = () => rej(new Error('could not load tests')); document.head.appendChild(s); });
  const r = await PSTest.run();
  const pass = r.filter(x => x.pass).length;
  return pass + ' of ' + r.length + ' passed\n' + PSTest.summary();
})()
