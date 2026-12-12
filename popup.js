const enabled = document.getElementById('enabled');
const settings = document.getElementById('settings');
const position = document.getElementById('position');
const topAll = document.getElementById('topAll');
document.getElementById('version').textContent = 'v' + chrome.runtime.getManifest().version;

chrome.storage.local.get(['enabled', 'position', 'topAll']).then((s) => {
  enabled.checked = s.enabled !== false;
  settings.disabled = !enabled.checked;
  position.value = ['bottom', 'floating'].includes(s.position) ? s.position : 'top';
  topAll.checked = !!s.topAll;
  enabled.disabled = false;
});

enabled.onchange = () => {
  settings.disabled = !enabled.checked;
  chrome.storage.local.set({ enabled: enabled.checked });
};
position.onchange = () => chrome.storage.local.set({ position: position.value });
topAll.onchange = () => chrome.storage.local.set({ topAll: topAll.checked });
