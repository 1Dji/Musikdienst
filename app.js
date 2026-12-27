/* ---------- YouTube-Filter, kleines Video, Sperren ---------- */
let ytAllowed = localStorage.getItem('ytAllowed') !== 'no';

const searchYoutube = youtube;
youtube = async t => ytAllowed ? searchYoutube(t) : [];

const renderBefore = render;
render = function () {
  renderBefore();
  if (tab !== 'search') return;
  $('#tools').append(el('button', ytAllowed ? 'YouTube: an' : 'YouTube: aus', () => {
    ytAllowed = !ytAllowed;
    localStorage.setItem('ytAllowed', ytAllowed ? 'yes' : 'no');
    if (!ytAllowed) {
      if (ytOn) stopYt();
      results = results.filter(s => !s.yt);
    }
    render();
    if (ytAllowed && $('#q').value.trim()) search();
  }));
};

ytBox.style.left = 'auto';
ytBox.style.width = '202px';
ytHost.style.height = '200px';
ytClose.textContent = 'Schließen';

document.addEventListener('visibilitychange', () => {
  if (!document.hidden || !ytOn || !document.body.classList.contains('playing')) return;
  const list = songs.length ? [...songs] : queue.filter(s => !s.yt && s.stream);
  if (list.length) start(list, list[Math.floor(Math.random() * list.length)]);
});
