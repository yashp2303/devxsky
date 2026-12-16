const w = window as unknown as { clicks: Array<{ label: string; t: number }> };
w.clicks = [];
document.querySelectorAll('button').forEach(b => b.addEventListener('click', () => { w.clicks.push({ label: b.textContent!, t: Date.now() }); b.classList.add('hit'); }));
