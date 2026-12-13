const enabled = document.getElementById('enabled');
const settings = document.getElementById('settings');
const position = document.getElementById('position');
const showAdult = document.getElementById('showAdult');
const sort = document.getElementById('sort');
const showUnrated = document.getElementById('showUnrated');
const openSort = document.getElementById('openSort');
const period = document.getElementById('period');

function syncPeriod() {
  period.disabled = openSort.value !== 'top';
  period.title = period.disabled ? 'Time ranges apply to Top posts only' : 'Time range';
}
document.getElementById('version').textContent = 'v' + chrome.runtime.getManifest().version;

chrome.storage.local.get(['enabled', 'position', 'topAll', 'sort', 'showAdult', 'showUnrated', 'openPath', 'period']).then((s) => {
  enabled.checked = s.enabled !== false;
  settings.disabled = !enabled.checked;
  const value = ['bottom', 'floating'].includes(s.position) ? s.position : 'top';
  position.querySelector(`input[value="${value}"]`).checked = true;
  openSort.value = s.openPath?.split('/')[0] ?? (s.topAll ? 'top' : '');
  period.value = s.period || 'all';
  syncPeriod();
  showUnrated.checked = !!s.showUnrated;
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
showUnrated.onchange = () => chrome.storage.local.set({ showUnrated: showUnrated.checked });
openSort.onchange = period.onchange = () => {
  syncPeriod();
  const mode = openSort.value;
  const openPath = mode === 'top' ? 'top/?t=' + period.value : mode ? mode + '/' : '';
  chrome.storage.local.set({ openPath, period: period.value });
};

fetch('data/meta.json')
  .then((response) => response.json())
  .then(({ subreddits }) => {
    document.getElementById('meta').textContent = `${subreddits.toLocaleString()} subs`;
  })
  .catch(() => {}); // The settings still work without the count.
