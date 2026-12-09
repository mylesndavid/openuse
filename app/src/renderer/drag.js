const q = new URLSearchParams(location.search), which = q.get('which'), dir = q.get('dir') || 'left';
  document.body.className = dir;
  const names = { accessibility: 'Accessibility', screen: 'Screen Recording', appManagement: 'App Management' };
  document.getElementById('t').innerHTML = dir === 'right' ? `Drop it in the ${names[which] || ''} list <span class="arrow">→</span>` : `<span class="arrow">←</span> Drop it in the ${names[which] || ''} list`;
  if (which === 'appManagement') document.getElementById('done').style.display = 'inline-block';
  document.getElementById('icon').addEventListener('dragstart', (e) => { e.preventDefault(); window.ou.dragApp(); });
  document.getElementById('x').onclick = () => window.ou.closeDragHelper();
  document.getElementById('done').onclick = () => window.ou.permissions('appManagement:done');
