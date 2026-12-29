window.showAppError = error => {
  console.error(error);
  document.getElementById('status').textContent = '読み込みに失敗しました。ページを再読み込みしてください。' + (error?.message ? ` (${error.message})` : '');
};
// Resolve once regardless of whether WASM or the renderer finishes loading first.
window.simReady = new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('シミュレーションの読み込みがタイムアウトしました')), 20000);
  window.Module = {
    locateFile: path => new URL(path, document.baseURI).href,
    onRuntimeInitialized() { clearTimeout(timer); resolve(window.Module); },
    onAbort(reason) { clearTimeout(timer); reject(new Error(String(reason))); }
  };
});
window.simReady.catch(window.showAppError);
