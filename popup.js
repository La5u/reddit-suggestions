const enabled = document.getElementById('enabled');
const settings = document.getElementById('settings');
const position = document.getElementById('position');
const showAdult = document.getElementById('showAdult');
const sort = document.getElementById('sort');
const openSort = document.getElementById('openSort');
const version = document.getElementById('version');
const meta = document.getElementById('meta');

version.textContent = 'v' + chrome.runtime.getManifest().version;
version.onclick = () => {
  meta.hidden = !meta.hidden;
  version.setAttribute('aria-expanded', String(!meta.hidden));
};

chrome.storage.local.get(['enabled', 'position', 'topAll', 'sort', 'showAdult', 'openPath']).then((s) => {
  enabled.checked = s.enabled !== false;
  settings.disabled = !enabled.checked;
  position.value = ['top', 'floating'].includes(s.position) ? s.position : 'info';
  openSort.value = s.openPath ?? (s.topAll ? 'top/?t=all' : '');
  if (openSort.selectedIndex < 0) openSort.value = '';
  sort.value = s.sort === 'members' ? 'members' : 'relevance';
  showAdult.checked = !!s.showAdult;
  enabled.disabled = false;
});

enabled.onchange = () => {
  settings.disabled = !enabled.checked;
  chrome.storage.local.set({ enabled: enabled.checked });
};
position.onchange = () => chrome.storage.local.set({ position: position.value });
sort.onchange = () => chrome.storage.local.set({ sort: sort.value });
showAdult.onchange = () => chrome.storage.local.set({ showAdult: showAdult.checked });
openSort.onchange = () => chrome.storage.local.set({ openPath: openSort.value });

fetch('data/meta.json')
  .then((response) => response.json())
  .then(({ subreddits, through }) => {
    meta.textContent = `${subreddits.toLocaleString()} subreddits`;
    if (through) {
      const month = new Date(through + '-01T00:00:00Z').toLocaleDateString('en-US', {
        month: 'short', year: 'numeric', timeZone: 'UTC',
      });
      meta.textContent += ' · ' + month;
    }
    version.title = meta.textContent;
    version.disabled = false;
  })
  .catch(() => {}); // The settings still work without the count.
