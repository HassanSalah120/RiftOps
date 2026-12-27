const tour = [
  ['command-center', 'Home', 'Launch a game, check your rank, or expand a recent match.'],
  ['account-ranks', 'Accounts', 'Find a saved account by region, name, or rank.'],
  ['play-flow', 'Play & Queue', 'Choose lanes and prepare draft rules before you queue.'],
  ['live-session', 'Live Game', 'Follow the current phase from matchmaking through the game.'],
  ['social-center', 'Friends', 'Check requests and see who is playing.'],
  ['match-history', 'Match History', 'Review your form and open a match for details.'],
  ['skins-vault', 'Skins & Splash', 'Browse skins by champion and choose a splash.'],
  ['progress', 'Progress', 'Review missions, mastery, and rewards.'],
  ['loot-workshop', 'Hextech Loot', 'Review your materials and rewards before crafting.'],
  ['qol-cockpit', 'Automations', 'Choose which steps to automate for your next game.'],
  ['remote-access', 'Phone Companion', 'Pair a phone on a trusted private network.'],
  ['settings-cockpit', 'Settings', 'Adjust language, appearance, and desktop preferences.'],
]
const chooser = document.querySelector('#workspace')
const screenImage = document.querySelector('#screen')
for (const [id, name] of tour) chooser.add(new Option(name, id))
function show(index) {
  const i = (index + tour.length) % tour.length
  const [id, name, text] = tour[i]
  chooser.selectedIndex = i
  document.querySelector('#count').textContent = String(i + 1).padStart(2, '0') + ' / ' + tour.length
  screenImage.alt = name + ' workspace'
  screenImage.src = 'assets/screenshots/' + id + '.png'
  document.querySelector('#full').href = screenImage.src
  document.querySelector('#caption').textContent = name + ' · ' + text
}
chooser.onchange = () => show(chooser.selectedIndex)
document.querySelector('#prev').onclick = () => show(chooser.selectedIndex - 1)
document.querySelector('#next').onclick = () => show(chooser.selectedIndex + 1)
document.querySelector('.controls').hidden = false
for (const link of document.querySelectorAll('[data-view]')) {
  link.href = '#showcase'
  link.onclick = () => show(tour.findIndex(([id]) => id === link.dataset.view))
}
for (const item of document.querySelectorAll('details[id]')) {
  if (location.hash === '#' + item.id) item.open = true
}

// Leave working static links in place if GitHub rate-limits the request.
async function showPublishedDownloads() {
  const repo = 'HassanSalah120/RiftOps'
  const response = await fetch('https://api.github.com/repos/' + repo + '/releases/latest')
  if (!response.ok) return
  const release = await response.json()
  if (!/^v\d+\.\d+\.\d+$/.test(release.tag_name)) return
  const version = release.tag_name.slice(1)
  const [major, minor, patch] = version.split('.').map(Number)
  if (major < 2 || (major === 2 && (minor < 11 || (minor === 11 && patch < 1)))) return
  const names = {
    setup: 'RiftOps-Setup-' + version + '-x64.exe',
    portable: 'RiftOps-' + version + '-win-x64.exe',
    mac: 'RiftOps-macOS.zip',
  }
  const files = new Set(release.assets.filter(asset => asset.state === 'uploaded').map(asset => asset.name))
  for (const link of document.querySelectorAll('[data-package]')) {
    const name = names[link.dataset.package]
    if (files.has(name) && files.has(name + '.sha256')) {
      if (link.dataset.package === 'mac') link.textContent = 'Download macOS .zip ↓'
      link.href = 'https://github.com/' + repo + '/releases/download/' + release.tag_name + '/' + name
    }
  }
  document.querySelector('#release-version').textContent = 'Published release - ' + release.tag_name
}
showPublishedDownloads().catch(() => {})
