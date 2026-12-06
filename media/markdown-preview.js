// Storm Parity: renders ```mermaid blocks in VS Code's Markdown preview. The large mermaid bundle is only
// loaded once a diagram is on the page.
(() => {
  const script = document.currentScript || document.querySelector('script[src*="markdown-preview.js"]');
  if (!script) return;
  let loading;

  const load = () => {
    if (globalThis.mermaid) return Promise.resolve(globalThis.mermaid);
    loading ??= new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = new URL('../dist/mermaid.min.js', script.src).toString();
      s.nonce = script.nonce;
      s.onload = () => resolve(globalThis.mermaid);
      s.onerror = reject;
      document.head.appendChild(s);
    });
    return loading;
  };

  const theme = () => {
    const c = document.body.classList;
    return c.contains('vscode-light') || c.contains('vscode-high-contrast-light') ? 'default' : 'dark';
  };

  const render = async () => {
    const nodes = [...document.querySelectorAll('.storm-mermaid:not([data-processed])')];
    if (!nodes.length) return;
    const mermaid = await load();
    mermaid.initialize({ startOnLoad: false, theme: theme(), securityLevel: 'strict' });
    await mermaid.run({ nodes, suppressErrors: true });
  };

  window.addEventListener('vscode.markdown.updateContent', () => void render());
  void render();
})();
