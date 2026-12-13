const enabled = document.getElementById('enabled');
const settings = document.getElementById('settings');
const position = document.getElementById('position');
const showAdult = document.getElementById('showAdult');
const sort = document.getElementById('sort');
const topAll = document.getElementById('topAll');
document.getElementById('version').textContent = 'v' + chrome.runtime.getManifest().version;

chrome.storage.local.get(['enabled', 'position', 'topAll', 'sort', 'showAdult']).then((s) => {
  enabled.checked = s.enabled !== false;
  settings.disabled = !enabled.checked;
  const value = ['bottom', 'floating'].includes(s.position) ? s.position : 'top';
  position.querySelector(`input[value="${value}"]`).checked = true;
  topAll.checked = !!s.topAll;
  sort.value = s.sort === 'members' ? 'members' : 'relevance';
  showAdult.checked = !!s.showAdult;
  enabled.disabled = false;
});

enabled.onchange = () => {
  settings.disabled = !enabled.checked;
  chrome.storage.local.set({ enabled: enabled.checked });
};
position.onchange = (e) => chrome.storage.local.set({ position: e.target.value });
sort.onchange = () => chrome.storage.local.set({ sort: sort.value });
showAdult.onchange = () => chrome.storage.local.set({ showAdult: showAdult.checked });
topAll.onchange = () => chrome.storage.local.set({ topAll: topAll.checked });

fetch('data/meta.json')
  .then((response) => response.json())
  .then(({ subreddits }) => {
    document.getElementById('meta').textContent = `${subreddits.toLocaleString()} subs`;
  })
  .catch(() => {}); // The settings still work without the count.
